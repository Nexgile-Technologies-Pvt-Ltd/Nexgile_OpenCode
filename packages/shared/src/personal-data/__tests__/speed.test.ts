/**
 * DSI-6: a long hostile text takes time in proportion to its length, so an uploaded file cannot hold up a worker. Each
 * text is measured at two lengths; four times the length may take ten times as long (a pattern that backtracks takes
 * sixteen times and more), and the long one has a limit far above what it takes.
 */
import { describe, expect, it } from 'bun:test';
import { scanPersonalData } from '../find.ts';

const SHORT = 100_000;
const LONG = 400_000;
const PIECES: Readonly<Record<string, string>> = {
  digits: '1',
  'digits and spaces': '1 ',
  'digits and dashes': '0-',
  plus: '+1 ',
  zeros: '0 0',
  at: '@',
  'a@': 'a@',
  'a.b@': 'a.b@c.',
  dots: '1.',
  colons: 'a:',
  letters: 'ab',
  capitals: 'AB12',
  'IBAN starts': 'DE12 ',
  'born words': 'born ',
  'tel words': 'tel ( ',
  'tax words': 'tin 1',
  pipes: '|',
  'rule lines': '| - ',
  rules: '|a|\n|-|\n',
  quotes: '"',
  delimiters: ',;',
  spaces: ' ',
  'line ends': '\n',
  'numbers over line ends': 'tel 4006 7346\n9252 3202 ',
  'blanks around line ends': `a1${' '.repeat(50)}\n${' '.repeat(50)}`,
  'plus over line ends': '+43\n',
  'born over line ends': 'born on\n3 May\n',
  headings: '# ',
};

describe('time grows with the length only', () => {
  for (const [name, piece] of Object.entries(PIECES)) {
    it(name, () => {
      const time = (length: number, format: 'text' | 'csv') => {
        const text = piece.repeat(Math.ceil(length / piece.length));
        const start = performance.now();
        scanPersonalData(text, { format });
        return performance.now() - start;
      };
      for (const format of ['text', 'csv'] as const) {
        // the best of three, since another process may take the processor
        const best = (length: number) => Math.min(time(length, format), time(length, format), time(length, format));
        const [short, long] = [best(SHORT), best(LONG)];
        expect({ format, linear: long < Math.max(50, short * 10) }).toEqual({ format, linear: true });
        expect(long).toBeLessThan(2_000);
      }
    });
  }
});
