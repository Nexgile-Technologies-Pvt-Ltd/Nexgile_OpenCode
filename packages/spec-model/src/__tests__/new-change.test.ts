import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BUG_WORDS, changeKindOf, isNearlySameName, pageAbout, SMALL_WORDS } from '../new-change.ts';
import { CHANGE_SENTENCES, PAGES_OF_THE_SHOP } from './fixtures/change-sentences.ts';

describe('changeKindOf', () => {
  test('the twelve sentences: the kind of each, and the page that is there already', () => {
    for (const { text, kind, page } of CHANGE_SENTENCES) {
      expect({ text, kind: changeKindOf(text), page: pageAbout(text, PAGES_OF_THE_SHOP)?.title ?? null }).toEqual({ text, kind, page: page ?? null });
    }
    expect(CHANGE_SENTENCES).toHaveLength(12);
  });

  test('a word counts as a whole word, with its endings, in any case, and also after a short "not"', () => {
    for (const text of ['The page crashes.', 'It CRASHED twice', 'Checkout doesn’t work', "Checkout doesn't work on a phone", 'The basket is empty since  the\nupdate', 'Errors on every page']) expect(changeKindOf(text)).toBe('bug');
    for (const text of ['Terrorism insurance', 'Add debugging tools', 'Children color a picture book in the app'.replace('color', 'draw in'), 'A hideout for the game', '']) expect(changeKindOf(text)).toBe('feature');
    expect(changeKindOf('Hide the button, it gives an error')).toBe('bug');
  });

  test('a language without words here asks for a feature', () => {
    expect(changeKindOf('ग्राहक को अपनी टोकरी हर डिवाइस पर मिलनी चाहिए।')).toBe('feature');
  });
});

describe('isNearlySameName', () => {
  test('the same page in other words, and other pages', () => {
    for (const [a, b] of [['Saved basket', 'Saved baskets'], ['Saved basket', 'The basket, saved'], ['Saved basket', 'saved-BASKET'], ['Saved basket', 'Saved bakset'], ['Checkout', 'Checkouts'], ['Rating', 'Ratings'], ['Address', 'Addresses'], ['Café menu', 'Cafe menus'], ['टोकरी', 'टोकरी'], ['The page', 'the page']]) {
      expect([a, b, isNearlySameName(a!, b!)]).toEqual([a, b, true]);
      expect([b, a, isNearlySameName(b!, a!)]).toEqual([b, a, true]);
    }
    for (const [a, b] of [['Saved basket', 'Shared basket'], ['Saved basket', 'Saved basket on the phone'], ['Pay by card', 'Pay by cash'], ['Basket', 'Budget'], ['Rating', 'Routing'], ['Log in', 'Log out'], ['', ''], ['Orders', '订单'], ['Rule 1', 'Rule 2'], ['कल', 'काल']]) {
      expect([a, b, isNearlySameName(a!, b!)]).toEqual([a, b, false]);
    }
  });
});

describe('pageAbout', () => {
  const pages = [{ title: 'Basket' }, { title: 'Saved basket' }, { title: 'Saved basket on the phone' }, { title: 'टोकरी सहेजें' }];
  test('every word of its name is in the text, and the longest name wins', () => {
    expect(pageAbout('The saved basket should be kept for 60 days', pages)?.title).toBe('Saved basket');
    expect(pageAbout('On the phone, baskets that were saved are lost', pages)?.title).toBe('Saved basket on the phone');
    expect(pageAbout('कृपया टोकरी सहेजें बटन बदलें', pages)?.title).toBe('टोकरी सहेजें');
  });
  test('a name of one word needs more than to be mentioned', () => {
    expect(pageAbout('A basket for gifts', pages)).toBeNull();
    expect(pageAbout('The basket', pages)?.title).toBe('Basket');
    expect(pageAbout('Send an invoice', pages)).toBeNull();
    expect(pageAbout('', pages)).toBeNull();
    expect(pageAbout('Anything', [])).toBeNull();
  });
});

describe('the skill Get started', () => {
  test('names each word that these rules know', () => {
    const skill = readFileSync(new URL('../skills/builtin/get-started.md', import.meta.url), 'utf8');
    const section = /^## A new change$([\s\S]*?)(?=^## )/mu.exec(skill)?.[1] ?? '';
    for (const word of [...BUG_WORDS, ...SMALL_WORDS]) expect(section).toContain(`"${word}"`);
  });
});
