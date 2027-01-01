/** What the program asks a person, as data: the full screen draws it with a row that is chosen, the plain reading writes it with numbers. */
import type { Line } from '../screen/text'

export interface Option {
  label: string
  /** Quiet words after the label, or under it where they do not fit */
  detail?: string
  /** This one is in use now */
  isCurrent?: boolean
  /** What it is beside a yes for this once: a yes from now on, or a no */
  means?: 'always' | 'no'
  /** What follows is a key or a code that belongs on no page of somebody else's program (an editor keeps its chats) */
  needsSecret?: true
  /** The answer is written after it */
  takesWords?: true
  /** How it is called where no words can follow: then it is the plain no of the dialog (`refuse`) */
  plain?: string
  /** The work goes on in another chat than this one */
  opensChat?: true
  run(): unknown
}

export interface Dialog {
  /** Another id is another question: the choice begins at its first row again */
  id: string
  body(cells: number): Line[]
  options: Option[]
  /** Several can be ticked with the space bar; Enter takes them all. `run` of the options is not used then. */
  several?: { ticked: number[]; done(ticked: number[]): unknown }
  /** Letters look among the options (a long list) instead of going to the message box */
  isSearched?: boolean
  /** The question came by itself: a person who writes at that moment goes on writing, and an Enter of theirs is no answer to it. */
  isFromWork?: boolean
  cancel(): unknown
  /** A plain no where nobody can say more, when that is less than `cancel`, which may stop the turn */
  refuse?(): unknown
}

/** What is written next is not a message to the agent but the answer to this. */
export interface Reply {
  prompt: string
  /** What the footer says about Escape */
  cancelWords?: string
  /** A key or a password: the signs are not shown */
  isSecret?: boolean
  /** May be sent empty (a field that is not required) */
  isOptional?: boolean
  send(text: string): unknown
  cancel(): unknown
}
