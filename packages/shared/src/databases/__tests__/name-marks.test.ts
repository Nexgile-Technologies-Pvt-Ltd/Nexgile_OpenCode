/** Names in the quotation marks of each language, and where a line of a French sentence may end. */
import { describe, expect, it } from 'bun:test';
import { marked, markedList, markedWithin, unbroken } from '../name-marks.ts';

describe('the marks around a name', () => {
  it.each([['en', '“A”'], ['de', '„A“'], ['de-AT', '„A“'], ['es', '«A»'], ['fr', '«\u00a0A\u00a0»'], ['it', '«A»'], ['ja', '「A」'], ['ko', '“A”'], ['pt-BR', '“A”'], ['zh-Hans', '“A”']])('are those of %s', (language, says) => {
    expect(marked('A', language)).toBe(says);
  });
  it('stand around each name of a list, also where one of them reads like two', () => {
    expect(markedList(['Type', 'Blocked, or not'], 'en')).toBe('“Type” and “Blocked, or not”');
    expect(markedList(['Storniert am', 'Geschlossen'], 'de', 'disjunction')).toBe('„Storniert am“ oder „Geschlossen“');
  });
  it('leave out the outer ones for a sentence that has them already', () => {
    expect(`„${markedWithin(['Bestellt am', 'Bezahlt am'], 'de')}“`).toBe('„Bestellt am“ und „Bezahlt am“');
    expect(`“${markedWithin(['Paid at'], 'en')}”`).toBe('“Paid at”');
  });
});

describe('where a line may end', () => {
  it('is never before a sign that French writes a blank before', () => {
    expect(unbroken('Non compté ici : « Annulé le » de « Facture ». Et pourquoi ? (« A »)', 'fr')).toBe('Non compté ici\u00a0: «\u00a0Annulé le\u00a0» de «\u00a0Facture\u00a0». Et pourquoi\u00a0? («\u00a0A\u00a0»)');
  });
  it('is as it was in every other language, and in a name that begins with such a sign', () => {
    expect(unbroken('Not counted here : “A”', 'en')).toBe('Not counted here : “A”');
    expect(unbroken('le champ :type', 'fr')).toBe('le champ :type');
  });
});
