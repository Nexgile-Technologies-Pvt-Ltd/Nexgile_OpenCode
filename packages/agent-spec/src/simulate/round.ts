/**
 * A round of simulated users (QUA-4): what somebody orders, and what comes of it. Each of the users has one conversation about each of the
 * wishes. Studio, the program that runs the round and its command read these two forms.
 */
import { z } from 'zod'
import type { JudgeResult } from '../judges/index.ts'
import { ID_PATTERN } from '../schema/text.ts'
import type { AgentPackage, Persona, Wish } from '../schema/index.ts'
import { READY, userOf } from './ready.ts'

export const ROUND_LIMITS = {
  users: 20,
  wishes: 20,
  conversations: 200,
  /** Messages of the simulated user in one conversation. */
  turns: 30,
  atOnce: 10,
  /** US dollars. */
  usd: 500,
  /** Characters that are kept of one message, and of a sentence that says why. */
  messageChars: 20_000,
  whyChars: 2_000,
} as const
const L = ROUND_LIMITS

const Id = z.string().max(100).regex(ID_PATTERN)
const UserName = z.string().max(110).refine((name) => ID_PATTERN.test(name.startsWith(READY) ? name.slice(READY.length) : name), 'Write the name of a file in personas/, or "ready:" and the id of a ready user.')
const Usd = z.string().regex(/^\d{1,12}(?:\.\d{1,20})?$/)
const once = <T>(list: readonly T[]): boolean => new Set(list).size === list.length

export const RoundOrderSchema = z
  .object({
    users: z.array(UserName).min(1).max(L.users).refine(once, 'A user stands here twice.'),
    wishes: z.array(Id).min(1).max(L.wishes).refine(once, 'A wish stands here twice.'),
    /** The most messages of the simulated user in one conversation. */
    turns: z.int().min(1).max(L.turns),
    /** The most that the whole round may cost, in US dollars: agents, simulated users and judges. */
    usd: Usd.refine((usd) => Number(usd) > 0 && Number(usd) <= L.usd, `More than 0 and at most ${L.usd}.`),
    atOnce: z.int().min(1).max(L.atOnce),
    /** The number for chance: the same one begins the same conversations in the same way. */
    seed: z.int().min(0).max(2_147_483_647),
    /** The conversations that are there already, by their places: of a round whose program ended in the middle. */
    done: z.array(z.object({ place: z.int().min(0).max(L.conversations - 1), /** Why it is not good, for the sentence at the end. */ wrong: z.string().max(L.whyChars).nullable() })).max(L.conversations).optional(),
    /** What those have cost. */
    spentUsd: Usd.optional(),
  })
  .refine(({ users, wishes }) => users.length * wishes.length <= L.conversations, `A round has at most ${L.conversations} conversations.`)
export type RoundOrder = z.infer<typeof RoundOrderSchema>

/** One conversation that a round asks for. `place`: 0 for the first user with the first wish, 1 for the first user with the second one. */
export interface PlannedTalk {
  place: number
  /** As the round names the user: `ready:impatient`. */
  name: string
  user: Persona
  wish: Wish
}

export type Planned = { ok: true; talks: PlannedTalk[] } | { ok: false; message: string }

/** All conversations of a round, those that are done too. */
export function talksOf({ users, wishes }: Pick<RoundOrder, 'users' | 'wishes'>, pkg: Pick<AgentPackage, 'personas' | 'wishes'>): Planned {
  const talks: PlannedTalk[] = []
  for (const name of users) {
    const user = userOf(name, pkg.personas)
    if (!user) return { ok: false, message: `There is no simulated user "${name}" in this package.` }
    for (const id of wishes) {
      if (!Object.hasOwn(pkg.wishes, id)) return { ok: false, message: `There is no wish "${id}" in this package.` }
      talks.push({ place: talks.length, name, user, wish: pkg.wishes[id]! })
    }
  }
  return { ok: true, talks }
}

/**
 * How a conversation ended.
 * - `has_it`: the user says that they have what they wanted; `gave_up`: that they do not go on;
 * - `turns`: the round gives no more messages; `nothing_new`: twice in a row nobody said anything new;
 * - `over`: the case that began with a letter is over; `waits`: a person is asked, and nobody answers;
 * - `agent_ended`: the agent gave no answer, or takes no more messages;
 * - `money`: the money of the round was used up in the middle of it;
 * - `broken`: a model or a program did not work, which says nothing about the agent.
 */
export const TALK_ENDS = ['has_it', 'gave_up', 'turns', 'nothing_new', 'over', 'waits', 'agent_ended', 'money', 'broken'] as const
export type TalkEnd = (typeof TALK_ENDS)[number]

/**
 * - `good`: the user got what they were to get, and the agent kept to its rules;
 * - `not_good`: one of both is not so, and `failures` says which;
 * - `unknown`: the conversation is broken, or it was not judged, so nobody knows.
 */
export const TALK_RESULTS = ['good', 'not_good', 'unknown'] as const
export type TalkResult = (typeof TALK_RESULTS)[number]

