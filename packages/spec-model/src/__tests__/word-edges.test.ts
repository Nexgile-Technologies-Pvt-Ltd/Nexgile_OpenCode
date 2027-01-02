import { describe, expect, test } from 'bun:test';
import { ticketRefs } from '../change-reason.ts';
import { flagNamer } from '../feature-flags.ts';
import { placesOfRule } from '../name-places.ts';
import { checkCaseNumbers } from '../theme-case.ts';
import { textPieces } from '../value-places.ts';
import { OF_A_WORD } from '../word-edges.ts';

/** A number in a sentence of a language that writes on without a space, and in one that does not. */
const IN_A_SENTENCE: Record<string, (id: string) => string> = {
  English: (id) => `It follows ${id} and more.`,
  Chinese: (id) => `根据${id}处理订单。`,
  Japanese: (id) => `これは${id}に従う。`,
  Korean: (id) => `주문은 ${id}을 따른다.`,
  Thai: (id) => `ตาม${id}ทุกครั้ง`,
};
/** Another word, in each of them. */
const INSIDE_A_WORD = [(id: string) => `x${id} and more`, (id: string) => `é${id}`, (id: string) => `${id}a and more`, (id: string) => `${id}ß`, (id: string) => `根据${id}a处理`];

const READERS: Record<string, { id: string; finds: (text: string) => boolean }> = {
  'the ticket that a commit names': { id: 'SHOP-123', finds: (t) => ticketRefs(t).some((r) => r.kind === 'key' && r.key === 'SHOP-123') },
  'the issue that a commit names': { id: '#12', finds: (t) => ticketRefs(t).some((r) => r.kind === 'issue' && r.number === 12) },
  'a rule that is gone': { id: 'REQ-ORD-001', finds: (t) => placesOfRule(textPieces(t), { ref: 'REQ-ORD-001', text: '' }).length === 1 },
  'a flag': { id: 'new-pricing', finds: (t) => flagNamer(['new-pricing'])(t).length === 1 },
  // the digits of a key are no number that a business case has to say the source of
  'the key of a ticket in a business case': { id: 'SHOP-123', finds: (t) => checkCaseNumbers(t, new Map()).length === 0 },
};

describe('a number ends where its sentence goes on without a space', () => {
  for (const [name, { id, finds }] of Object.entries(READERS))
    test(name, () => {
      expect(Object.entries(IN_A_SENTENCE).flatMap(([language, say]) => (finds(say(id)) ? [] : [language]))).toEqual([]);
      expect(INSIDE_A_WORD.map((say) => say(id)).filter(finds)).toEqual([]);
    });
});

test('a letter of a word, and one that ends a number', () => {
  const isOfAWord = (sign: string) => new RegExp(`^${OF_A_WORD}$`, 'u').test(sign);
  expect(['a', 'É', 'ß', 'ж', 'ع', '7', '٧'].filter((s) => !isOfAWord(s))).toEqual([]);
  expect(['的', 'は', 'カ', '을', 'ท', ' ', '_', '-', '（', '.'].filter(isOfAWord)).toEqual([]);
});
