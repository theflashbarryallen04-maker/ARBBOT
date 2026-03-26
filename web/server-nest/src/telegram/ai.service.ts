import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SystemContext } from './context.service';

const MODEL_ID = 'claude-haiku-4-5-20251001';
const MAX_TOKENS = 1000;
const API_TIMEOUT_MS = 30_000;

/** Wraps Anthropic SDK for admin AI questions. */
@Injectable()
export class AiService implements OnModuleInit {
  private readonly logger = new Logger(AiService.name);
  private client: InstanceType<typeof import('@anthropic-ai/sdk').default> | null = null;

  constructor(private readonly configService: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const apiKey = this.configService.get<string>('ANTHROPIC_API_KEY');
    if (!apiKey) {
      this.logger.warn('ANTHROPIC_API_KEY not set — AI service disabled');
      return;
    }

    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    this.client = new Anthropic({ apiKey, timeout: API_TIMEOUT_MS });
    this.logger.log('Anthropic client initialized');
  }

  /** Sends a question to Claude with platform context. Returns the response text. */
  async ask(question: string, context: SystemContext): Promise<string> {
    if (!this.client) {
      return 'AI service is not configured. Set ANTHROPIC_API_KEY.';
    }

    const systemPrompt = this.buildSystemPrompt(context);

    try {
      const response = await this.client.messages.create({
        model: MODEL_ID,
        max_tokens: MAX_TOKENS,
        system: systemPrompt,
        messages: [{ role: 'user', content: question }],
      });

      const textBlock = response.content.find(
        (block) => block.type === 'text',
      );
      return textBlock && 'text' in textBlock
        ? textBlock.text
        : 'No response from AI.';
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Claude API error: ${msg}`);
      return `AI error: ${msg}`;
    }
  }

  /** Returns true if the Anthropic client has been initialized. */
  isAvailable(): boolean {
    return this.client !== null;
  }

  private buildSystemPrompt(ctx: SystemContext): string {
    return [
      'You are Kreaker Admin Bot — AI assistant for the Kreaker funding rate arbitrage platform.',
      'You help admins (Danil and Maxim) monitor the platform, analyze issues, and suggest improvements.',
      '',
      'Current platform state:',
      `- Active users: ${ctx.activeUsers}`,
      `- Running bots: ${ctx.runningBots}`,
      `- Recent errors (24h): ${ctx.errorsLast24h}`,
      '',
      'Answer concisely in Russian. Max 500 words.',
    ].join('\n');
  }
}
