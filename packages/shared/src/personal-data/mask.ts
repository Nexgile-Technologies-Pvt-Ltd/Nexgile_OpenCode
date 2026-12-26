/**
 * Hiding what the finder found (DSI-6): each value gives way to a marker that says what stood there, a column a person
 * leaves out keeps its heading and loses its values, and everything else stays as it was, character for character.
 * `coverExample` shows enough of a value for a person to see what was meant, and no more.
 */

import { scanPersonalData, type PersonalDataScan, type PersonalDataScanOptions } from './find.ts';
import type { PersonalDataKind } from './kinds.ts';

/** What stands in place of a value. English, as the notes of the converter are: it is part of the file's text. */
export const PERSONAL_DATA_MARKERS: Readonly<Record<PersonalDataKind, string>> = {
  person_name: '[name hidden]',
  email: '[email address hidden]',
  phone: '[phone number hidden]',
  address: '[address hidden]',
  birth_date: '[date of birth hidden]',
  iban: '[IBAN hidden]',
  card: '[card number hidden]',
  national_id: '[national number hidden]',
  ip_address: '[IP address hidden]',
};

export interface PersonalDataMaskChoice {
  /** The kinds to hide; every kind when left out. */
  kinds?: readonly PersonalDataKind[];
  /** Columns whose values go altogether, as `<table>:<column>` (a finding's `table` and `column`). */
  leaveOut?: readonly string[];
}

/** `text` with the chosen values hidden, and how many of each kind were. */
export function maskPersonalData(
  text: string,
  options: { scan?: PersonalDataScan } & PersonalDataScanOptions & PersonalDataMaskChoice = {},
): { text: string; hidden: Partial<Record<PersonalDataKind, number>> } {
  const { places } = options.scan ?? scanPersonalData(text, options);
  const kinds = options.kinds ? new Set(options.kinds) : null;
  const leaveOut = new Set(options.leaveOut);
  const parts: string[] = [];
  const hidden: Partial<Record<PersonalDataKind, number>> = {};
  let at = 0;
  for (const place of places) {
    const gone = place.column !== null && leaveOut.has(place.column);
    if (!gone && kinds && !kinds.has(place.kind)) continue;
    parts.push(text.slice(at, place.start), gone ? '' : PERSONAL_DATA_MARKERS[place.kind]);
    at = place.end;
    hidden[place.kind] = (hidden[place.kind] ?? 0) + 1;
  }
  parts.push(text.slice(at));
  return { text: parts.join(''), hidden };
}

const DOT = '•';
const letters = (text: string) => Array.from(text);
/** The first character of each word, the rest covered. */
const initials = (text: string) => text.replace(/[\p{L}\p{M}\p{N}]+/gu, word => letters(word)[0]! + DOT.repeat(Math.min(5, letters(word).length - 1)));

/** A value partly covered: `a•••@m•••.com`, `DE•••• 00`, `A••• M•••••`. Shown to a person who decides; never stored. */
export function coverExample(kind: PersonalDataKind, value: string): string {
  const text = value.trim().slice(0, 200);
  switch (kind) {
    case 'email': {
      const at = text.indexOf('@');
      const dot = text.lastIndexOf('.');
      if (at < 1 || dot < at) return initials(text);
      return `${letters(text)[0]}${DOT.repeat(3)}@${letters(text.slice(at + 1))[0]}${DOT.repeat(3)}${text.slice(dot)}`;
    }
    case 'person_name':
    case 'address':
      return initials(text).slice(0, 60);
    case 'birth_date':
      // the year stays, so that a person sees it is a date of birth
      return text.replace(/\p{L}+|\p{N}+/gu, part => (/^(?:19|20)\d{2}$/.test(part) ? part : DOT.repeat(Math.min(3, part.length))));
    case 'iban':
      return `${text.slice(0, 2)}${DOT.repeat(4)} ${text.slice(-2)}`;
    case 'ip_address':
      return /^\d+\./.test(text) ? `${text.split('.')[0]}.${DOT}.${DOT}.${DOT}` : `${text.split(':')[0]}:${DOT.repeat(3)}`;
    case 'phone':
      return `${/^\+ ?\d{1,2}/.exec(text)?.[0] ?? ''}${DOT.repeat(4)} ${text.replace(/\D/g, '').slice(-2)}`;
    case 'card':
    case 'national_id':
      return `${DOT.repeat(4)} ${text.replace(/[^\p{L}\p{N}]/gu, '').slice(-2)}`;
  }
}

/** At most `each` different covered examples of every kind found, from the start of the text. */
export function coveredExamples(text: string, scan: PersonalDataScan, each = 3): Partial<Record<PersonalDataKind, string[]>> {
  const out: Partial<Record<PersonalDataKind, string[]>> = {};
  for (const place of scan.places) {
    const list = (out[place.kind] ??= []);
    if (list.length >= each) continue;
    const example = coverExample(place.kind, text.slice(place.start, place.end));
    if (!list.includes(example)) list.push(example);
  }
  return out;
}
