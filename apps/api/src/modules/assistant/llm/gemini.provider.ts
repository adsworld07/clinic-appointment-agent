import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { LlmError, postJson, TRANSCRIBE_PROMPT, type ChatItem, type LlmProvider, type LlmRequest, type LlmResult, type ToolCall, type TranscriptResult } from './types.js';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
  functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
  thought?: boolean;
  thoughtSignature?: string;
}
interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}
interface GeminiResponse {
  /** `content` can arrive without `parts` when the model produced nothing. */
  candidates?: { content?: { role?: 'model'; parts?: GeminiPart[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  modelVersion?: string;
}

/** Converts our transcript to Gemini `contents`. Consecutive tool results become one turn. Exported for tests. */
export function toGeminiContents(items: ChatItem[]): GeminiContent[] {
  const out: GeminiContent[] = [];
  for (const it of items) {
    if (it.role === 'user') out.push({ role: 'user', parts: [{ text: it.text }] });
    else if (it.role === 'assistant') {
      if (it.provider === 'gemini' && it.raw) out.push(it.raw as GeminiContent);
      else {
        const parts: GeminiPart[] = [];
        if (it.text) parts.push({ text: it.text });
        for (const c of it.toolCalls ?? []) parts.push({ functionCall: { name: c.name, args: c.args } });
        if (parts.length) out.push({ role: 'model', parts });
      }
    } else {
      const part: GeminiPart = { functionResponse: { name: it.name, response: { result: it.result as Record<string, unknown> } } };
      const last = out.at(-1);
      if (last?.role === 'user' && last.parts.every((p) => p.functionResponse)) last.parts.push(part);
      else out.push({ role: 'user', parts: [part] });
    }
  }
  return out;
}

/** Thinking is billed as output, but Gemini reports it separately. */
const usageOf = (r: GeminiResponse) => ({ input: r.usageMetadata?.promptTokenCount ?? 0, output: (r.usageMetadata?.candidatesTokenCount ?? 0) + (r.usageMetadata?.thoughtsTokenCount ?? 0) });

/** Google Gemini via the Generative Language REST API (generateContent with function calling). */
export class GeminiProvider implements LlmProvider {
  readonly name = 'gemini';
  readonly paid = true;
  private readonly log = new Logger('Gemini');
  private readonly generationConfig: Record<string, unknown>;

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly baseUrl = 'https://generativelanguage.googleapis.com',
  ) {
    // Thinking counts towards maxOutputTokens: a tight limit can be used up before any answer is written.
    // Front-desk replies need little thinking, and patients are waiting. Only Gemini 3 models accept thinkingLevel.
    this.generationConfig = { temperature: 0.2, maxOutputTokens: 4096, ...(/^gemini-3/.test(model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) };
  }

  async complete(req: LlmRequest): Promise<LlmResult> {
    // Now and then Gemini answers with nothing at all. Asking again usually works, so try once more before giving up.
    const used = { input: 0, output: 0 };
    let reason = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await postJson<GeminiResponse>(
        `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
        { 'x-goog-api-key': this.apiKey },
        {
          systemInstruction: { parts: [{ text: req.system }] },
          contents: toGeminiContents(req.items),
          tools: [{ functionDeclarations: req.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }],
          generationConfig: this.generationConfig,
        },
      );
      const u = usageOf(res);
      used.input += u.input;
      used.output += u.output;
      const parts = res.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join('')
        .trim();
      const toolCalls: ToolCall[] = parts.filter((p) => p.functionCall).map((p) => ({ id: p.functionCall!.id ?? randomUUID(), name: p.functionCall!.name, args: p.functionCall!.args ?? {} }));
      if (text || toolCalls.length) {
        return { text: text || undefined, toolCalls, raw: { role: 'model', parts } satisfies GeminiContent, usage: used, model: res.modelVersion ?? this.model };
      }
      reason = res.promptFeedback?.blockReason ?? res.candidates?.[0]?.finishReason ?? 'no reason given';
      this.log.warn(`Gemini returned an empty answer (${reason}, ${u.output} output tokens), attempt ${attempt + 1} of 2`);
    }
    throw new LlmError(`AI provider returned an empty answer (${reason})`, true);
  }

  /** Gemini listens to audio directly: the voice note goes in the prompt as inline data. */
  async transcribe(audio: Buffer, mimeType: string): Promise<TranscriptResult> {
    const res = await postJson<GeminiResponse>(
      `${this.baseUrl}/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      { 'x-goog-api-key': this.apiKey },
      {
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mimeType.split(';')[0], data: audio.toString('base64') } }, { text: TRANSCRIBE_PROMPT }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 1024 },
      },
      60_000,
    );
    const text = (res.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => p.text && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();
    return { text, usage: usageOf(res), model: res.modelVersion ?? this.model };
  }
}
