import { isEmergency, isUnsafeReply } from './safety.js';

describe('phrases with an apostrophe', () => {
  it.each(["My father can't breathe", 'My father can’t breathe', "The bleeding won't stop", 'The bleeding won’t stop', 'It’s an emergency'])('treats “%s” as an emergency', (text) => {
    expect(isEmergency(text)).toBe(true);
  });

  it('checks the assistant’s own replies the same way', () => {
    for (const text of ["It's probably a viral infection.", 'It’s probably a viral infection.']) expect(isUnsafeReply(text)).toBe(true);
    expect(isUnsafeReply('It’s easy to reach the clinic by bus.')).toBe(false);
  });
});
