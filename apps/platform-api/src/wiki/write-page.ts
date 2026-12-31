/**
 * One page of a repository's wiki, asked of the model and made safe (docs/cloud/repository-wiki.md): of its answer only what names
 * lines that it saw is taken, then a second question asks which of it the lines do not show, and that goes too. What looks like a key
 * or a password never stands on a page. An answer with little that holds is asked for once more, and the better one is taken.
 */
import type { WikiProblem } from '@nexgile/platform-client'
import { nameOfRange, printOf, type LineRange } from './lines.ts'
import type { FreshSection } from './merge.ts'
import type { ModelAnswer } from './model.ts'
import { objectIn } from './plan.ts'
import { checkQuestion, wrongIn, type Question } from './prompts.ts'
import { isShown, numbered, saysSecret, withoutSecrets, type Excerpt, type ReadFile } from './reading.ts'
import { founded, readSection, saidIn, sectionsIn, withoutSaid, writtenSection, type ReadSection } from './text.ts'

export const WRITE_LIMITS = {
  pageTokens: 12_000,
  checkTokens: 6_000,
  /** Statements in one question, and characters of the lines behind them. */
  statements: 60,
  checkChars: 60_000,
} as const

/** The page cannot be written, and the others can. */
export class PageError extends Error {
  override readonly name = 'PageError'
  constructor(readonly problem: WikiProblem) {
    super(`The page could not be written: ${problem}`)
  }
}

export type Ask = (question: Question, maxTokens: number) => Promise<ModelAnswer>

export interface Seen {
  files: readonly ReadFile[]
  excerpts: readonly Excerpt[]
}

interface Read {
  heading: string
  section: ReadSection
}

const NOTHING = /^\W*NOTHING\W*$/i

/** Null: the model says that there is nothing to write. */
export async function writtenBy(ask: Ask, question: (complaint?: string) => Question, seen: Seen, language: string): Promise<FreshSection[] | null> {
  const files = new Map(seen.files.map((file) => [file.path, file]))
  const excerpts = new Map(seen.excerpts.map((excerpt) => [excerpt.path, excerpt]))
  const shown = new Map<string, string[]>()
  const linesOf = ({ path, from, to }: LineRange): string => {
    if (!shown.has(path)) shown.set(path, withoutSecrets(files.get(path)!.lines))
    return numbered(shown.get(path)!, { from, to })
  }

  let best: Read[] = []
  let mostKept = 0
  let complaint: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await ask(question(complaint), WRITE_LIMITS.pageTokens)
    if (NOTHING.test(answer.text)) {
      if (attempt === 0) return null
      break
    }
    const { sections, said, named } = readAnswer(answer.text)
    const checked = await withoutWrong(sections)
    const kept = checked.reduce((sum, one) => sum + saidIn(one.section.blocks).length, 0)
    if (kept > mostKept) {
      best = checked
      mostKept = kept
    }
    // a page that lost much is asked for again, once
    if (kept > 0 && kept >= said * 0.6) break
    complaint = `Your last answer had ${said} sentences, list items, rows and arrows. ${said - named} of them named no lines, or lines that are not in front of you${named > kept ? `, and ${named - kept} said something that their lines do not show` : ''}. Those were thrown away. Name behind each one the exact path and the numbers in front of the lines, and say only what these lines show.`
  }
  if (mostKept === 0) throw new PageError('answer')
  return best.map(({ heading, section }) => ({ heading, body: writtenSection(section), lines: section.ranges.map((range) => ({ ...range, blob: files.get(range.path)!.sha, print: printOf(files.get(range.path)!.lines, range) })) }))

  function readAnswer(text: string): { sections: Read[]; said: number; named: number } {
    let said = 0
    let named = 0
    const sections = sectionsIn(unfenced(text)).sections.flatMap(({ heading, text: body }): Read[] => {
      const read = readSection(body, language)
      said += saidIn(read.blocks).length
      const held = founded(read, (range) => isShown(range, files.get(range.path), excerpts.get(range.path)))
      const each = saidIn(held.blocks)
      const section = withoutSaid(held, (place) => !saysSecret(each[place]!.words))
      named += each.length
      return section.blocks.length === 0 || saysSecret(heading) ? [] : [{ heading, section }]
    })
    return { sections, said, named }
  }

  /** Without what the model itself, asked with nothing but the lines, does not find in them. */
  async function withoutWrong(sections: readonly Read[]): Promise<Read[]> {
    const all = sections.flatMap(({ section }, i) => saidIn(section.blocks).map((said, place) => ({ i, place, words: said.words, ranges: said.lines.map((n) => section.ranges[n]!) }))).filter((said) => said.ranges.length > 0)
    const wrong = new Set<string>()
    for (const some of parts(all)) {
      let numbers: Set<number> | null = null
      // twice in another shape: what nobody checked is not shown
      for (let attempt = 0; attempt < 2 && numbers === null; attempt++) numbers = wrongIn(objectIn((await ask(checkQuestion(some, linesOf), WRITE_LIMITS.checkTokens)).text), some.length)
      if (numbers === null) throw new PageError('answer')
      for (const n of numbers) wrong.add(`${some[n]!.i}:${some[n]!.place}`)
    }
    return sections.map(({ heading, section }, i) => ({ heading, section: withoutSaid(section, (place) => !wrong.has(`${i}:${place}`)) })).filter(({ section }) => section.blocks.length > 0)
  }

  function parts<S extends { ranges: readonly LineRange[] }>(all: readonly S[]): S[][] {
    const out: S[][] = []
    let names = new Set<string>()
    let chars = 0
    for (const one of all) {
      const more = one.ranges.filter((range) => !names.has(nameOfRange(range)))
      const size = more.reduce((sum, range) => sum + linesOf(range).length, 0)
      const last = out.at(-1)
      if (!last || last.length >= WRITE_LIMITS.statements || (chars + size > WRITE_LIMITS.checkChars && last.length > 0)) {
        out.push([one])
        names = new Set(one.ranges.map(nameOfRange))
        chars = one.ranges.reduce((sum, range) => sum + linesOf(range).length, 0)
      } else {
        last.push(one)
        for (const range of more) names.add(nameOfRange(range))
        chars += size
      }
    }
    return out
  }
}

/** Without a fence around the whole answer, which some models put there. */
function unfenced(text: string): string {
  const whole = /^\s*(`{3,}|~{3,})(?:markdown|md)?[ \t]*\n([\s\S]*?)\n\1\s*$/.exec(text)
  // one that ends in the middle is the fence of a block of code in the page
  return whole && !whole[2]!.includes(`\n${whole[1]}`) ? whole[2]! : /^\s*(`{3,}|~{3,})(?:markdown|md)[ \t]*\n/.test(text) ? text.replace(/^\s*(`{3,}|~{3,})(?:markdown|md)[ \t]*\n/, '').replace(/\n(`{3,}|~{3,})\s*$/, '') : text
}
