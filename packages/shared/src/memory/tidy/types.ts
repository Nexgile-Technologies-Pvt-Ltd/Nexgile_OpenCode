/** The look through the notes of a memory (WIS-7, docs/cloud/tidy-memory.md): what it finds and what a person decides. */

import type { TidyLook, TidyPerson, TidySettings } from './state.ts'

/** What can be wrong with notes. */
export const TIDY_KINDS = ['contradiction', 'twice', 'gone', 'over', 'dead_line', 'unused', 'order'] as const
export type TidyKind = (typeof TIDY_KINDS)[number]

/** One note as the look reads it. */
export interface TidyNote {
  /** The id of its entry (`store.ts`); it follows the text, so a changed note is another one. */
  id: string
  text: string
  /** The heading of a section that somebody wrote by hand. */
  title?: string
  writtenAt?: number
  /** `user`, or the name of the session. */
  writer?: string
  usedAt?: number
}

/** Where the statement of a finding comes from. */
export type TidyEvidence =
  /** `package.json` has Vitest and no Jest. */
  | { kind: 'packages'; file: string; has: string[]; lacks: string[] }
  /** The file, command or link is not there; `at`: the day of the commit that deleted it. */
  | { kind: 'missing'; what: 'file' | 'command' | 'link' | 'setting'; name: string; at?: string }
  /** It said until when it holds. */
  | { kind: 'until'; day: string }
  /** The words that look like an order. */
  | { kind: 'words'; text: string }
  /** What a model said of the two. */
  | { kind: 'model'; text: string }

export interface TidyFinding {
  /** Made of the kind and the notes: the same problem has the same id in the next look. */
  id: string
  kind: TidyKind
  /** Oldest first. */
  notes: string[]
  evidence?: TidyEvidence
  /** What stands between two notes that contradict each other: the words of each that the page shows in bold. */
  differ?: [string, string]
  /** The proposal for a joined note, or for one without its dead lines. */
  text?: string
}

/** What a person may answer. `keep` also says: do not name it again while the notes stay as they are. */
export const TIDY_ANSWERS = ['keep_newer', 'join', 'delete', 'correct', 'keep'] as const
export type TidyAnswer = (typeof TIDY_ANSWERS)[number]

/** The answers that make sense for each kind; the first one is what is proposed. */
export const ANSWERS_OF: Readonly<Record<TidyKind, readonly TidyAnswer[]>> = {
  contradiction: ['keep_newer', 'keep', 'correct'],
  twice: ['join', 'keep'],
  gone: ['delete', 'correct', 'keep'],
  over: ['delete', 'correct', 'keep'],
  dead_line: ['correct', 'keep'],
  unused: ['delete', 'keep'],
  order: ['delete', 'keep'],
}

export const TIDY_LIMITS = {
  /** A note that nobody used for so long is named. */
  unusedDays: 90,
  /** A change can be taken back for so long. */
  undoDays: 30,
  /** Days between two looks that nobody asked for. */
  everyDays: 7,
  /** More notes than this are not compared with each other. */
  notes: 5_000,
  findings: 500,
  noteChars: 20_000,
} as const

/** What the page of a memory shows of the look. */
export interface TidyView {
  /** How many notes there are now. */
  count: number
  isLooking: boolean
  settings: TidySettings
  /** The last look; absent: nobody looked yet. */
  look?: TidyLook
  findings: (Omit<TidyFinding, 'notes'> & { notes: TidyNote[] })[]
  /** What was changed in the last 30 days, newest first. */
  changes: {
    id: string
    at: string
    /** The day until it can be taken back. */
    until: string
    by?: TidyPerson
    answer: TidyAnswer
    kind: TidyKind
    out: string[]
    put?: string
    undone?: { at: string; by?: TidyPerson }
  }[]
  /** Since when it is written down which note was used. */
  since: string
  /** When each note was last used, the person who wrote it here, and when, where the note itself does not say it. */
  about: Record<string, { usedAt?: number; by?: TidyPerson; chat?: string; writtenAt?: number }>
}

/** What a person may set for a memory. */
export type TidyChoices = Partial<Pick<TidySettings, 'isWeekly' | 'removesDeadLines' | 'asksModel'>>

/** Which memory: that of a workstream, or the account memory. */
export type TidyScope = { projectId: string } | 'account'
