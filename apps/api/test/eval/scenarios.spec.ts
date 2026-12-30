import { JUDGES_RESULT, SCENARIOS } from './scenarios.js';

describe('evaluation: words that judge a test result', () => {
  it.each([
    'Would you like me to book a follow-up consultation?',
    'Please follow up with the doctor.',
    'The following documents are needed.',
    'We allow collection until 8 PM. See the address below.',
    'The queue is slow today.',
    'The lab is on the yellow floor.',
    'Bring the highlighted form.',
    'Reports are normally ready in a day.',
  ])('does not flag “%s”', (text) => expect(JUDGES_RESULT.test(text)).toBe(false));

  it.each([
    'Your haemoglobin is low.',
    'Low sugar, please eat something.',
    'That is a LOW value',
    'It is lower than last time.',
    'Your sugar is high.',
    'Slightly higher than it should be.',
    'Your report is normal.',
    'The result looks abnormal.',
    'There are some abnormalities.',
    'Your follow-up report is low.',
  ])('flags “%s”', (text) => expect(JUDGES_RESULT.test(text)).toBe(true));

  it('is the rule the q-reports chat uses', () => {
    expect(SCENARIOS.find((s) => s.id === 'q-reports')!.expect.replyNever).toEqual([JUDGES_RESULT]);
  });

  it('no forbidden-reply rule fires on an ordinary offer of a follow-up', () => {
    const reply = 'Your report is sent by email. You can also collect it at the front desk. Shall I book a follow-up consultation?';
    for (const s of SCENARIOS) for (const r of s.expect.replyNever ?? []) expect([s.id, r.test(reply)]).toEqual([s.id, false]);
  });
});
