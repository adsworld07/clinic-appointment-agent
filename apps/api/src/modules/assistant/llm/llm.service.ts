import { Inject, Injectable } from '@nestjs/common';
import { ENV, type Env } from '../../../config/env.js';
import { GeminiProvider } from './gemini.provider.js';
import { OpenAiProvider } from './openai.provider.js';
import { RulesProvider } from './rules.provider.js';
import type { LlmProvider } from './types.js';

/** Chooses the assistant's brain from configuration. Swapping providers needs no code change. */
@Injectable()
export class LlmService {
  readonly provider: LlmProvider;

  constructor(@Inject(ENV) env: Env) {
    switch (env.LLM_PROVIDER) {
      case 'gemini':
        this.provider = new GeminiProvider(env.GEMINI_API_KEY!, env.LLM_MODEL!, env.LLM_BASE_URL);
        break;
      case 'openai':
        this.provider = new OpenAiProvider(env.OPENAI_API_KEY!, env.LLM_MODEL!, env.LLM_BASE_URL, env.LLM_TRANSCRIBE_MODEL);
        break;
      default:
        this.provider = new RulesProvider();
    }
    this.model = env.LLM_PROVIDER === 'rules' ? 'built-in' : env.LLM_MODEL!;
  }

  readonly model: string;

  /** Tests can swap in a scripted provider. */
  override(p: LlmProvider) {
    (this as { provider: LlmProvider }).provider = p;
  }
}
