/**
 * The conversations that a channel leads to. They are those of the Runtime itself (CHT-1, #1983): the same rules, limits, approvals, checks of
 * texts and record as everywhere. A channel only carries what a person writes there, and what the agent answers back.
 */
import type { AnswerFile, SaidBefore } from '../chat/index.ts'
import type { Unsourced } from '../claims/index.ts'
import type { AnswerProblem } from '../conversations/types.ts'

export interface TalkAgent {
  /** `refunds.helpdesk`: the package and the agent in it, as the settings name it. */
  id: string
  title: string
  description?: string | null
}

export interface Said {
  areaId: string
  person: { id: string; roles: readonly string[] }
  agent: string
  /** Null: a new one. */
  conversation: string | null
  /** The same key is the same message: the answer to the first one holds, and nothing is asked twice. */
  key: string
  text: string
  files: Array<{ name: string; type: string; size: number | null; bytes(): Promise<Uint8Array> }>
  /** What others have written before it in the same thread, the oldest first. The agent reads it as data. */
  before?: SaidBefore[]
  /** `everyone`: others read the answer too, so the agent uses only what every person of the area may see. */
  seenBy: 'asker' | 'everyone'
  channel: string
}

export type Taken =
  | { kind: 'taken'; conversation: string; turn: string }
  /** In one sentence for the person, without anything of a case: the agent is stopped, or the conversation is over. */
  | { kind: 'refused'; message: string }

export interface TalkAnswer {
  /** Markdown, with the signs `[1]`, `[2]` of its sources. */
  text: string
  /** The ends of the sentences that no source says, or that say something was done and nothing shows it (SAF-5). Left out: nobody has looked, or there is none. */
  unsourced?: Unsourced[]
  /** What was asked and is not in it, each in a few words. Left out: nobody has looked, or all of it is there. */
  leftOut?: string[]
  /** There is no answer, and `text` says so in English. The run is the one in which it went wrong. */
  failed?: { code: AnswerProblem['code']; run: string | null }
  /** The title of the agent. */
  agent: string
  sources: Array<{ title: string; link: string | null }>
  /** What the agent has written, beside its words. */
  files: AnswerFile[]
  /** The charts, tables, documents and pages that the agent has put beside the conversation with this answer, each where the Console shows it. No chat program shows them. Without a name: null. */
  beside?: Array<{ title: string | null; link: string }>
  /** The conversation in the Console. */
  link: string | null
  /** Its case, whose class says who may read it and where. */
  caseId?: string
  /** Who may read it. What rests on the own rights of the person is for the asker alone, wherever they asked. */
  seenBy: 'asker' | 'everyone'
}

/**
 * `works`: it is not done, and `answer` is what the person may read of it by now. `waits`: a person has to decide something first, or somebody has
 * held the agent. `stopped`: somebody has ended it, and `answer` is as far as it came. `gone`: there is no such turn any more, such as after
 * its conversation was deleted. `needsThem`: others would read the answer, so the agent works in nobody's name, and was refused something that needs
 * the rights of whoever asked. Asked for them alone, it can have an answer, and nothing is done twice.
 */
export type Turn = { kind: 'works'; answer: TalkAnswer; waits?: 'for_person' | 'held'; needsThem?: true } | { kind: 'done'; answer: TalkAnswer; needsThem?: true } | { kind: 'stopped'; answer: TalkAnswer } | { kind: 'gone' }

/** A question, and who asked it. */
export interface Asked {
  personId: string
  conversation: string
  turn: string
}

export interface Talks {
  /** The agents with which this person may talk. Null: all with which somebody may. */
  agents(areaId: string, person: Said['person'] | null): Promise<TalkAgent[]>
  say(said: Said): Promise<Taken>
  turn(areaId: string, at: { conversation: string; turn: string }): Promise<Turn>
  /** Ends an answer that is on its way. False: there is none, or it is the question of somebody else. */
  stop(areaId: string, asked: Asked): Promise<boolean>
  /** The bytes of a file of an answer. Null: it is not there any more, or this person may not have it. */
  file(areaId: string, personId: string, ref: string): Promise<{ file: AnswerFile; bytes: Uint8Array } | null>
}

/** As long as this Runtime has no conversations. */
export const noTalks: Talks = {
  agents: () => Promise.resolve([]),
  say: () => Promise.resolve({ kind: 'refused', message: 'There are no conversations here.' }),
  turn: () => Promise.resolve({ kind: 'gone' }),
  stop: () => Promise.resolve(false),
  file: () => Promise.resolve(null),
}
