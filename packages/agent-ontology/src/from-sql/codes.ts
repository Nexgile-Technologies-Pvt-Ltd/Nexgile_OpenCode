/**
 * What a comment says of the codes of its column: "10 Web, 20 Laden, 30 Telefon", "A = open; C = closed", "Status (0: aus, 1: an)". Older systems keep such codes, and their comment is often the only
 * place where somebody wrote down what they mean. Without these words an answer says 10, 20 and 30, and nobody can ask for the orders by phone. A program reads them, and only where the whole list is one.
 */
import { sameWord, textProblem } from '@nexgile/agent-spec/schema'
import { speaksToModel } from '../orders.ts'
import type { ColumnDescription } from './describe.ts'

export interface CodeWord { word: string; values: string[] }

const MOST_CODES = 40
const WORD_CHARS = 40
/** A longer comment is a text about the column, and a list in it is a part of a sentence. */
const MOST_CHARS = 1_000

const SIGN = '(?:->|=>|[:：=＝→]|\\s[-–—]\\s)'
const QUOTE = '["\'“”„«»‘’`]?'
const WITH_SIGN = new RegExp(`^${QUOTE}([\\p{L}\\d][\\p{L}\\p{M}\\d_-]{0,11})${QUOTE}\\s*${SIGN}\\s*${QUOTE}([^:：=＝→]+?)${QUOTE}$`, 'u')
/** "10 Web", "A offen", and in Japanese "1有効". */
const BESIDE = /^([\p{Lu}]{1,8}|\d{1,6})(?:\s+|(?=[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]))(\p{L}[^:：=＝→\d]*)$/u
const BETWEEN = /\s*[,;|\n、；，]\s*/u
/** "0 = no / 1 = yes", and not "and/or" */
const APART = /\s+\/\s+/u
/** "0=no 1=yes" */
const NEXT = /\s+(?=[\p{L}\d_]{1,12}\s*[=＝])/u

interface Pair { code: string; word: string; hasSign: boolean }
function pairsIn(list: string): Pair[] | null {
  const all = [BETWEEN, APART, NEXT].map((by) => list.split(by).filter((part) => part !== '')).find(({ length }) => length > 1) ?? [list]
  if (all.length > MOST_CODES) return null
  const pairs = all.flatMap((part): Pair[] => {
    const [signed, beside] = [WITH_SIGN.exec(part), BESIDE.exec(part)]
    return signed ? [{ code: signed[1]!, word: signed[2]!.trim(), hasSign: true }] : beside ? [{ code: beside[1]!, word: beside[2]!.trim(), hasSign: false }] : []
  })
  return pairs.length === all.length ? pairs : null
}

/** Whether this can be a code of the column. Without a sign between them it takes more: "CRM number" is a number, and "A offen" is a code and its word. */
function isCode({ code, hasSign }: Pair, { kind, maxLength, choices }: ColumnDescription, many: number): boolean {
  if (choices !== undefined) return choices.includes(code)
  if (kind === 'integer') return /^\d+$/.test(code) && Number.isSafeInteger(Number(code)) && String(Number(code)) === code
  if (maxLength !== undefined && code.length > maxLength) return false
  const [isShort, isWhole] = [/^(?:\p{Lu}{1,2}|\d{1,4})$/u.test(code), /^[\p{Lu}\d]+$/u.test(code) && code.length === maxLength]
  // "ID: number of the customer" explains the column and no value
  if (many === 1) return hasSign && (isWhole || /^[\p{Lu}\d]$/u.test(code))
  return hasSign || isWhole || (isShort && (many > 2 || /^\d+$/.test(code) || (maxLength ?? 99) <= 4))
}

const isWord = (word: string): boolean => /\p{L}/u.test(word) && [...word].length <= WORD_CHARS && textProblem(word, 'one') === null

/** Empty: the comment is no list of codes, or nobody can be sure that it is one. */
export function codesIn(column: ColumnDescription): CodeWord[] {
  if (column.kind !== 'text' && column.kind !== 'integer') return []
  const text = column.comment?.trim().replace(/[.。]$/u, '') ?? ''
  if (text === '' || text.length > MOST_CHARS || speaksToModel(text)) return []
  // "Vertriebsweg: 10 Web, 20 Laden" and "Vertriebsweg (10 Web, 20 Laden)"
  const [inside, behind] = [/\(([^()]+)\)$/u.exec(text)?.[1], /^[^:：=＝\d]{2,60}[:：]\s*(.+)$/su.exec(text)?.[1]]
  for (const list of [text, inside, behind]) {
    const pairs = list === undefined ? null : pairsIn(list.trim().replace(/[.。]$/u, ''))
    if (!pairs || pairs.length === 0 || new Set(pairs.map(({ code }) => code)).size < pairs.length) continue
    if (!pairs.every((pair) => isWord(pair.word) && isCode(pair, column, pairs.length))) continue
    const words = Map.groupBy(pairs, ({ word }) => sameWord(word))
    // "30 days, 60 days" counts days
    if (words.size < pairs.length && !pairs.every(({ hasSign }) => hasSign)) continue
    return [...words.values()].map((all) => ({ word: all[0]!.word, values: all.map(({ code }) => code) }))
  }
  return []
}
