import { LlmError, postJson, type ChatItem, type LlmProvider, type LlmRequest, type LlmResult, type TranscriptResult } from './types.js';

type OpenAiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

interface OpenAiResponse {
  model?: string;
  choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Exported for tests. */
export function toOpenAiMessages(system: string, items: ChatItem[]): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: 'system', content: system }];
  for (const it of items) {
    if (it.role === 'user') out.push({ role: 'user', content: it.text });
    else if (it.role === 'assistant') {
      out.push({
        role: 'assistant',
        content: it.text ?? null,
        ...(it.toolCalls?.length ? { tool_calls: it.toolCalls.map((c) => ({ id: c.id, type: 'function' as const, function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : {}),
      });
    } else out.push({ role: 'tool', tool_call_id: it.callId, content: JSON.stringify(it.result) });
  }
  return out;
}

/** OpenAI via the Chat Completions API with function tools. */
export class OpenAiProvider implements LlmProvider {
  readonly name = 'openai';
  readonly paid = true;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl = 'https://api.openai.com',
    private readonly transcribeModel = 'gpt-4o-mini-transcribe',
  ) {}

  async complete(req: LlmRequest): Promise<LlmResult> {
    const res = await postJson<OpenAiResponse>(
      `${this.baseUrl}/v1/chat/completions`,
      { Authorization: `Bearer ${this.apiKey}` },
      {
        model: this.model,
        messages: toOpenAiMessages(req.system, req.items),
        tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
        tool_choice: 'auto',
      },
    );
    const msg = res.choices?.[0]?.message;
    const toolCalls = (msg?.tool_calls ?? []).map((c) => {
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(c.function.arguments || '{}') as Record<string, unknown>;
      } catch {
        args = {};
      }
      return { id: c.id, name: c.function.name, args };
    });
    return {
      text: msg?.content?.trim() || undefined,
      toolCalls,
      usage: { input: res.usage?.prompt_tokens ?? 0, output: res.usage?.completion_tokens ?? 0 },
      model: res.model ?? this.model,
    };
  }

  /** OpenAI's speech-to-text endpoint (multipart upload). */
  async transcribe(audio: Buffer, mimeType: string): Promise<TranscriptResult> {
    const ext = /ogg|opus/.test(mimeType) ? 'ogg' : /mpeg|mp3/.test(mimeType) ? 'mp3' : /mp4|m4a|aac/.test(mimeType) ? 'm4a' : /wav/.test(mimeType) ? 'wav' : 'ogg';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType.split(';')[0] }), `voice.${ext}`);
    form.append('model', this.transcribeModel);
    form.append('prompt', 'A patient speaking to a clinic receptionist in English, Hindi or Hinglish.');
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${this.apiKey}` }, body: form, signal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw new LlmError(`AI provider unreachable: ${(e as Error).message}`, true);
    }
    const json = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string }; usage?: { input_tokens?: number; output_tokens?: number } };
    if (!res.ok) throw new LlmError(`AI provider error ${res.status}: ${json.error?.message ?? 'unknown'}`, res.status === 429 || res.status >= 500);
    return { text: (json.text ?? '').trim(), usage: { input: json.usage?.input_tokens ?? 0, output: json.usage?.output_tokens ?? 0 }, model: this.transcribeModel };
  }
}
