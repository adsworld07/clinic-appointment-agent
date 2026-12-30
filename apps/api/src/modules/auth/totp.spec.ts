import { base32Decode, base32Encode, newRecoveryCodes, totpCode, verifyTotp, timeStep } from './totp.js';

// RFC 6238 Appendix B test secret: ASCII "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP (authenticator codes)', () => {
  it('matches the RFC 6238 SHA-1 test vectors (last 6 digits)', () => {
    const cases: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
    ];
    for (const [t, code] of cases) expect(totpCode(RFC_SECRET, Math.floor(t / 30))).toBe(code);
  });

  it('round-trips base32', () => {
    const b = Buffer.from('any bytes \u0000ÿ', 'latin1');
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
  });

  it('accepts one step of clock drift, refuses wrong and replayed codes', () => {
    const at = 1_800_000_000_000;
    const now = timeStep(at);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now), null, at)).toBe(now);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 1), null, at)).toBe(now - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 2), null, at)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now), now, at)).toBeNull(); // already used
    expect(verifyTotp(RFC_SECRET, 'abc123', null, at)).toBeNull();
  });

  it('makes distinct, readable recovery codes', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const c of codes) expect(c).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  });
});
