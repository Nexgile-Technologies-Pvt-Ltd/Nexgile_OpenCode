/** NXT-2: how what several models said is put in the words of a chat: with its links, and for the agent's next answer. Pure. */
import type { SeveralResult } from '@nexgile/spec-model/several-answers'
import type { KeptSource } from './store.ts'

/** `[S2]` as the links of the chat are written; a source without an address stands by its name. */
export const linked = (text: string, sources: readonly KeptSource[]): string =>
  text.replace(/\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g, (_all, keys: string) =>
    keys.split(/\s*[,;]\s*/).flatMap((key) => {
      const source = sources.find((s) => s.key === key)
      return source ? [source.marker ?? `(${source.name.replace(/[[\]()]/g, '')})`] : []
    }).join(' '))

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
