/** What the map says of working days, read only for a number that counts them (docs/agents/questions.md, "How many working days"). */
import type { OrgTx } from '@nexgile/db'
import { wordsOfDays } from '@nexgile/agent-ontology/checks'
import type { EntryContent } from '@nexgile/agent-ontology/entry'
import { countsWorkingDays } from '@nexgile/agent-spec/meanings'
import { type SaidDays, workingDaysIn } from '@nexgile/agent-spec/working-days'
import type { OpenSources } from '../access.ts'
import { readTexts, wordsOfDays as writtenWords } from '../store.ts'

/**
 * `version`: what counted in this version of the map, and today where there is none. `isWritten`: the number waits, so a word that waits counts too. What somebody has approved goes first then, as for
 * everybody (`daysCounted`).
 */
export async function daysFor(tx: OrgTx, open: OpenSources, number: EntryContent | null, { version, isWritten }: { version?: number; isWritten: boolean }): Promise<SaidDays[]> {
  if (number === null || !countsWorkingDays(number)) return []
  const texts = version === 0 ? [] : await readTexts(tx, open, { kinds: ['word'], onlyDays: true, state: 'approved', ...(version !== undefined && { version }) })
  const waiting = isWritten ? (await writtenWords(tx, open)).filter(({ entry }) => entry.state === 'draft' && !texts.some(({ content }) => content.id === entry.content.id)).map(({ entry }) => entry) : []
  return workingDaysIn(wordsOfDays([...texts, ...waiting]))
}
