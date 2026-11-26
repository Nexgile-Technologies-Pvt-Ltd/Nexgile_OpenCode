/**
 * Which way a document's text runs: right to left when most of its letters are from a
 * right-to-left script (Arabic, Hebrew, Syriac, Thaana, N'Ko, Persian and Urdu in Arabic script),
 * left to right otherwise. The viewer, the HTML and PDF downloads and the Word file set it on the
 * document, so an Arabic memo reads from the right with its full stops at the end of its sentences
 * and its table's first column on the right. Code, links and HTML tags are not counted: an Arabic
 * document with English code samples is still right to left. Pure and browser-safe.
 */

export type TextDirection = 'ltr' | 'rtl'

/** Letters of the right-to-left scripts (Hebrew, Arabic, Syriac, Thaana, N'Ko and their presentation forms). */
const RTL_LETTER = /[֐-ࣿיִ-﷿ﹰ-﻿]/gu
/** Letters of every other script (Latin, Greek, Cyrillic, CJK…): any letter that is not right to left. */
const LETTER = /\p{L}/gu

function count(text: string, pattern: RegExp): number {
  pattern.lastIndex = 0
  let n = 0
  while (pattern.exec(text)) n++
  return n
}

/** `text` without fenced and inline code, link targets, HTML tags and entities: the prose a reader reads. */
function prose(text: string): string {
  return text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\]\([^)]*\)/g, ']')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
}

/**
 * The direction of `text` (Markdown or plain text): `rtl` when right-to-left letters are more than
 * half of its letters, at least 3 of them.
 */
export function textDirection(text: string): TextDirection {
  const body = prose(text)
  const rtl = count(body, RTL_LETTER)
  if (rtl < 3) return 'ltr'
  const all = count(body, LETTER)
  return rtl * 2 > all ? 'rtl' : 'ltr'
}
