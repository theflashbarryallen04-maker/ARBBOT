import {
  Injectable,
  Logger,
  UnauthorizedException,
  ConflictException,
  ForbiddenException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from '../config/supabase.service';

const EMAIL_DOMAIN = 'kreaker.local';

export interface AuthUser {
  id: string;
  username: string;
  role: string;
}

export interface AuthResult {
  token: string;
  user: AuthUser;
}

/** Handles registration, login, logout, and profile retrieval via Supabase Auth. */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly supabaseService: SupabaseService,
    private readonly configService: ConfigService,
  ) {}

  /** Registers a new user after verifying the site password. */
  async register(username: string, password: string, sitePassword: string): Promise<AuthResult> {
    const expectedSitePassword = this.configService.get<string>('SITE_PASSWORD');
    if (!expectedSitePassword || sitePassword !== expectedSitePassword) {
      throw new ForbiddenException('Invalid site password');
    }

    const supabase = this.supabaseService.getClient();
    const email = `${username}@${EMAIL_DOMAIN}`;

    const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
    });

    if (signUpError) {
      this.logger.warn(`Registration failed for ${username}: ${signUpError.message}`);
      if (signUpError.message.includes('already registered')) {
        throw new ConflictException('Username already taken');
      }
      throw new InternalServerErrorException('Registration failed');
    }

    if (!signUpData.user || !signUpData.session) {
      throw new InternalServerErrorException('Registration succeeded but no session returned');
    }

    const { error: profileError } = await supabase.from('profiles').insert({
      id: signUpData.user.id,
      username,
      role: 'user',
      created_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    });

    if (profileError) {
      this.logger.error(`Profile creation failed for ${username}: ${profileError.message}`);
      throw new InternalServerErrorException('Profile creation failed');
    }

    return {
      token: signUpData.session.access_token,
      user: { id: signUpData.user.id, username, role: 'user' },
    };
  }

  /** Authenticates a user and returns a JWT. */
  async login(username: string, password: string): Promise<AuthResult> {
    const supabase = this.supabaseService.getClient();
    const email = `${username}@${EMAIL_DOMAIN}`;

    const { data, error } = await supabase.auth.signInWithPassword({ email, password });

    if (error || !data.session || !data.user) {
      this.logger.warn(`Login failed for ${username}: ${error?.message ?? 'no session'}`);
      throw new UnauthorizedException('Invalid credentials');
    }

    await supabase
      .from('profiles')
      .update({ last_seen_at: new Date().toISOString() })
      .eq('id', data.user.id);

    const profile = await this.getProfile(data.user.id);

    return {
      token: data.session.access_token,
      user: { id: data.user.id, username: profile.username, role: profile.role },
    };
  }

  /** Signs out the current session by invalidating the user's token. */
  async logout(token: string | undefined): Promise<void> {
    if (!token) {
      return;
    }

    const supabase = this.supabaseService.getClient();

    const { data, error: getUserError } = await supabase.auth.getUser(token);
    if (getUserError || !data.user) {
      this.logger.warn(`Logout: could not resolve user from token: ${getUserError?.message ?? 'no user'}`);
      return;
    }

    const { error } = await supabase.auth.admin.signOut(data.user.id);
    if (error) {
      this.logger.warn(`Logout error for user ${data.user.id}: ${error.message}`);
    }
  }

  /** Retrieves a user profile by Supabase user ID. */
  async getProfile(userId: string): Promise<AuthUser> {
    const supabase = this.supabaseService.getClient();

    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, role')
      .eq('id', userId)
      .single();

    if (error || !data) {
      this.logger.error(`Profile not found for user ${userId}: ${error?.message ?? 'no data'}`);
      throw new UnauthorizedException('Profile not found');
    }

    return { id: data.id, username: data.username, role: data.role };
  }
}
