/**
 * The questions that an agent asks on a card, and what a person answers to them (GRN-2, EAS-2). They stand in a file of their own because Studio's assistant asks in the same form:
 * the file of the chat of Specs brings the schemas of half of Specs with it, and each page of Studio would wait for them.
 */
import { z } from 'zod'
import { Id } from './common.ts'
import { AgentChatTakenAnswer } from './specs-taken.ts'

export const AGENT_CHAT_QUESTION_LIMITS = {
  /** GRN-2: questions of one Questions card. */
  questionsPerCard: 8,
  /** GRN-2: characters of a question. */
  questionChars: 500,
  /** GRN-2: options of a multiple-choice question, at least and at most. */
  optionsMin: 2,
  optionsMax: 6,
  /** GRN-2: characters of an option. */
  optionChars: 200,
  /** GRN-2: characters of an answer written in a box (a free-text question's, or another answer to a choice). */
  answerChars: 2000,
  /** GRN-2: characters of the note sent with the answers. */
  noteChars: 2000,
  /** EAS-2: characters of what a question is about ("Who decides"), of why it is asked, of what speaks for or against an answer, and of where an answer stands. */
  questionTopicChars: 60,
  questionWhyChars: 500,
  optionSideChars: 200,
  optionFromChars: 120,
  /** EAS-2: the largest number of questions that an agent says are still to come. */
  questionsMore: 20,
} as const

/** GRN-2: a question's id in its card (`q1` … `q8`), and an option's in its question (`a` … `f`). */
const QuestionId = z.string().regex(/^q[1-8]$/)
const OptionId = z.string().regex(/^[a-f]$/)
const questionText = z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.questionChars)

/** EAS-2: what stands with a question while Specs in full depth is on; absent on any other. */
const questionAround = {
  /** What it is about, in two or three words. A question that is only about going on has none, and its answer is no decision about the product. */
  topic: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.questionTopicChars).optional(),
  /** Why it is asked: what the sources say or leave open, and what the answer decides. */
  why: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.questionWhyChars).optional(),
  /** About how many questions come after this one, those of its card not counted. */
  more: z.number().int().min(0).max(AGENT_CHAT_QUESTION_LIMITS.questionsMore).optional(),
}

/** An answer to choose. EAS-2: with what speaks for and against it, and the source that says it. */
export const AgentChatQuestionOption = z.strictObject({
  id: OptionId,
  label: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.optionChars),
  pro: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.optionSideChars).optional(),
  con: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.optionSideChars).optional(),
  from: z.string().min(1).max(AGENT_CHAT_QUESTION_LIMITS.optionFromChars).optional(),
})
export type AgentChatQuestionOption = z.infer<typeof AgentChatQuestionOption>

/** GRN-2: one question of a Questions card, as the platform stored it from the agent's `ask_questions`. */
export const AgentChatQuestion = z.discriminatedUnion('kind', [
  z.strictObject({
    id: QuestionId,
    kind: z.literal('choice'),
    text: questionText,
    ...questionAround,
    options: z
      .array(AgentChatQuestionOption)
      .min(AGENT_CHAT_QUESTION_LIMITS.optionsMin)
      .max(AGENT_CHAT_QUESTION_LIMITS.optionsMax),
    /** The option the agent recommends (at most one), or null. */
    recommended: OptionId.nullable(),
    /** The card offers a box for another answer. */
    other: z.boolean(),
    /**
     * GRN-3.1: the recommended option is shown already chosen (a simple question's default answer), so the person
     * changes it only when they disagree. Present only when true; a card stored before it has none.
     */
    preselected: z.literal(true).optional(),
  }),
  z.strictObject({ id: QuestionId, kind: z.literal('text'), text: questionText, ...questionAround }),
])
export type AgentChatQuestion = z.infer<typeof AgentChatQuestion>

/** GRN-2: the questions of one card, in order. */
export const AgentChatQuestions = z.array(AgentChatQuestion).min(1).max(AGENT_CHAT_QUESTION_LIMITS.questionsPerCard)
export type AgentChatQuestions = z.infer<typeof AgentChatQuestions>

const answerText = z
  .string()
  .max(AGENT_CHAT_QUESTION_LIMITS.answerChars * 2)
  .refine((t) => [...t].length <= AGENT_CHAT_QUESTION_LIMITS.answerChars, { message: `must be at most ${AGENT_CHAT_QUESTION_LIMITS.answerChars} characters` })

/**
 * EAS-2: what a person can say to every question instead of answering it: nobody knows (`unknown`), the agent takes its own recommendation
 * (`decide`), or somebody else is asked (`ask`), who gets the question as an assumption to check.
 */
export const AGENT_CHAT_ANSWER_WAYS = ['unknown', 'decide', 'ask'] as const
export type AgentChatAnswerWay = (typeof AGENT_CHAT_ANSWER_WAYS)[number]

/**
 * GRN-2: the person's answer to one question: an option, another answer in the box (`text`, when the question offers
 * one), or the text of a free-text question. A question left out was not answered.
 */
export const AgentChatAnswer = z.strictObject({
  questionId: QuestionId,
  optionId: OptionId.optional(),
  text: answerText.optional(),
  /** EAS-2: in place of an answer. With `ask`, `text` is what the person adds for the one who is asked. */
  as: z.enum(AGENT_CHAT_ANSWER_WAYS).optional(),
  /** EAS-2: with `as: ask`: who is asked. */
  personId: Id.optional(),
  /** EAS-2: with `as: ask`, as the platform stored it: the number of the open point that waits for them (`OP-<number>`). Not read of a request. */
  point: z.number().int().min(1).optional(),
})
export type AgentChatAnswer = z.infer<typeof AgentChatAnswer>

/** GRN-2: the answers to one card (`messageId`: the agent's answer that asked), or `skipped`. */
export const AgentChatAnswers = z.strictObject({
  messageId: Id,
  skipped: z.boolean().default(false),
  /** EAS-2: the person was asked enough: the agent writes now, with what it has. Stands alone, or with answers. */
  enough: z.literal(true).optional(),
  /** EAS-2: other answers to a card that is answered already; the newest answer to a question holds. */
  changed: z.literal(true).optional(),
  answers: z.array(AgentChatAnswer).max(AGENT_CHAT_QUESTION_LIMITS.questionsPerCard).default([]),
  note: z
    .string()
    .max(AGENT_CHAT_QUESTION_LIMITS.noteChars * 2)
    .refine((t) => [...t].length <= AGENT_CHAT_QUESTION_LIMITS.noteChars, { message: `must be at most ${AGENT_CHAT_QUESTION_LIMITS.noteChars} characters` })
    .optional(),
  /** DPH-8: what the person made of the lists of what was taken from pictures and notes: absent for a card without any, and when it was skipped. */
  taken: AgentChatTakenAnswer.optional(),
})
export type AgentChatAnswers = z.infer<typeof AgentChatAnswers>
