/**
 * The signs of a text as the patterns know them. Word writes a number that must not be broken with other spaces and
 * hyphens (`DE89\u00A03704`, `536\u201190\u20114399`), a page of the web too; a number copied from a telephone brings
 * marks along that nobody sees; and a Japanese text has full-width digits. To a person all of them are the same number.
 */

import { readWithoutFirst, type ReadText } from '../utils/markdown-escapes.ts';

/** Spaces of another width or that do not break, hyphens that are no `-`, and full-width digits, letters, `+`, `-`, `.` and `@`. */
const OTHER_SIGNS = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[\u2010\u2011]|[\uFF0B\uFF0D\uFF0E\uFF10-\uFF19\uFF20-\uFF3A\uFF41-\uFF5A]/g;
/** Characters without a width: soft hyphens, joiners, marks of the direction of writing. */
const UNSEEN = /[\u00AD\u034F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g;

const usualSign = (sign: string): string => {
  const code = sign.charCodeAt(0);
  if (code >= 0xff01) return String.fromCharCode(code - 0xfee0);
  return code === 0x2010 || code === 0x2011 ? '-' : ' ';
};

/** The text with the usual sign for each of them, one for one: every character keeps its place. */
export const withUsualSigns = (text: string): string => text.replace(OTHER_SIGNS, usualSign);

/** The text without what nobody sees, and the place of each part. */
export const readWithoutUnseen = (text: string): ReadText => readWithoutFirst(text, UNSEEN);

/** A single value (a cell) as a person reads it. */
export const readValue = (text: string): string => withUsualSigns(text).replace(UNSEEN, '').trim();
