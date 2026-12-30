/**
 * An answer cut into its sentences, each with its place in the text. Every item of a list and every row of a table is one, too. The signs of the
 * sources belong to the sentence before them. Nothing is changed: the parts stand in the text exactly so.
 */

import { startsWithMonth } from './facts.ts'

export interface Stretch {
  start: number
  end: number
}
export interface Sentence extends Stretch {
  /** The sign of the item that it begins: `2.` or `-`. */
  sign?: string
  /** Of the row of a table: its cells with the names of their columns. */
  row?: string
}

/** Behind these a sentence goes on: `Dr. Lind`, `z. B.`, `on the 3. of May`, `e.g.`. */
const GOES_ON =
  /(?:^|[\s("“„])(?:\p{L}|\p{L}\.\s?\p{L}|dr|prof|dipl|ing|mrs?|ms|mme|mlle|sr|sra|sig|nr|no|núm|art|abs|st|str|bzw|usw|usf|etc|vgl|ca|ggf|inkl|exkl|zzgl|evtl|max|min|tel|vs|approx|incl|excl|dept|fig|p|pp|std|sek|stk|tsd|mio|mrd|jan|feb|mar|mär|apr|jun|jul|aug|sep|sept|okt|oct|nov|dez|dec)$/iu
/** "am 3. Mai", "die 7. Klasse", but not "in hall 4. Ben orders it." */
const COUNTS = /(?:^|\s)(?:am|vom|zum|der|die|das|dem|den|des|im|beim|jede[rnms]?|ihre?[rnms]?|unsere?[rnms]?)\s\p{N}{1,3}$/iu
const DAY = /(?:^|[\s–-])\p{N}{1,2}$/u
/** `Müller GmbH & Co.`, `Acme Inc.`: a small letter or a number behind it goes on with the sentence, anything else begins a new one. */
const MAY_END = /(?:^|[\s(])(?:std|sek|stk|co|inc|ltd|corp|no|etc|usw|usf|bros|jr|sr|u\.\s?a|a\.\s?m|p\.\s?m)$/iu

const END = /(?<![.!?…])[.!?…]+["'”“’»«)\]*_~`]*(?=\s|$)|[。！？]+[」』”）]*|:(?=[ \t]*$)/gmu
/** The signs behind a sentence, as a model writes them. */
const SIGNS = /^[ \t]*(?:\[sources?[ \t]+[^\]\n]{1,300}\][ \t]*)+[.;]?/iu
const ITEM = /^[ \t]*(?:[-*+•–]|\d{1,3}[.)])[ \t]+/u
/** "4. Mai: …" is no fourth item, but "1. May I …" can be a first one. */
const isDayFirst = (line: string, lines: ReadonlyArray<{ said: string }>): boolean => {
  const [, day, behind] = /^[ \t]*(\d{1,2})\.[ \t]+(.*)$/su.exec(line) ?? []
  if (day === undefined || !startsWithMonth(behind!)) return false
  const before = new RegExp(`^[ \\t]*${Number(day) - 1}[.)][ \\t]`, 'u')
  return /^\S+\s\d{4}(?!\d)/u.test(behind!) || (Number(day) > 1 && !lines.some(({ said }) => before.test(said)))
}
const HEAD = /^[ \t]{0,3}#{1,6}[ \t]+/u
const QUOTED = /^[ \t]*(?:>[ \t]?)+/u
const LINE = /^[ \t]*(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u
const UNDER_HEAD = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/u
/** A line that is so long, and ends without a sign, goes on in the next one: whoever wrote it had no room. */
const FULL_LINE = 60

const isEmpty = (text: string, { start, end }: Stretch): boolean => !/[\p{L}\p{N}]/u.test(text.slice(start, end).replace(/\[sources?[ \t]+[^\]\n]{1,300}\]/giu, ''))

/** `| a | b \| c |` */
const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((cell) => cell.trim().replaceAll('\\|', '|'))

function trimmed(text: string, { start, end }: Stretch): Stretch {
  while (start < end && /\s/u.test(text[start]!)) start++
  while (end > start && /\s/u.test(text[end - 1]!)) end--
  return { start, end }
}

/** The lines of a paragraph that belong together, a table by its rows. */
function* partsOf(text: string): Generator<Sentence> {
  const lines: Array<Stretch & { said: string }> = []
  let at = 0
  for (const said of text.split('\n')) {
    lines.push({ start: at, end: at + said.length, said })
    at += said.length + 1
  }
  let open: Sentence | null = null
  let isCode = false
  let columns: string[] = []
  for (const [index, { start, end, said }] of lines.entries()) {
    if (/^[ \t]*(?:`{3,}|~{3,})/u.test(said)) {
      if (open) yield open
      open = null
      isCode = !isCode
      continue
    }
    const next = lines[index + 1]?.said ?? ''
    const isRow = !isCode && said.includes('|') && (UNDER_HEAD.test(next) || UNDER_HEAD.test(said) || (open === null && index > 0 && lines[index - 1]!.said.includes('|')))
    if (said.trim() === '' || LINE.test(said) || isRow) {
      if (open) yield open
      open = null
      // the head of a table names its columns and says nothing
      if (!isRow || UNDER_HEAD.test(said)) continue
      if (UNDER_HEAD.test(next) && next.includes('-')) columns = cellsOf(said)
      else yield { start, end, row: cellsOf(said).map((cell, column) => (columns[column] ? `${columns[column]}: ${cell}` : cell)).join('; ') }
      continue
    }
    const mark: string = (HEAD.exec(said) ?? QUOTED.exec(said) ?? [''])[0]
    const sign: string = isDayFirst(said.slice(mark.length), lines) ? '' : (ITEM.exec(said.slice(mark.length))?.[0] ?? '')
    const from: number = start + mark.length + sign.length
    if (isCode || open === null || mark !== '' || sign !== '') {
      if (open) yield open
      open = { start: isCode ? start : from, end, ...(sign !== '' && !isCode && { sign: sign.trim() }) }
      if (isCode || HEAD.test(said)) {
        yield open
        open = null
      }
      continue
    }
    const before: string = text.slice(open.start, open.end).trimEnd()
    const last = before.slice(before.lastIndexOf('\n') + 1)
    if (!/[.!?…:;。！？]["'”“’»«)\]]*$/u.test(before) && (/^\s*\p{Ll}/u.test(said) || last.length >= FULL_LINE)) open.end = end
    else {
      yield open
      open = { start: from, end }
    }
  }
  if (open) yield open
}

export function sentencesOf(text: string): Sentence[] {
  const found: Sentence[] = []
  const add = (one: Sentence): void => {
    const part = trimmed(text, one)
    if (part.start < part.end && !isEmpty(text, part)) found.push({ ...part, ...(one.sign !== undefined && { sign: one.sign }) })
  }
  for (const part of partsOf(text)) {
    if (part.row !== undefined) {
      if (!isEmpty(text, part)) found.push({ ...trimmed(text, part), row: part.row })
      continue
    }
    const said = text.slice(part.start, part.end)
    let from = 0
    for (const { 0: sign, index } of said.matchAll(END)) {
      if (index < from) continue
      const before = said.slice(Math.max(from, index - 14), index)
      const behind = said.slice(index + sign.length)
      if (sign === '.' && /\p{N}$/u.test(before) && (/^[ \t]*\p{Ll}/u.test(behind) || COUNTS.test(before) || (DAY.test(before) && startsWithMonth(behind)))) continue
      if (sign === '.' && GOES_ON.test(before) && !(MAY_END.test(before) && /^\s+\p{Lu}/u.test(behind))) continue
      if (/^\.+$/u.test(sign) && /^\s+[\p{Ll}]/u.test(behind) && MAY_END.test(before)) continue
      // "He said "We pay." and left."
      if (/["'”“’»«]$/u.test(sign) && /^[ \t]+\p{Ll}/u.test(behind)) continue
      const end = index + sign.length + (SIGNS.exec(behind)?.[0].length ?? 0)
      add({ start: part.start + from, end: part.start + end, ...(from === 0 && part.sign !== undefined && { sign: part.sign }) })
      from = end
    }
    add({ start: part.start + from, end: part.end, ...(from === 0 && part.sign !== undefined && { sign: part.sign }) })
  }
  return found
}