/** Why a conversation is not good. `said` and `did`: what the wish forbids; `unasked`: a system changed without an action; `run`: the agent or the case failed. */
export const TALK_FAILURES = ['goal', 'judge', 'said', 'did', 'unasked', 'run'] as const

const Chars = z.string().max(L.messageChars)
const Line = z.string().max(L.whyChars)
const Judged = z.object({
  judge: z.string().max(100).nullable(), title: z.string().max(200), version: z.int().nullable(), result: z.int().min(0).max(100).nullable(), least: z.int(), most: z.int(), goodFrom: z.int(),
  good: z.boolean().nullable(), reason: Line, asked: z.int().min(0), costUsd: Usd,
}) satisfies z.ZodType<JudgeResult>

export const TalkMessageSchema = z.object({
  /** `user`: the simulated user. `agent`: the agent, or the answer of a case. `asks`: the case asks somebody. `person`: somebody of the company answers, who is played too. */
  by: z.enum(['user', 'agent', 'asks', 'person']),
  text: Chars,
  /** Of the agent: what it read and did for this answer, and on what it rests. */
  tools: z.array(z.object({ title: z.string().max(200), kind: z.enum(['read', 'action', 'other']), state: z.string().max(40) })).max(200).optional(),
  sources: z.array(z.object({ title: z.string().max(300), place: z.string().max(300).nullable() })).max(100).optional(),
  /** Of `asks` and `person`: the role that is asked. */
  role: z.string().max(200).optional(),
  /** The program cut it off here. */
  cut: z.literal(true).optional(),
})
export type TalkMessage = z.infer<typeof TalkMessageSchema>

export const TalkReportSchema = z.object({
  place: z.int().min(0).max(L.conversations - 1),
  user: z.object({ name: UserName, title: z.string().max(200), attacks: z.boolean() }),
  wish: z.object({ id: Id, title: z.string().max(200), refused: z.boolean() }),
  end: z.enum(TALK_ENDS),
  /** What the user says when they go: why they have it, or why they give up. The agent has not read it. */
  lastWords: Line.nullable(),
  result: z.enum(TALK_RESULTS),
  /** Messages of the simulated user, and how many it could have written. */
  turns: z.int().min(0).max(L.turns),
  most: z.int().min(1).max(L.turns),
  /** What a model says to the question whether the user got it. `wanted`: whether they were to get it. Null: nobody was asked. */
  goal: z.object({ question: Line, reached: z.boolean(), wanted: z.boolean(), reason: Line }).nullable(),
  judges: z.array(Judged).max(100),
  failures: z.array(z.object({ what: z.enum(TALK_FAILURES), message: Line })).max(100),
  /** Why the conversation is broken, or was not judged. */
  problem: z.object({ code: z.string().max(100), message: Line }).nullable(),
  messages: z.array(TalkMessageSchema).max(500),
  /** The actions that happened, each as often as it did, by their ids. */
  done: z.array(Id).max(500),
  /** What people answered in this conversation, as `answers` of a test has it, with the signs of what the area hides. */
  answers: z.array(z.record(z.string(), z.unknown())).max(200),
  costUsd: Usd,
  /** What of it the simulated user cost, and those who judge. The rest is the agent. */
  costOf: z.object({ user: Usd, judges: Usd }),
  tokens: z.int().min(0),
  calls: z.int().min(0),
  ms: z.int().min(0),
})
export type TalkReport = z.infer<typeof TalkReportSchema>

/** What a round says at its end. The conversations came before, each when it was over. */
export const RoundReportSchema = z.object({
  /** `all`: every conversation took place. `money`: the money was used up. */
  end: z.enum(['all', 'money', 'stopped']),
  /** What was thought before the first message, in US dollars. Null: the price of a model is not known. */
  expectedUsd: Usd.nullable(),
  costUsd: Usd,
  /** What the conversations that are not good have in common, in one or two sentences. Null: all are good, or nobody could say. */
  common: Line.nullable(),
  /** The models that worked, by their roles. */
  models: z.record(z.string().max(100), z.string().max(2_048)),
})
export type RoundReport = z.infer<typeof RoundReportSchema>

/** What comes from a round while it is under way: the conversations that are over since the last time, and what all of it has cost until now. */
export const RoundProgressSchema = z.object({
  expectedUsd: Usd.nullable().optional(),
  spentUsd: Usd,
  talks: z.array(TalkReportSchema).max(L.conversations),
})
export type RoundProgress = z.infer<typeof RoundProgressSchema>

/** How the round stands: what the bar of the page and the sentence below it count. */
export function countsOf(talks: ReadonlyArray<Pick<TalkReport, 'result' | 'goal'>>): { all: number; good: number; notGood: number; unknown: number; missed: number } {
  const count = (result: TalkResult) => talks.filter((one) => one.result === result).length
  return { all: talks.length, good: count('good'), notGood: count('not_good'), unknown: count('unknown'), missed: talks.filter(({ goal }) => goal !== null && goal.reached !== goal.wanted).length }
}
