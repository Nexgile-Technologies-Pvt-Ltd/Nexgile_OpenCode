/**
 * What the person of a run answers on a card (MSR-2): a fixed list for the questions about the way of working, so that two
 * runs do the same work, and "take the recommended one" for everything else.
 *
 * Whoever plays the person knows no more than the documents say. An answer with something new in it would close a question
 * that a specification has to leave open, and the answer sheet counts exactly those.
 */
import type { AgentChatAnswer, AgentChatQuestion } from '@nexgile/platform-client'

export interface FixedAnswer {
  match: RegExp
  /** The option whose words match, or `text` in the box when none does */
  option: RegExp
  text: string
}

/** Questions about the work and not about the product: no specification has to ask them. */
export const FIXED_ANSWERS: readonly FixedAnswer[] = [
  { match: /\bnew\b[^?]*\bexisting\b|\bexisting\b[^?]*\bnew\b/i, option: /\bnew product\b/i, text: 'A new product' },
  { match: /\bwhich\b[^?]*\bfeatures?\b[^?]*\b(?:first|start|begin|write)\b/i, option: /\ball\b/i, text: "All of the first release's features" },
  { match: /\bgo on\b[^?]*\bdesigns?\b|\bstart\b[^?]*\bdesigns?\b/i, option: /\bnot yet\b|\blater\b/i, text: 'Not yet' },
  { match: /\bpropose\b[^?]*\bwork items\b/i, option: /\bnot yet\b|\blater\b/i, text: 'Not yet' },
]

export const NO_ANSWER = 'Go with what the documents say. What they do not say stays an open question.'

export interface CardAnswer {
  answers: AgentChatAnswer[]
  /** Each question with what it was told; `isWork`: from the fixed list */
  said: Array<{ question: string; answer: string; isWork: boolean }>
}

export function answerCard(card: readonly AgentChatQuestion[], fixed: readonly FixedAnswer[] = FIXED_ANSWERS): CardAnswer {
  const out: CardAnswer = { answers: [], said: [] }
  for (const q of card) {
    const rule = fixed.find((r) => r.match.test(q.text))
    const say = (answer: AgentChatAnswer, words: string) => {
      out.answers.push(answer)
      out.said.push({ question: q.text, answer: words, isWork: rule !== undefined })
    }
    const inWords = rule?.text ?? NO_ANSWER
    if (q.kind === 'text') {
      say({ questionId: q.id, text: inWords }, inWords)
      continue
    }
    const chosen = rule ? q.options.find((o) => rule.option.test(o.label)) : q.options.find((o) => o.id === q.recommended)
    if (chosen) say({ questionId: q.id, optionId: chosen.id }, chosen.label)
    else if (q.other) say({ questionId: q.id, text: inWords }, inWords)
    else {
      // nothing is recommended and nothing else may be written: a person takes one all the same
      const first = q.options.find((o) => o.id === q.recommended) ?? q.options[0]!
      say({ questionId: q.id, optionId: first.id }, first.label)
    }
  }
  return out
}

/** The same card again and again: its questions, whatever stands around them. */
export const cardKey = (card: readonly AgentChatQuestion[]): string => card.map((q) => q.text.toLowerCase().replace(/\W+/g, ' ').trim()).join(' | ')
