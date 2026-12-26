/**
 * The words of an artifact's name, where the words are not divided by spaces. Pure and browser-safe:
 * the store's rule (validation.ts) and the names the app makes up (save-from-chat.ts, an Office file)
 * share it.
 */

import { ARTIFACT_LIMITS } from '@nexgile/core/types';

/**
 * Scripts written without spaces between words (Chinese, Japanese, Thai, Lao, Khmer, Myanmar).
 * A name in them is one run of characters, so its words cannot be counted by spaces.
 */
const UNSPACED_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** The longest run of such characters that still reads as a short name (about four words). */
const MAX_UNSPACED_NAME_CHARS = 16;

/** The longest word a made-up name takes over: the word after it still fits in the name. */
const MAX_NAME_PART_CHARS = 60;

export const MAX_NAME_LENGTH = 80;

/** Line breaks, tabs and other control characters: a name is one line. */
export const CONTROL_CHARACTER = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The words a name is made of, from a title or a file name, each cut where a name could not hold it. */
export function shortNameParts(parts: readonly string[]): string[] {
  const longest = parts.some((part) => UNSPACED_SCRIPT.test(part)) ? MAX_UNSPACED_NAME_CHARS : MAX_NAME_PART_CHARS;
  return parts.map((part) => [...part].slice(0, longest).join(''));
}

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/**
 * Whether `name` is 2 to 4 words: true, or why not. A part in a script written without
 * spaces ("週次レポート", "Q3 計画") may hold several words, so it fits when it is 2 to 16
 * characters long.
 */
export function nameWordsFit(name: string): true | string {
  const parts = words(name);
  const count = parts.length;
  if (parts.some((part) => UNSPACED_SCRIPT.test(part)) && count <= ARTIFACT_LIMITS.maxNameWords) {
    const longest = Math.max(...parts.map((part) => [...part].length));
    if (count === 1 && longest < 2) return `name must be 2 to 4 words; "${name.trim()}" is one character.`;
    if (longest > MAX_UNSPACED_NAME_CHARS) return `name must be short, 2 to 4 words; "${name.trim()}" is ${longest} characters without a space.`;
    return true;
  }
  if (count < ARTIFACT_LIMITS.minNameWords || count > ARTIFACT_LIMITS.maxNameWords) {
    return `name must be ${ARTIFACT_LIMITS.minNameWords} to ${ARTIFACT_LIMITS.maxNameWords} words; "${name.trim()}" is ${count} word${count === 1 ? '' : 's'}.`;
  }
  return true;
}

/** Whether a person may name a creation so: any words, on one line of up to 80 characters. */
export function isPersonNameFit(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_NAME_LENGTH && !CONTROL_CHARACTER.test(trimmed);
}
