import { describe, expect, it } from 'bun:test';
import { generateUniqueSlug, plainLetters, slugifyName } from '../slug.ts';

describe('slugs of names', () => {
  it('keeps the letters of a name that has accents', () => {
    expect(slugifyName('Größe prüfen', 'project')).toBe('grosse-prufen');
    expect(slugifyName('Café Ærø, Łódź', 'project')).toBe('cafe-aero-lodz');
    expect(plainLetters('İSTANBUL ı')).toBe('istanbul i');
  });

  it('falls back when a name has no Latin letter', () => {
    expect(slugifyName('订单', 'project')).toBe('project');
  });

  it('numbers a slug that is taken', () => {
    expect(generateUniqueSlug('Größe', new Set(['grosse', 'grosse-2']), 'project')).toBe('grosse-3');
  });
});
