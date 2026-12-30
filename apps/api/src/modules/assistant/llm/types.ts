/** Provider-neutral chat + tool-calling types. Each provider translates to its own API format. */

export interface JsonSchema {
  type: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: string[];
}

export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type ChatItem =
  | { role: 'user'; text: string }
  /** `raw` is the provider's own message object, echoed back verbatim when required (e.g. Gemini thought signatures). */
  | { role: 'assistant'; text?: string; toolCalls?: ToolCall[]; raw?: unknown; provider?: string }
  | { role: 'tool'; callId: string; name: string; result: unknown };

export interface LlmRequest {
  system: string;
  items: ChatItem[];
  tools: ToolSpec[];
}

export interface LlmResult {
  text?: string;
  toolCalls: ToolCall[];
  raw?: unknown;
  usage: { input: number; output: number };
  model: string;
}

export interface TranscriptResult {
  text: string;
  usage: { input: number; output: number };
  model: string;
}

export interface LlmProvider {
  readonly name: string;
  /** Whether calls cost money (logged to the usage ledger). */
  readonly paid: boolean;
  complete(req: LlmRequest): Promise<LlmResult>;
  /** Speech to text for voice notes. Providers without it make the assistant ask the patient to type. */
  transcribe?(audio: Buffer, mimeType: string): Promise<TranscriptResult>;
}

/** The instruction used by models that transcribe through a normal prompt. */
export const TRANSCRIBE_PROMPT =
  'Transcribe this WhatsApp voice message from a patient to a clinic, word for word, in the language it was spoken. ' +
  'Write Hindi and other Indian languages in their own script, and English words in English. Output only the transcript, nothing else. ' +
  'If there is no clear speech, output exactly: [unclear]';

export class LlmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

/** Fetch with timeout and uniform error handling. API keys go in headers, never in logs. */
export async function postJson<T>(url: string, headers: Record<string, string>, body: unknown, timeoutMs = 30_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new LlmError(`AI provider unreachable: ${(e as Error).message}`, true);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & T;
  if (!res.ok) throw new LlmError(`AI provider error ${res.status}: ${json.error?.message ?? 'unknown'}`, res.status === 429 || res.status >= 500);
  return json;
}
