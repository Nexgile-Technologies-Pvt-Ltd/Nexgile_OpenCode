/**
 * Suggestions while somebody types in the code editor (SHW-7, docs/cloud/code-completion.md): what the editor asks, what it gets, and the settings.
 * Types and limits only, so that the browser can read them too.
 */

export const CODE_COMPLETION_LIMITS = {
  /** How much of the file goes along: characters before and after the cursor. */
  before: 6_000,
  after: 2_000,
  /** Other files that are open: how many, and how many lines of each. */
  openFiles: 4,
  linesOfOpenFile: 40,
  /** Names that are in sight, from the language server. */
  names: 60,
  /** The longest suggestion. */
  lines: 12,
  /** What a person may use in a day where nobody set another amount, in dollars, and the most that can be set. */
  dayUsd: 1,
  mostDayUsd: 50,
} as const

/** One question of an editor. A client has one at a time: a newer one takes the place of the one before. */
export interface CodeCompletionRequest {
  /** The folder that the language server knows the file in, when it has one. */
  root?: string
  path: string
  languageId: string
  /** The text around the cursor, as the editor shows it (saved or not). */
  before: string
  after: string
  /** The place of the cursor, from 1. */
  line: number
  column: number
  /** Other files that are open, the newest first: names only. The host reads those that a model may see. */
  open: string[]
}

/**
 * Why nothing comes, for the small sign beside the editor.
 * - `off`: turned off in Settings, or by the switch.
 * - `noModel`: no AI connection, or none whose models the organisation allows.
 * - `hidden`: the file is one that no model may see.
 * - `dayLimit`: this person used what a day allows; `budget`: a budget of the organisation is at its end.
 * - `slow`: the model needed too long; `failed`: it did not answer.
 */
export type CodeCompletionTrouble = 'off' | 'noModel' | 'hidden' | 'dayLimit' | 'budget' | 'slow' | 'failed'

export interface CodeCompletionAnswer {
  /** What goes in at the cursor. Empty: nothing sensible comes next. */
  text: string
  trouble?: CodeCompletionTrouble
  /** A newer question took its place. */
  isDropped?: true
  /** What this person used today on this host, in dollars. */
  todayUsd?: number
}

/** The settings, and what holds now. */
export interface CodeCompletionSettings {
  isOn: boolean
  /** Null: the small, fast model of the default connection. */
  chosen: { connection: string; model: string } | null
  dayUsd: number
  inComments: boolean
}

export interface CodeCompletionState extends CodeCompletionSettings {
  /** The model that is asked now, as people read it. Null: there is none, and `trouble` says why. */
  model: { connection: string; model: string; name: string } | null
  trouble: Extract<CodeCompletionTrouble, 'off' | 'noModel' | 'dayLimit'> | null
  /** What the person who asks used today, in dollars. */
  todayUsd: number
}
