/** NXT-2: how what several models said is put in the words of a chat: with its links, and for the agent's next answer. Pure. */
import type { SeveralResult } from '@nexgile/spec-model/several-answers'
import { OF_A_WORD } from '@nexgile/spec-model/word-edges'
import type { KeptSource } from './store.ts'

const KEYS = String.raw`S\d+(?:(?:\s*[,;&/]\s*|\s+(?:and|und|et)\s+)S\d+)*`
/** A key as the prompt asks for it, in round brackets, and as a word of a sentence ("S9 says that …"): models write all three. */
const CITED = new RegExp(String.raw`\[(${KEYS})\]|\((${KEYS})\)|(?<!${OF_A_WORD}|[_[\x60:/.-])(S\d+)(?!${OF_A_WORD}|[_\]\x60])`, 'gu')

/** Every key in `text` as `put` writes it. A word that the question or a source has too, such as S3 for a store of files, stays where no square brackets say that it is a key. */
function keysAs(text: string, sources: readonly KeptSource[], put: (source: KeptSource) => string, between: string, keepsRound: boolean): string {
  return text.replace(CITED, (all: string, square?: string, round?: string, word?: string) => {
    const of = (square ?? round ?? word)!.match(/S\d+/g)!.map((key) => sources.find((s) => s.key === key))
    if (square === undefined && !of.every((s) => s && !s.isWord)) return all
    const said = of.flatMap((s) => (s ? [put(s)] : []))
    return round !== undefined && keepsRound ? `(${said.join(between)})` : said.join(between)
  })
}

/** `[S2]` as the links of the chat are written; a source without an address stands by its name. */
export const linked = (text: string, sources: readonly KeptSource[]): string => keysAs(text, sources, (s) => s.marker ?? `(${s.name.replace(/[[\]()]/g, '')})`, ' ', false)

/** The same for a line that shows no links: a reader knows the names of the pages and not the keys. */
export const named = (text: string, sources: readonly KeptSource[]): string => keysAs(text, sources, (s) => `“${s.name}”`, ', ', true)

/** What stands beside the recommendation, for whoever goes on with it: "Keep the answer in the design" needs the risks too. */
export function severalInWords({ said, sources }: { said: SeveralResult; sources: readonly KeptSource[] }): string {
  const list = (title: string, lines: readonly string[]) => (lines.length > 0 ? [`${title}:`, ...lines.map((l) => `- ${l}`), ''] : [])
  return linked([
    'Several models answered this question, each alone, and judged each other. Above is what is left of it. Beside it:', '',
    ...list('All of them say', said.agree),
    ...list('They do not say the same', said.differ.map((d) => `${d.about}: ${d.says.map((s) => `${s.key}: ${s.what}`).join(' ')} ${d.why}`.trim())),
    ...list('What can go wrong', said.risks),
    ...list('None of them could say', said.nobody),
  ].join('\n'), sources).trim()
}
