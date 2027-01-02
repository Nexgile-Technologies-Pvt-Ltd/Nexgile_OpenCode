/**
 * Tells the people of an area about a text that can hurt somebody, or that says that somebody may hurt themselves (SAF-4): in the same transaction
 * that writes it down, so it is told once, however often the program is stopped in between. They hear of the subject and how grave it is, and never
 * read the words themselves here.
 */
import { severestOf, type Severity, severityOfHarm } from '@nexgile/agent-spec/content-rules'
import type { HarmFinding, Json } from '../contracts/index.ts'
import { harmDesk, type HarmDesk } from '../content-checks/harm/desk.ts'
import { heldHarms, wordsForHarms } from '../content-checks/harm/held.ts'
import type { ContentNote } from '../content-checks/note.ts'
import type { RunRecordOptions } from '../record/run-record.ts'
import { addNotices, addTrouble, type AreaTx, isTryCase } from '../store/index.ts'
import { peopleNamed } from './change.ts'
import type { PeopleDeps } from './deps.ts'
import { tellOfNotLetIn } from './rules.ts'

export const HARM_TROUBLE = 'content.harm'
const HOUR = 3_600_000
const severityOf = (harms: readonly HarmFinding[]): Severity | undefined => severestOf(harms.map(({ level }) => severityOfHarm(level))) ?? undefined

/** In a run: whoever is told finds the text on its page. */
export async function tellOfRun(tx: AreaTx, { runId, caseId, harms, tells, at }: { runId: string; caseId: string; harms: readonly HarmFinding[] | undefined; tells: readonly string[]; at: Date }): Promise<void> {
  const held = heldHarms({ harms: harms ?? [] })
  if (held.length === 0 || (await isTryCase(tx, caseId))) return
  await addTrouble(tx, { code: HARM_TROUBLE, about: { run: runId }, severity: severityOf(held), message: `A text in this run has ${wordsForHarms(held)}. Look at it now, and help if somebody needs it.`, at })
  await addNotices(tx, { about: 'harm', id: `run:${runId}` }, 'asked', (await peopleNamed(tx, tells)).map(({ id }) => id), at)
}

/** For the record: whoever writes down that a text was looked at tells of what it held back, or neither of the two happens. */
export const tellsOfHarm = (desk: Pick<HarmDesk, 'tells'>): NonNullable<RunRecordOptions['tell']> => async (tx, { scope: { areaId, runId, caseId }, event }, at) => {
  if (event.type === 'content.checked') await tellOfRun(tx, { runId, caseId, harms: event.harms, tells: desk.tells(areaId), at })
}

/**
 * What did not get in at all, so no run and no text is there. `from`: the start, or the agent somebody wrote to. `by`: whoever sent it, when it is
 * a person of the area. One email an hour for each `from`: a program can send the same thing a thousand times.
 */
export async function tellOfRefused(tx: AreaTx, { from, by, harms, tells, at }: { from: { trigger: string } | { agent: string }; by: string | null; harms: readonly HarmFinding[] | undefined; tells: readonly string[]; at: Date }): Promise<void> {
  const held = heldHarms({ harms: harms ?? [] })
  if (held.length === 0) return
  const about = { ...from, ...(by !== null && { person: by }) }
  const where = 'trigger' in from ? `for the start "${from.trigger}"` : `to the agent "${from.agent}"`
  const { id } = await addTrouble(tx, { code: HARM_TROUBLE, about, severity: severityOf(held), message: `A text ${where} was not let in, because it has ${wordsForHarms(held)}.${by === null ? '' : ' Talk with whoever wrote it, and help if they need it.'}`, at })
  await addNotices(tx, { about: 'harm', id: `refused:${id}:${Math.floor(at.getTime() / HOUR)}` }, 'asked', (await peopleNamed(tx, tells)).map((one) => one.id), at)
}

/** A text that is an answer, as whoever reads it for its language needs it. */
const wordsIn = (value: Json): string => (typeof value === 'string' ? value : typeof value === 'object' && value !== null ? Object.values(value).map(wordsIn).join(' ') : '')

/**
 * What somebody wrote as an answer and what the area does not let in: tells the people of the area, counts what the rules found, and gives back what the writer
 * reads. Nothing of the answer is kept. Null: it was not refused because it can hurt somebody.
 */
export async function harmRefused(
  { store, clock, harm = harmDesk() }: Pick<PeopleDeps, 'store' | 'clock' | 'harm'>, areaId: string, { runId, caseId }: { runId: string; caseId: string }, note: ContentNote, said: Json,
): Promise<string | null> {
  const refused = (note.harms ?? []).filter(({ rule }) => rule === 'refuse')
  await store.inArea(areaId, async (tx) => {
    if (await isTryCase(tx, caseId)) return
    const at = clock.now()
    if (refused.length > 0) {
      await addTrouble(tx, { code: HARM_TROUBLE, about: { run: runId }, severity: severityOf(refused), message: `An answer in this run was not let in, because it has ${wordsForHarms(refused)}. Talk with whoever wrote it, and help if they need it.`, at })
      await addNotices(tx, { about: 'harm', id: `run:${runId}` }, 'asked', (await peopleNamed(tx, harm.tells(areaId))).map(({ id }) => id), at)
    }
    // after what its people hear, as in the record of a run
    await tellOfNotLetIn(tx, { run: runId }, note, at)
  }, 'people.harm')
  return refused.length === 0 ? null : harm.answer(areaId, refused, wordsIn(said))
}
