import { describe, expect, it } from 'vitest';
import type { Mistake } from '@shared/index';
import { highlight } from './highlight';

const m = (quote: string, type: Mistake['type'] = 'grammar'): Mistake => ({
  quote,
  type,
  fix: '',
  note: '',
});
const marked = (text: string, mistakes: Mistake[]) =>
  highlight(text, mistakes)
    .map((p) => (p.mistake ? `[${p.t}]` : p.t))
    .join('');

describe('highlight', () => {
  it('marks quotes and keeps the whole text', () => {
    expect(marked('Um, people is nice.', [m('people is'), m('Um', 'filler')])).toBe(
      '[Um], [people is] nice.',
    );
    expect(marked('All good.', [])).toBe('All good.');
  });
  it('matches whole words only', () => {
    expect(marked('This is it', [m('is')])).toBe('This [is] it');
  });
  it('gives a repeated quote the next free place', () => {
    expect(marked('um yes um no um', [m('um'), m('um')])).toBe('[um] yes [um] no um');
  });
  it('never overlaps: the longer quote wins', () => {
    expect(marked('people is nice and it is big', [m('is'), m('people is nice')])).toBe(
      '[people is nice] and it [is] big',
    );
    expect(marked('people is', [m('people is'), m('is')])).toBe('[people is]');
  });
});
