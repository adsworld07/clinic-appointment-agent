import { toTranscript } from './turn.processor.js';

const patient = (body: string, handled = false) => ({ direction: 'INBOUND', senderType: 'PATIENT', body, payload: null, handledAt: handled ? new Date() : null });
const clinic = (body: string, senderType = 'AI') => ({ direction: 'OUTBOUND', senderType, body, payload: null, handledAt: null });

describe('toTranscript', () => {
  it('ends with the patient even when a notice went out before the reply', () => {
    expect(toTranscript([patient('Hi', true), clinic('Hello!'), patient('Cancel it'), patient('please'), clinic('Reminder: tomorrow 10 am', 'SYSTEM')])).toEqual([
      { role: 'user', text: 'Hi' },
      { role: 'assistant', text: 'Hello!\nReminder: tomorrow 10 am' },
      { role: 'user', text: 'Cancel it\nplease' },
    ]);
  });

  it('keeps an ordinary chat in order', () => {
    expect(toTranscript([patient('Hi', true), clinic('Hello!'), patient('Timings?')]).map((i) => i.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('copes with a first message followed only by a notice', () => {
    expect(toTranscript([patient('Cancel my appointment'), clinic('You are booked for Tuesday.', 'SYSTEM')])).toEqual([{ role: 'user', text: 'Cancel my appointment' }]);
  });

  it('puts a reply before a message that arrived while it was being written', () => {
    expect(toTranscript([patient('What are your timings?', true), patient('And parking?'), clinic('We are open 9 to 6.')])).toEqual([
      { role: 'user', text: 'What are your timings?' },
      { role: 'assistant', text: 'We are open 9 to 6.' },
      { role: 'user', text: 'And parking?' },
    ]);
  });
});
