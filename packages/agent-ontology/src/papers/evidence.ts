/** What papers say about an entry, as its sources: the sentence in the words of the paper, and where it stands. The newest paper first (DRF-3). */
import type { Source } from '@nexgile/agent-spec/schema'
import type { Added, EntryContent, Find, OpenPoint } from '../entry/index.ts'
import { idFrom } from '../entry/index.ts'
import type { Against, FromPaper, PaperGroup } from './places.ts'
import type { PaperSentence } from './meanings.ts'
import { ABOUT, PAPERS_PROMPT_VERSION } from './question.ts'
import { nameKey, standsIn } from './stems.ts'

/** One paper, as the map names it. */
export interface PaperOrigin {
  ref: string
  /** Of the text that was read. */
  digest: string
  inCharge: PaperSentence | null
  /** Its exact name. */
  model: string
}

/** Sentences of one paper that one entry gets. A paper that says more about it is a paper to read. */
const OF_A_PAPER = 8
const MOST_SOURCES = 12
const LONGEST_MEANING = 2_000

/** The code of an open point, which a page can have a text of its own for. */
export const PAPERS_DISAGREE = 'papers_disagree'
export const PAPER_NAMES_OWNER = 'paper_names_owner'
const DISAGREE: OpenPoint = { kind: 'warning', code: PAPERS_DISAGREE, risk: 'high', text: 'Two papers say something else about this. The newer one stands first. Look at both sentences, and decide which one holds.' }
const NAMES_OWNER: OpenPoint = { kind: 'question', code: PAPER_NAMES_OWNER, field: 'owner', risk: 'low', text: 'The paper says who is in charge of its words. Look at that sentence, and choose this person as the one who is responsible.' }

export const sentenceSource = (origin: PaperOrigin, { text, place }: PaperSentence, readAt: string, prompt: string = PAPERS_PROMPT_VERSION): Source => ({
  kind: 'document', ref: origin.ref, place, quote: text, digest: origin.digest, read_at: readAt, found_by: { method: 'model', model: origin.model, prompt },
})

/** The sentences about one entry, as the newest paper that speaks of it says them: first what it is, then how it is counted, then where it stands. */
function bySentence(all: readonly FromPaper[], { of }: PaperGroup): { paper: number; sentences: PaperSentence[] }[] {
  const papers = Map.groupBy(of.toSorted((a, b) => all[a]!.paper - all[b]!.paper || ABOUT.indexOf(all[a]!.meaning.about) - ABOUT.indexOf(all[b]!.meaning.about) || a - b), (index) => all[index]!.paper)
  return [...papers].map(([paper, own]) => {
    const sentences: PaperSentence[] = []
    for (const one of own.flatMap((index) => all[index]!.meaning.sentences)) {
      // the same sentence with the next one behind it says both, and nobody reads it twice
      const at = sentences.findIndex(({ text }) => one.text.startsWith(text))
      if (at >= 0) { sentences[at] = one; continue }
      if (!sentences.some(({ text }) => text.startsWith(one.text))) sentences.push(one)
    }
    return { paper, sentences: sentences.slice(0, OF_A_PAPER) }
  })
}

const whole = (sentence: string) => (/[.!?:;…。！？]["'”“’»)\]]*$/u.test(sentence) ? sentence : `${sentence}.`)
function meaningOf(sentences: readonly PaperSentence[]): string {
  let meaning = ''
  for (const { text } of sentences) { const next = `${meaning} ${whole(text)}`.trim(); if ([...next].length > LONGEST_MEANING) break; meaning = next }
  return meaning
}

/** So far into a sentence its name can stand when the sentence says what it is: "A late order is …", "We call it turnover when …" says something else first. */
const NAME_WITHIN = 24
/** Whether a sentence says what this is: it begins with the name, or it stands beside it in a glossary and does without. "What they bought before still counts in the turnover" says something about it. */
const saysWhatItIs = (word: string, text: string): boolean => !standsIn(text, word) || standsIn(text.slice(0, word.length + NAME_WITHIN), word)
/** What it means, in the words of one paper: the newest one that says what it is, or else the newest one. */
const meaningIn = (word: string, own: readonly { sentences: readonly PaperSentence[] }[]): string =>
  meaningOf((own.find(({ sentences: [first] }) => first !== undefined && saysWhatItIs(word, first.text)) ?? own[0]!).sentences)

/** What an entry gets from papers that were read in one go. */
export function addedOf(all: readonly FromPaper[], papers: readonly PaperOrigin[], group: PaperGroup, against: readonly Against[], readAt: string): Omit<Added, 'sources'> & { sources: Source[] } {
  const own = bySentence(all, group)
  const [newest] = own
  const origin = papers[newest!.paper]!
  const charge = origin.inCharge && !newest!.sentences.some(({ text }) => text === origin.inCharge!.text) ? [origin.inCharge] : []
  const inGroup = new Set(group.of)
  const isAgainst = against.some(({ newer, older }) => inGroup.has(newer) && inGroup.has(older))
  const [first, ...rest] = own.map(({ paper, sentences }) => sentences.map((one) => sentenceSource(papers[paper]!, one, readAt)))
  // the older sentence is always among them, however much the newest paper says
  const others = rest.flat()
  const sources = [...first!.slice(0, Math.max(OF_A_PAPER / 2, MOST_SOURCES - others.length)), ...others, ...charge.map((one) => sentenceSource(origin, one, readAt))].slice(0, MOST_SOURCES)
  const names = new Set<string>()
  return {
    sources, description: meaningIn(group.word, own),
    also: group.of.flatMap((index) => all[index]!.meaning.also).filter((one) => !names.has(nameKey(one)) && names.add(nameKey(one))),
    open: [...(isAgainst ? [DISAGREE] : []), ...(charge.length > 0 ? [NAMES_OWNER] : [])],
  }
}

/** A word that the map does not have, in the words of the papers. */
export function wordFind(all: readonly FromPaper[], papers: readonly PaperOrigin[], group: PaperGroup, against: readonly Against[], readAt: string): Find {
  const { sources, description, also = [], open = [] } = addedOf(all, papers, group, against, readAt)
  const title = group.word
  const others = also.filter((one) => nameKey(one) !== nameKey(title))
  return { kind: 'word', content: { id: idFrom(title, 'word'), title, ...(description !== undefined && { description }), ...(others.length > 0 && { also: others }), source: sources } as Find['content'], open: [...open] }
}

/** Fewer signs are a name, and no part of a sentence that somebody would know again. One of Chinese, Japanese or Korean says as much as two or three letters. */
const LEAST_OF_A_SENTENCE = 20
const lengthOf = (words: string): number => words.trim().length + 1.5 * (words.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0)
/** Whether words of an entry hold a sentence of a paper: then they are words of the paper, and only who may open it reads them. */
export function holdsSentence(words: string, quotes: readonly string[]): boolean {
  return quotes.some((quote) => standsIn(words, quote) || standsIn(words, quote.replace(/[.!?:;…。！？]["'”“’»)\]]*$/u, '')) || (lengthOf(words) >= LEAST_OF_A_SENTENCE && standsIn(quote, words)))
}
/** The same for an entry as a whole. */
export const sentencesOf = ({ source }: EntryContent, isFrom: (ref: string) => boolean): string[] => (Array.isArray(source) ? source : source ? [source] : []).flatMap(({ kind, ref, quote }) => (kind === 'document' && quote !== undefined && isFrom(ref) ? [quote] : []))
