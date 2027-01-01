/**
 * The texts of GitHub Issues and GitLab Issues: Markdown on both sides, so a text of ours goes there as it is. What comes
 * from there loses what says nothing here: the hints of an issue template (HTML comments, which nobody sees there either),
 * and pictures, which are their names. In code everything stays.
 */
import { TRACKER_LIMITS } from '@nexgile/platform-client'
import { markdownHere } from './azure/texts.ts'
import { cut } from './jira/fields.ts'

/*
 * Anybody writes an issue of a public repository, and the platform reads it between everybody's requests: no pattern here looks at the rest of the text
 * again from each place where it could begin.
 */

/** A block of code: the text between two of them is every third part of a split. */
const CODE = /(^ {0,3}(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?(?:^ {0,3}\2[`~]*[ \t]*$|(?![\s\S])))/m
const PICTURE = /<img\b[^<>]{0,2000}>/gi
/** GitLab writes the size of a picture behind it. */
const SIZE = /(!\[[^\]\n]{0,1000}\]\([^()\n]{1,2000}\))\{[^{}\n]{1,200}\}/g

/** A comment that does not end takes the rest with it, as in a browser. */
function withoutComments(text: string): string {
  let out = ''
  for (let at = 0; ; ) {
    const start = text.indexOf('<!--', at)
    if (start === -1) return out + text.slice(at)
    out += text.slice(at, start)
    const end = text.indexOf('-->', start + 4)
    if (end === -1) return out
    at = end + 3
  }
}

/** `change` of what is not in a block of code. */
export function outsideCode(markdown: string, change: (words: string) => string): string {
  const parts = markdown.split(CODE)
  let out = ''
  for (let i = 0; i < parts.length; i += 3) out += change(parts[i]!) + (parts[i + 1] ?? '')
  return out
}

export function issueTextHere(value: unknown, max: number = TRACKER_LIMITS.bodyChars): string {
  if (typeof value !== 'string') return ''
  const text = outsideCode(value.replaceAll('\0', '').toWellFormed().replaceAll('\r\n', '\n'), (words) => trimmedInside(withoutComments(words).replace(PICTURE, (tag) => /\balt="([^"]{0,1000})"/i.exec(tag)?.[1] ?? '').replace(SIZE, '$1')))
  return cut(text.trim(), max)
}
/** As `markdownHere`, with the empty lines round it, which stand between it and a block of code. */
const trimmedInside = (words: string): string => (words.trim() === '' ? words : `${words.slice(0, words.length - words.trimStart().length)}${markdownHere(words)}${words.slice(words.trimEnd().length)}`)

/** Ours, as it is sent. */
export const issueTextThere = (markdown: string): string => markdown.replace(/[^\P{Cc}\t\n\r]+/gu, '').toWellFormed()
