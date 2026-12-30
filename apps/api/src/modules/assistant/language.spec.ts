import { langOf } from './language.js';

describe('langOf (newest first)', () => {
  it('is not changed by taps on English labels', () => {
    const taps = Array.from({ length: 6 }, () => '[button: slot:x] Today 11:15 AM');
    expect(langOf([...taps, 'Mujhe kal doctor ko dikhana hai'])).toBe('hinglish');
    expect(langOf([...taps, 'मुझे अपॉइंटमेंट चाहिए'])).toBe('hi');
  });
  it('still follows a patient who switches language by typing', () => {
    expect(langOf(['Can I come at five please?', 'Mujhe kal doctor ko dikhana hai'])).toBe('en');
    expect(langOf(['Mujhe kal doctor ko dikhana hai', 'I would like an appointment'])).toBe('hinglish');
  });
  it('uses a translated button when nothing was typed', () => {
    expect(langOf(['[button: menu:book] अपॉइंटमेंट बुक करें'])).toBe('hi');
    expect(langOf(['[button: menu:book] Book appointment'])).toBe('en');
    expect(langOf([])).toBe('en');
  });
});
