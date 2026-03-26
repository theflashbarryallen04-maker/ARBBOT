import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from '../config/supabase.service';
import { AiService } from './ai.service';
import { ContextService, SystemContext } from './context.service';

const ERRORS_LIMIT = 10;

/** Telegram admin bot powered by grammy + Claude AI. */
@Injectable()
export class TelegramService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramService.name);
  private bot: InstanceType<typeof import('grammy').Bot> | null = null;
  private adminIds: Set<number> = new Set();

  constructor(
    private readonly configService: ConfigService,
    private readonly supabase: SupabaseService,
    private readonly ai: AiService,
    private readonly context: ContextService,
  ) {}

  async onModuleInit(): Promise<void> {
    const token = this.configService.get<string>('TELEGRAM_BOT_TOKEN');
    if (!token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN not set — Telegram bot disabled');
      return;
    }

    this.parseAdminIds();
    if (this.adminIds.size === 0) {
      this.logger.warn('ADMIN_TELEGRAM_IDS is empty — Telegram bot disabled');
      return;
    }

    const { Bot } = await import('grammy');
    this.bot = new Bot(token);

    this.registerMiddleware();
    this.registerCommands();
    this.registerTextHandler();

    this.bot.start({ onStart: () => this.logger.log('Telegram bot started') });
    this.logger.log(`Telegram bot initialized, admin IDs: ${[...this.adminIds].join(', ')}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.bot) {
      await this.bot.stop();
      this.logger.log('Telegram bot stopped');
    }
  }

  private parseAdminIds(): void {
    const raw = this.configService.get<string>('ADMIN_TELEGRAM_IDS') ?? '';
    for (const part of raw.split(',')) {
      const id = parseInt(part.trim(), 10);
      if (!isNaN(id)) this.adminIds.add(id);
    }
  }

  private registerMiddleware(): void {
    if (!this.bot) return;
    this.bot.use(async (ctx, next) => {
      const userId = ctx.from?.id;
      if (!userId || !this.adminIds.has(userId)) {
        this.logger.warn(`Unauthorized access attempt from user ${userId ?? 'unknown'}`);
        return;
      }
      await next();
    });
  }

  private registerCommands(): void {
    if (!this.bot) return;

    this.bot.command('stats', async (ctx) => {
      const state = await this.context.buildContext();
      const text = this.formatStats(state);
      await ctx.reply(text, { parse_mode: 'HTML' });
    });

    this.bot.command('bots', async (ctx) => {
      const text = await this.formatBots();
      await ctx.reply(text, { parse_mode: 'HTML' });
    });

    this.bot.command('errors', async (ctx) => {
      const text = await this.formatErrors();
      await ctx.reply(text, { parse_mode: 'HTML' });
    });

    this.bot.command('ask', async (ctx) => {
      const question = ctx.match;
      if (!question) {
        await ctx.reply('Usage: /ask <question>');
        return;
      }
      await this.handleAskQuestion(ctx, question);
    });
  }

  private registerTextHandler(): void {
    if (!this.bot) return;
    this.bot.on('message:text', async (ctx) => {
      const text = ctx.message.text;
      if (text.startsWith('/')) return;
      await this.handleAskQuestion(ctx, text);
    });
  }

  private async handleAskQuestion(
    ctx: { reply: (text: string, options?: Record<string, unknown>) => Promise<unknown> },
    question: string,
  ): Promise<void> {
    const state = await this.context.buildContext();
    const answer = await this.ai.ask(question, state);
    await ctx.reply(answer);
  }

  private formatStats(state: SystemContext): string {
    return [
      '<b>Platform Stats</b>',
      '',
      `Users: ${state.activeUsers}`,
      `Running bots: ${state.runningBots}`,
      `Errors (24h): ${state.errorsLast24h}`,
    ].join('\n');
  }

  private async formatBots(): Promise<string> {
    try {
      const { data, error } = await this.supabase
        .getClient()
        .from('bots')
        .select('id, user_id, config, status, created_at')
        .eq('status', 'running')
        .order('created_at', { ascending: false });
      if (error) throw error;

      if (!data || data.length === 0) return 'No running bots.';

      const lines = ['<b>Running Bots</b>', ''];
      for (const row of data) {
        const config = row.config as Record<string, unknown>;
        const coin = String(config?.['coin'] ?? '?');
        const longEx = String(config?.['longExchange'] ?? '?');
        const shortEx = String(config?.['shortExchange'] ?? '?');
        const since = String(row.created_at ?? '').slice(0, 16);
        lines.push(`${coin} | ${longEx}/${shortEx} | since ${since}`);
      }
      return lines.join('\n');
    } catch (err: unknown) {
      this.logger.error(`Failed to format bots: ${err instanceof Error ? err.message : String(err)}`);
      return 'Failed to fetch bots.';
    }
  }

  private async formatErrors(): Promise<string> {
    try {
      const { data, error } = await this.supabase
        .getClient()
        .from('server_logs')
        .select('message, source, timestamp')
        .eq('level', 'error')
        .order('timestamp', { ascending: false })
        .limit(ERRORS_LIMIT);
      if (error) throw error;

      if (!data || data.length === 0) return 'No recent errors.';

      const lines = ['<b>Recent Errors</b>', ''];
      for (const row of data) {
        const time = String(row.timestamp ?? '').slice(11, 19);
        const src = String(row.source ?? '');
        const msg = String(row.message ?? '').slice(0, 120);
        lines.push(`[${time}] ${src}: ${msg}`);
      }
      return lines.join('\n');
    } catch (err: unknown) {
      this.logger.error(`Failed to format errors: ${err instanceof Error ? err.message : String(err)}`);
      return 'Failed to fetch errors.';
    }
  }
}
