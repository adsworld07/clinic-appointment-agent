import { isAllowedOrigin } from './setup-app.js';

describe('isAllowedOrigin (CORS)', () => {
  const prod = { APP_URL: 'https://app.clinic.example', NODE_ENV: 'production' as const };
  const dev = { APP_URL: 'http://localhost:3020', NODE_ENV: 'development' as const };

  it('production allows only the real web app', () => {
    expect(isAllowedOrigin('https://app.clinic.example', prod)).toBe(true);
    expect(isAllowedOrigin('http://localhost:3020', prod)).toBe(false);
    expect(isAllowedOrigin('https://evil.example', prod)).toBe(false);
    expect(isAllowedOrigin('https://app.clinic.example.evil.example', prod)).toBe(false);
  });

  it('development also allows any localhost port, but nothing else', () => {
    expect(isAllowedOrigin('http://localhost:3020', dev)).toBe(true);
    expect(isAllowedOrigin('http://localhost:3001', dev)).toBe(true);
    expect(isAllowedOrigin('http://127.0.0.1:3005', dev)).toBe(true);
    expect(isAllowedOrigin('https://evil.example', dev)).toBe(false);
    expect(isAllowedOrigin('http://localhost.evil.example:3000', dev)).toBe(false);
  });

  it('requests without an Origin header are not CORS requests', () => {
    expect(isAllowedOrigin(undefined, prod)).toBe(true);
  });
});
