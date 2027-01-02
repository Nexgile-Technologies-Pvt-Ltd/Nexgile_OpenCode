/** The days on which a company works, in the languages of the product. */
import { describe, expect, it } from 'bun:test';
import { resolve } from 'node:path';
import { holidayPlaceInWords, weekdayInWords, weekInWords, workingDaysInWords } from '../working-days.ts';

const LOCALES = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'zh-Hans'];
const USUAL = ['mon', 'tue', 'wed', 'thu', 'fri'];
const words = (language: string) => {
  const own = require(resolve(import.meta.dir, `../../i18n/locales/${language}.json`)) as Record<string, string>;
  return (key: string, values: Record<string, string>) => own[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? `{${name}}`);
};

describe('the days on which people work', () => {
  it('has days that follow each other as one time, and the others by their names', () => {
    expect(weekInWords(USUAL, 'de')).toBe('Montag – Freitag');
    expect(weekInWords(['mon', 'tue', 'wed', 'thu', 'sat'], 'en')).toBe('Monday – Thursday and Saturday');
    expect(weekInWords(['sat', 'mon'], 'en')).toBe('Monday and Saturday');
    expect(weekInWords(['sun'], 'fr')).toBe('dimanche');
    expect([weekdayInWords('wed', 'de', 'short'), weekdayInWords('wed', 'en'), weekdayInWords('soon', 'en')]).toEqual(['Mi', 'Wednesday', 'soon']);
  });
  it('calls a place as people call it, and by its code where nobody says what the region is called', () => {
    expect([holidayPlaceInWords('at', 'de'), holidayPlaceInWords('de-by', 'de', 'Bayern'), holidayPlaceInWords('de-by', 'en'), holidayPlaceInWords('fr-met', 'ja')]).toEqual(['Österreich', 'Deutschland, Bayern', 'Germany (de-by)', 'フランス (fr-met)']);
  });
  it('says in every language which days they are and which are left out, with every value in its place', () => {
    for (const language of LOCALES) {
      const t = words(language);
      const plain = workingDaysInWords({ week: USUAL, holidays: null, closed: null }, language, t);
      const holidays = workingDaysInWords({ week: USUAL, holidays: 'Berlin', closed: null }, language, t);
      const closed = workingDaysInWords({ week: USUAL, holidays: 'Berlin', closed: ['24.12.2026', '31.12.2026'] }, language, t);
      const some = workingDaysInWords({ week: USUAL, holidays: null, closed: [] }, language, t);
      expect([language, plain === weekInWords(USUAL, language), holidays.includes(plain), holidays.includes('Berlin'), closed.includes('24.12.2026') && closed.includes('31.12.2026'), new Set([plain, holidays, closed, some]).size, /[{}]/.test(holidays + closed + some)]).toEqual([language, true, true, true, true, 4, false]);
    }
  });
  it('reads in English as somebody would say it', () => {
    expect(workingDaysInWords({ week: USUAL, holidays: 'Germany, Berlin', closed: ['Dec 24, 2026'] }, 'en', words('en'))).toBe('Monday – Friday, without public holidays (Germany, Berlin) and days on which the company is closed (Dec 24, 2026)');
  });
});
