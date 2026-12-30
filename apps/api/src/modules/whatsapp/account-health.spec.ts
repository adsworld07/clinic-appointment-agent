import { isCredentialError } from './account-health.service.js';
import { GraphError } from './graph.client.js';

describe('isCredentialError', () => {
  it.each([0, 10, 190, 200, 299, 131005])('treats Meta code %i as lost access', (code) => {
    expect(isCredentialError(new GraphError('x', 401, code))).toBe(true);
  });
  it.each([1, 2, 4, 80007, 130429, 131000, 131016, 133004, 100, 131047])('treats Meta code %i as not a credential problem', (code) => {
    expect(isCredentialError(new GraphError('x', 500, code))).toBe(false);
  });
  it('ignores network failures and other errors', () => {
    expect(isCredentialError(new GraphError('network', 0))).toBe(false);
    expect(isCredentialError(new Error('boom'))).toBe(false);
    expect(isCredentialError(undefined)).toBe(false);
  });
});
