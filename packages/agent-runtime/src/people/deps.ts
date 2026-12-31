/**
 * What approvals and questions need from the other parts of the Runtime. A decision, its event in the record and its emails are written in
 * one transaction of the area: they are there together or not at all.
 */
import type { ClassDesk } from '../classes/index.ts'
import type { HarmDesk } from '../content-checks/harm/desk.ts'
import type { Actor, ContentChecks, DurableEngine, RunEvent, RunScope } from '../contracts/index.ts'
import type { MailDesigns } from '../mail-designs/index.ts'
import type { RuntimeKeys } from '../record/index.ts'
import type { AreaTx, FileFound, OfRun, Store } from '../store/index.ts'

/** `StoredRunRecord` inside the transaction of the caller (RTM-8). When it rejects, nothing of the transaction holds. */
export interface RecordInTx {
  appendIn(tx: AreaTx, input: { scope: RunScope; eventKey: string; actor: Actor; event: RunEvent }): Promise<unknown>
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
  /** Only for the tests of packages: no email goes out, so every address may stand there. */
  isInTests?: boolean
}

export const scopeOf = (tx: AreaTx, row: OfRun & { runId: string }): RunScope => ({ areaId: tx.area, runId: row.runId, caseId: row.caseId, releaseDigest: row.releaseDigest })

/** The role of those who are told when nobody can decide. */
export const OPERATOR_ROLE = 'operator'
