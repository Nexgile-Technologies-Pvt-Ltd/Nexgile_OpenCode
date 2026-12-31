/**
 * Template placeholders left in a spec document (SPC-08 step 6). Inserting an EARS criterion or starting from a
 * template leaves `<trigger>`, `<system>` and the like in the text until someone fills them in; neither EARS linter
 * reports them (`lintEarsRequirements` and `lintEars` read `IF <unwanted condition> THEN THE <system> SHALL
 * <response>` as a correct criterion), so the checks add an info finding `SPEC_PLACEHOLDER` for each one.
 *
 * Only the exact placeholders of `EARS_PATTERNS` and the starter templates count, outside code spans and fenced code
 * blocks: `<div>` or `<T>` in prose, and anything inside backticks, are text. Pure; the browser's checks worker and
 * the server's checks route both run it.
 * LNG-3: those of the German and French patterns and templates count too (`ears-languages.ts`).
 */
import { EARS_LANGUAGES, SPEC_LANGUAGES } from './ears-languages.ts'

/** The placeholders of `EARS_PATTERNS` (`ears.ts`) and of the requirements template (`buildRequirementsTemplate`). */
export const TEMPLATE_PLACEHOLDERS = [
  '<trigger>',
  '<state>',
  '<unwanted condition>',
  '<feature is included>',
  '<system>',
  '<response>',
  '<role>',
  '<capability>',
  '<benefit>',
  '<requirement title>',
] as const

/** The placeholders of a language's patterns, user story and requirement title. */
function placeholdersOf(language: (typeof SPEC_LANGUAGES)[number]): string[] {
  const words = EARS_LANGUAGES[language]
  return [...Object.values(words.parts), ...(words.userStory.match(/<[^<>]+>/g) ?? []), words.requirementTitle]
}

/** Every template placeholder, of every language. */
export const ALL_TEMPLATE_PLACEHOLDERS: readonly string[] = [...new Set<string>([...TEMPLATE_PLACEHOLDERS, ...SPEC_LANGUAGES.flatMap(placeholdersOf)])]

export const SPEC_PLACEHOLDER = 'SPEC_PLACEHOLDER'

export interface PlaceholderFinding {
  code: typeof SPEC_PLACEHOLDER
  severity: 'info'
  /** 1-based line. */
  line: number
  /** 1-based column of the `<`, in UTF-16 code units. */
  column: number
  placeholder: string
  message: string
}

const PLACEHOLDER = new RegExp(ALL_TEMPLATE_PLACEHOLDERS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g')
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Replaces each code span of a line with spaces of its length, so columns stay where they were. */
export function withoutCodeSpans(line: string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i]
      i++
      continue
    }
    let run = 0
    while (line[i + run] === '`') run++
    const ticks = '`'.repeat(run)
    let close = line.indexOf(ticks, i + run)
    // a longer run of backticks does not close a shorter one
    while (close !== -1 && line[close + run] === '`') {
      let end = close
      while (line[end] === '`') end++
      close = line.indexOf(ticks, end)
    }
    if (close === -1) {
      out += line.slice(i, i + run)
      i += run
      continue
    }
    out += ' '.repeat(close + run - i)
    i = close + run
  }
  return out
}

/** Formatting that somebody writes as HTML in a sentence, such as `<b>` or `<a href="…">`; none is a word of a template. */
const FORMATTING = /^(?:a|abbr|b|br|code|del|em|i|img|ins|kbd|mark|p|s|small|span|strong|sub|sup|u)(?:\s+[a-z-]+\s*=.*|\s*\/)?$/i

const IN_BRACKETS = /(?<!\\)<(\p{L}[^<>\n]*)>/gu
/** A text between quotation marks: "…", “…”, „…“, «…», »…«. */
const QUOTED = /"([^"\n]*)"|[“„]([^“”„\n]*)[”“]|«([^«»\n]*)»|»([^«»\n]*)«/gu

/**
 * The parts that a text between quotation marks names: `"Certificate ends soon: <base station>, on <date>"` says what a
 * message looks like, and the program fills them in. A quoted text that is nothing but one part (`"<message>"`) is still
 * to be written, and so is a part of our own templates (`<response>`).
 */
function partsOfQuotedTexts(text: string): Set<string> {
  const parts = new Set<string>()
  for (const [, ...inside] of text.matchAll(QUOTED)) {
    const quoted = inside.find((q) => q !== undefined) ?? ''
    if (!/\p{L}/u.test(quoted.replace(IN_BRACKETS, ''))) continue
    for (const [whole, part] of quoted.matchAll(IN_BRACKETS)) if (!ALL_TEMPLATE_PLACEHOLDERS.includes(whole)) parts.add(part!)
  }
  return parts
}

/**
 * Whether a sentence still has a part in angle brackets to fill in: `<trigger>`, or one of a team's own template. Not
 * one: a comparison ("< 5 kg and > 3 m/s"), an address (`<https://…>`), formatting (`<b>`), code between backticks, and
 * a part of a message that the sentence quotes, also where the sentence then says what the part is.
 */
export function hasPlaceholder(text: string): boolean {
  const plain = withoutCodeSpans(text)
  const ofMessages = partsOfQuotedTexts(plain)
  for (const [, inside] of plain.matchAll(IN_BRACKETS)) {
    if (!FORMATTING.test(inside!) && !/^(?=\S+$)\S+(?::\/\/|@)\S/.test(inside!) && !ofMessages.has(inside!)) return true
  }
  return false
}

/** Every template placeholder of `markdown`, in order, outside code spans and fenced code blocks. */
export const findTemplatePlaceholders = (markdown: string): PlaceholderFinding[] => findPlaceholders(markdown, PLACEHOLDER)

/** Whether one line still has a part of our own templates to fill in (`<trigger>`), outside code. */
export const hasTemplatePlaceholder = (line: string): boolean => line.includes('<') && withoutCodeSpans(line).search(PLACEHOLDER) >= 0

/** Every match of `pattern` (global) in `markdown`, in order, outside code spans and fenced code blocks. */
export function findPlaceholders(markdown: string, pattern: RegExp, counts: (placeholder: string) => boolean = () => true): PlaceholderFinding[] {
  const out: PlaceholderFinding[] = []
  const lines = markdown.replace(/^﻿/, '').split(/\r?\n/)
  let fence: string | null = null
  lines.forEach((line, index) => {
    const opener = FENCE.exec(line)
    if (fence !== null) {
      if (opener && opener[1]![0] === fence[0] && opener[1]!.length >= fence.length && line.trim() === opener[1]) fence = null
      return
    }
    if (opener) {
      fence = opener[1]!
      return
    }
    const text = withoutCodeSpans(line)
    for (const match of text.matchAll(pattern)) {
      const placeholder = match[0]
      if (!counts(placeholder)) continue
      out.push({
        code: SPEC_PLACEHOLDER,
        severity: 'info',
        line: index + 1,
        column: (match.index ?? 0) + 1,
        placeholder,
        message: `Replace the placeholder ${placeholder} with the real text.`,
      })
    }
  })
  return out
}
