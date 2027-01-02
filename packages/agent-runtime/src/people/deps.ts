/**
 * What approvals and questions need from the other parts of the Runtime. A decision, its event in the record and its emails are written in
 * one transaction of the area: they are there together or not at all.
 */
import type { BelowEmails } from '../below-emails/index.ts'
import type { ClassDesk } from '../classes/index.ts'
import type { HarmDesk } from '../content-checks/harm/desk.ts'
import type { Actor, AskedPeople, ContentChecks, DurableEngine, RunEvent, RunScope } from '../contracts/index.ts'
import type { MailDesigns } from '../mail-designs/index.ts'
import type { RuntimeKeys, StoredRunRecord } from '../record/index.ts'
import type { AreaTx, FileFound, OfRun, Store } from '../store/index.ts'
import { type AnswerClock, type AnswerTimes, USUAL_TIMES, type WorkTimes } from '../work-time/index.ts'

/** `StoredRunRecord` inside the transaction of the caller (RTM-8). When it rejects, nothing of the transaction holds. */
export interface RecordInTx {
  appendIn(tx: AreaTx, input: { scope: RunScope; eventKey: string; actor: Actor; event: RunEvent }): Promise<unknown>
  /** What came later for a case, for what somebody had before them. */
  readIn: StoredRunRecord['readIn']
}

/** For what nobody waits for: a signal or an email that is tried again. Never holds an amount, a name or an address. */
export interface PeopleLog {
  warn(event: string, details: Record<string, string | number | null>): void
}

/** Throws `ScannerAway` while nobody can look for viruses. */
export type FileLook = (file: { id: string; name: string; bytes: Uint8Array; person: string }) => Promise<FileFound>

export interface PeopleDeps {
  store: Store
  record: RecordInTx
  engine: Pick<DurableEngine, 'signal'>
  clock: { now(): Date }
  /** What a person answers is looked at before it is kept. */
  content: Pick<ContentChecks, 'check'> & Partial<Pick<ContentChecks, 'reveal'>>
  /** Whom to tell of an answer that can hurt somebody, and what whoever wrote it reads (SAF-4). */
  harm?: HarmDesk
  log: PeopleLog
  /** Who looks into the files of an area before they are taken as an answer (FIL-1). Null: nobody does, and what the browser says about a file counts, as it did before. */
  looksIntoFiles?(areaId: string): FileLook | null
  /** Who may see a case with a class such as PROTECTED, and whether its words may stand in an email (GRD-3). Without it, no case has a class. */
  classes?: Pick<ClassDesk, 'classesIn' | 'raiseByFile' | 'whoSees' | 'whyNoSystem' | 'whyNotIn'>
  /** How long whoever has decided can take it back, and nothing happens. Without it, or with 0, a decision counts at once. */
  takeBackMs?(areaId: string): number
  /** Does this at that time, in this program. Without it, and when the program ends before, the clockwork does it in its next round. */
  soon?(at: Date, work: () => Promise<unknown>): void
  /** When people of an area work, for what counts only that time. Without it, a usual week. */
  workTimes?: WorkTimes
  /** Without it, nobody outside the company is asked, and an email never has the words of a package. */
  outside?: OutsideParts
}

/** What people outside the company need of the program (FLW-9). */
export interface OutsideParts {
  /** Whether the area has this part. */
  isOn(areaId: string): boolean
  /** Whether there is a mail server at all. */
  sends: boolean
  /** Encrypts the secret in a link. */
  keys: RuntimeKeys
  /** How the emails of the organisation look, and the page behind their button (STP-3). Without it, as they always did. */
  designs?: Pick<MailDesigns, 'in'>
  /** What the company has below each email (docs/agents/below-emails.md). Without it, nothing. */
  belowEmails?: Pick<BelowEmails, 'of'>
  /** Whether whoever has this address has said that no agent writes to them. Without it, nobody has. */
  refusesLetters?(tx: AreaTx, address: string): Promise<boolean>
  /** Only for the tests of packages: no email goes out, so every address may stand there. */
  isInTests?: boolean
}

/** How the time of a row of this area runs, by its clock. */
export const timesIn = ({ workTimes = USUAL_TIMES }: Pick<PeopleDeps, 'workTimes'>, areaId: string) => (clock: AnswerClock | null | undefined): AnswerTimes => workTimes.times(areaId, clock)

/**
 * When the stand-in is asked and when it is over, and which part of the time counts for the reminders. What the Runtime asks by itself has lengths of every hour:
 * they are as many working days here, once the area has said when its people work.
 */
export function askedUntil({ workTimes = USUAL_TIMES }: Pick<PeopleDeps, 'workTimes'>, areaId: string, now: Date, { deadline, end, clock, ours }: AskedPeople): { deadline: Date; end: Date; clock: AnswerClock | null } {
  const counts = clock ?? (ours ? workTimes.ours(areaId) : null)
  const given = { deadline: new Date(deadline), end: new Date(end), clock: counts }
  if (!ours || counts === null) return given
  // the two owners of sources that say different things are asked at the same moment, on a Saturday too
  const later = (at: Date): Date => (at <= now ? at : workTimes.times(areaId, counts).later(now, at.getTime() - now.getTime()))
  return { deadline: later(given.deadline), end: later(given.end), clock: counts }
}

export const scopeOf = (tx: AreaTx, row: OfRun & { runId: string }): RunScope => ({ areaId: tx.area, runId: row.runId, caseId: row.caseId, releaseDigest: row.releaseDigest })

/** The role of those who are told when nobody can decide. */
export const OPERATOR_ROLE = 'operator'
