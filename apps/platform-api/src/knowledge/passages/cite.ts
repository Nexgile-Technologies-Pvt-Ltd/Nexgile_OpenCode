/**
 * TRC-6: the passage that a citation of the agent leads to. The marker of a citation holds the first words of the sentence
 * it rests on; the whole sentence is looked for in the file as it was read, and kept with the headings above it. Words that
 * the file does not have are never shown as if it had them: the citation leads to the section then.
 */
import type { OrgTx } from '@nexgile/db'
import { findQuote, SOURCE_QUOTE_MAX_CHARS, wholeSentences } from '@nexgile/spec-model'
import { ownTexts, partUnder, placeOf, versionText, type Found, type VersionText } from './read.ts'
import { keepPassages } from './store.ts'
import { passagesOn } from './switch.ts'

/** The whole sentences from the start to the end of what was found, in the file's words; what was found alone when they are too long. */
async function sentencesAt(text: VersionText, { start, end }: Found): Promise<string | null> {
  const own = await ownTexts(text, start.part, end.part + 1)
  const slice = (from: number, to: number) => own.map((o, i) => o.text.slice(i === 0 ? from : o.repeated, i === own.length - 1 ? to : undefined)).join('\n')
  const [first, last] = [own[0]!, own.at(-1)!]
  const from = wholeSentences(first.text, start.at, own.length === 1 ? end.at : first.text.length).from
  const { to } = wholeSentences(last.text, own.length === 1 ? start.at : last.repeated, end.at)
  for (const words of [slice(from, to), slice(start.at, end.at)]) {
    if (Array.from(words).length > SOURCE_QUOTE_MAX_CHARS) continue
    const found = findQuote([{ headingPath: [], text: words }], words)
    if (typeof found !== 'string') return found.exact
  }
  return null
}

/** The version and the passage of a citation; empty when it leads to the file only, and while the kill switch is off. */
export async function citedPassage(tx: OrgTx, fileId: string, cited: { section: string | null; words: string | null }): Promise<{ version: number; passage: string } | Record<string, never>> {
  if (!passagesOn(tx.orgId) || (cited.section === null && cited.words === null)) return {}
  const text = await versionText(tx, fileId, undefined)
  if (!text) return {}
  const found = cited.words === null ? null : await placeOf(text, cited.words, cited.section ?? '')
  const quote = found && (await sentencesAt(text, found))
  const part = found && quote ? found.start.part : cited.section === null ? -1 : partUnder(text.parts, [cited.section])
  if (part === -1) return {}
  const path = text.parts[part]!.headingPath
  // a section: down to the heading that was named, not to one below it
  const at = path.findIndex((_, i) => partUnder([{ ...text.parts[part]!, headingPath: path.slice(0, i + 1) }], [cited.section ?? '']) !== -1)
  const headingPath = quote || at === -1 ? path : path.slice(0, at + 1)
  const [passage] = await keepPassages(tx, [{ fileId, version: text.version, headingPath, quote: quote || null }])
  return { version: text.version, passage: passage! }
}
