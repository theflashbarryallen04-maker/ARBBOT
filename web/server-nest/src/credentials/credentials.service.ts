import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { SupabaseService } from '../config/supabase.service';
import { CryptoService } from './crypto.service';
import { CreateCredentialDto } from './dto/create-credential.dto';

interface CredentialRow { id: number; exchange: string; label: string; created_at: string }
interface DecryptedKeys { api_key: string; api_secret: string; passphrase: string | null }

interface EncryptedRow {
  exchange: string;
  api_key_enc: string;
  api_secret_enc: string;
  passphrase_enc: string | null;
  iv: string;
}

const TABLE = 'credentials';
const IV_SLICE = 12;

/** Manages encrypted exchange API credentials in Supabase. */
@Injectable()
export class CredentialsService {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly crypto: CryptoService,
  ) {}

  /** Encrypts and stores API credentials for a user. */
  async create(userId: string, input: CreateCredentialDto): Promise<CredentialRow> {
    const encrypted = this.encryptFields(input, userId);
    const label = input.label ?? 'main';

    const { data, error } = await this.supabase.getClient()
      .from(TABLE)
      .insert({
        user_id: userId,
        exchange: input.exchange.toLowerCase(),
        label,
        ...encrypted,
      })
      .select('id, exchange, label, created_at')
      .single();

    if (error) {
      this.logger.error(`Failed to insert credential: ${error.message}`);
      if (error.message.includes('duplicate') || error.code === '23505') {
        throw new BadRequestException('Credential for this exchange+label already exists');
      }
      throw new BadRequestException(`Failed to store credential: ${error.message}`);
    }

    this.logger.log(`Credential created: user=${userId} exchange=${input.exchange} label=${label}`);
    return data as CredentialRow;
  }

  /** Encrypts api_key, api_secret, and optionally passphrase. Packs IVs. */
  private encryptFields(input: CreateCredentialDto, userId: string): Record<string, string | null> {
    const key = this.crypto.deriveKey(input.password, userId);
    const { encrypted: apiKeyEnc, iv: ivKey } = this.crypto.encrypt(input.api_key, key);
    const { encrypted: apiSecretEnc, iv: ivSecret } = this.crypto.encrypt(input.api_secret, key);

    const ivParts: Buffer[] = [ivKey, ivSecret];
    let passphraseEnc: Buffer | null = null;

    if (input.passphrase) {
      const r = this.crypto.encrypt(input.passphrase, key);
      passphraseEnc = r.encrypted;
      ivParts.push(r.iv);
    }

    return {
      api_key_enc: this.toHex(apiKeyEnc),
      api_secret_enc: this.toHex(apiSecretEnc),
      passphrase_enc: passphraseEnc ? this.toHex(passphraseEnc) : null,
      iv: this.toHex(Buffer.concat(ivParts)),
    };
  }

  /** Lists all credentials for a user (without decrypted secrets). */
  async findAll(userId: string): Promise<CredentialRow[]> {
    const { data, error } = await this.supabase.getClient()
      .from(TABLE)
      .select('id, exchange, label, created_at')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      this.logger.error(`Failed to list credentials: ${error.message}`);
      throw new BadRequestException('Failed to list credentials');
    }
    return (data ?? []) as CredentialRow[];
  }

  /** Deletes a credential after verifying ownership. */
  async remove(userId: string, id: number): Promise<void> {
    const { data, error } = await this.supabase.getClient()
      .from(TABLE)
      .delete()
      .eq('id', id)
      .eq('user_id', userId)
      .select('id')
      .single();

    if (error || !data) {
      throw new NotFoundException('Credential not found or access denied');
    }
    this.logger.log(`Credential id=${id} deleted for user=${userId}`);
  }

  /** Decrypts and returns API keys for a credential. */
  async decrypt(userId: string, id: number, password: string): Promise<DecryptedKeys> {
    const row = await this.loadRow(userId, id);
    const key = this.crypto.deriveKey(password, userId);
    const ivBuf = this.fromHex(row.iv);

    try {
      const apiKey = this.crypto.decrypt(this.fromHex(row.api_key_enc), ivBuf.subarray(0, IV_SLICE), key);
      const apiSecret = this.crypto.decrypt(this.fromHex(row.api_secret_enc), ivBuf.subarray(IV_SLICE, IV_SLICE * 2), key);

      let passphrase: string | null = null;
      if (row.passphrase_enc && ivBuf.length >= IV_SLICE * 3) {
        passphrase = this.crypto.decrypt(this.fromHex(row.passphrase_enc), ivBuf.subarray(IV_SLICE * 2, IV_SLICE * 3), key);
      }

      return { api_key: apiKey, api_secret: apiSecret, passphrase };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unknown error';
      this.logger.warn(`Decryption failed for credential id=${id}: ${msg}`);
      throw new UnauthorizedException('Wrong password or corrupted data');
    }
  }

  /** Decrypts keys and tests exchange connection via CCXT. */
  async verify(userId: string, id: number, password: string): Promise<{ ok: boolean; error?: string }> {
    const keys = await this.decrypt(userId, id, password);
    const row = await this.loadRow(userId, id);
    return this.testConnection(row.exchange, keys);
  }

  private async testConnection(exchange: string, keys: DecryptedKeys): Promise<{ ok: boolean; error?: string }> {
    try {
      const ccxt = await import('ccxt');
      const ExchangeClass = (ccxt as Record<string, unknown>)[exchange] as
        | (new (cfg: Record<string, unknown>) => { fetchBalance: () => Promise<unknown> })
        | undefined;

      if (!ExchangeClass) {
        return { ok: false, error: `Unsupported exchange: ${exchange}` };
      }

      const cfg: Record<string, unknown> = { apiKey: keys.api_key, secret: keys.api_secret, timeout: 10_000 };
      if (keys.passphrase) cfg['password'] = keys.passphrase;

      await new ExchangeClass(cfg).fetchBalance();
      return { ok: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      this.logger.warn(`Exchange verify failed for ${exchange}: ${msg}`);
      return { ok: false, error: msg };
    }
  }

  private async loadRow(userId: string, id: number): Promise<EncryptedRow> {
    const { data, error } = await this.supabase.getClient()
      .from(TABLE)
      .select('exchange, api_key_enc, api_secret_enc, passphrase_enc, iv')
      .eq('id', id)
      .eq('user_id', userId)
      .single();

    if (error || !data) {
      throw new NotFoundException('Credential not found or access denied');
    }
    return data as EncryptedRow;
  }

  private toHex(buf: Buffer): string {
    return '\\x' + buf.toString('hex');
  }

  private fromHex(hex: string): Buffer {
    const clean = typeof hex === 'string' && hex.startsWith('\\x') ? hex.slice(2) : hex;
    return Buffer.from(clean, 'hex');
  }
}
