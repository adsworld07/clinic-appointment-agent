import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GeminiProvider } from './gemini.provider.js';

const usageMetadata = { promptTokenCount: 10, candidatesTokenCount: 2, thoughtsTokenCount: 5 };
const empty = { candidates: [{ content: { role: 'model' }, finishReason: 'STOP' }], usageMetadata };
const answer = { candidates: [{ content: { role: 'model', parts: [{ text: 'Hello' }] }, finishReason: 'STOP' }], usageMetadata };

describe('GeminiProvider with empty answers', () => {
  let server: Server;
  let replies: unknown[];
  let calls: number;
  let sent: { generationConfig: { maxOutputTokens: number; thinkingConfig?: unknown } };
  let provider: GeminiProvider;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      calls++;
      let body = '';
      for await (const chunk of req) body += chunk;
      sent = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json').end(JSON.stringify(replies.shift()));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    provider = new GeminiProvider('test', 'test-model', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  });
  beforeEach(() => (calls = 0));
  afterAll(() => new Promise((r) => server.close(r)));

  const ask = () => provider.complete({ system: '', items: [{ role: 'user', text: 'Hi' }], tools: [] });

  it('asks once more when the content has no parts, and counts all tokens used', async () => {
    replies = [empty, answer];
    expect(await ask()).toMatchObject({ text: 'Hello', toolCalls: [], usage: { input: 20, output: 14 } });
    expect(calls).toBe(2);
  });

  it('reports a retryable error with the reason when both answers are empty', async () => {
    replies = [empty, { promptFeedback: { blockReason: 'OTHER' } }];
    await expect(ask()).rejects.toMatchObject({ retryable: true, message: expect.stringContaining('OTHER') });
    expect(calls).toBe(2);
  });

  it('leaves room for thinking, and only sends the thinking level to models that accept it', async () => {
    replies = [answer, answer];
    await ask();
    expect(sent.generationConfig.maxOutputTokens).toBeGreaterThanOrEqual(4096);
    expect(sent.generationConfig.thinkingConfig).toBeUndefined();
    const gemini3 = new GeminiProvider('test', 'gemini-3-test', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    await gemini3.complete({ system: '', items: [{ role: 'user', text: 'Hi' }], tools: [] });
    expect(sent.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
  });
});
