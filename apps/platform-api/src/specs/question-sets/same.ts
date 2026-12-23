/**
 * What is the same (SCP-6): one question in two sets, and one answer of two people. A question is told by its words, its
 * kind, its options and its unit; capitals, spaces and the mark at its end do not count. An answer is told by what was
 * chosen, by the number (`24` and `24.0`), or by its words, compared as those of a question. Whether two sentences mean
 * the same is for a person to say.
 */
import { openQuestionKey, type AnswerQuestionBody, type QuestionInput, type QuestionKind } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'

export const sha256Hex = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')

export const sameQuestionKey = (q: Pick<QuestionInput, 'kind' | 'text' | 'options' | 'unit'>): string =>
  sha256Hex(JSON.stringify([q.kind, openQuestionKey(q.text), (q.options ?? []).map(openQuestionKey), q.unit ? openQuestionKey(q.unit) : null]))

/** What a person said, as its row keeps it. */
export interface Said {
  chosen: number[]
  other: string | null
  number: number | null
  words: string | null
}

export interface AskedQuestion {
  kind: QuestionKind
  options: readonly string[]
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })

/** An answer that fits its question; 400 for one that does not. */
export function saidOf(question: AskedQuestion, body: Extract<AnswerQuestionBody, { answer: 'given' }>): Said {
  const { kind, options } = question
  const picks = kind === 'choice' || kind === 'choices'
  if (body.chosen !== undefined && !picks) throw invalid('chosen', 'belongs to a question with options')
  if (body.other !== undefined && !picks) throw invalid('other', 'belongs to a question with options')
  if (body.number !== undefined && kind !== 'number') throw invalid('number', 'belongs to a question for a number')
  if (body.words !== undefined && kind !== 'text') throw invalid('words', 'belongs to a question for a text')
  if (kind === 'number') {
    if (body.number === undefined) throw invalid('number', 'is needed')
    return { chosen: [], other: null, number: body.number, words: null }
  }
  if (kind === 'text') {
    if (body.words === undefined) throw invalid('words', 'is needed')
    return { chosen: [], other: null, number: null, words: body.words }
  }
  const chosen = [...(body.chosen ?? [])].sort((a, b) => a - b)
  if (chosen.some((i) => i >= options.length)) throw invalid('chosen', 'must be an option of the question')
  const count = chosen.length + (body.other === undefined ? 0 : 1)
  if (count === 0) throw invalid('chosen', 'must name an option, or something else')
  if (kind === 'choice' && count > 1) throw invalid('chosen', 'must be one option')
  return { chosen, other: body.other ?? null, number: null, words: null }
}

/** Two answers with the same key say the same. */
export function answerKey(kind: QuestionKind, said: Said): string {
  if (kind === 'number') return sha256Hex(`number:${Number(said.number)}`)
  if (kind === 'text') return sha256Hex(`text:${openQuestionKey(said.words ?? '')}`)
  return sha256Hex(JSON.stringify([[...said.chosen].sort((a, b) => a - b), said.other === null ? null : openQuestionKey(said.other)]))
}

/** Whether answers of this kind can be compared without a person: two sentences cannot. */
export const comparable = (kind: QuestionKind): boolean => kind !== 'text'

/** An answer in words: `24 hours`, `Yes`, `Bank transfer; Cash`. */
export function answerWords(question: AskedQuestion & { unit: string | null }, said: Said): string {
  if (question.kind === 'number') return `${plainNumber(said.number ?? 0)}${question.unit ? ` ${question.unit}` : ''}`
  if (question.kind === 'text') return (said.words ?? '').replace(/\s+/g, ' ').trim()
  return [...said.chosen.map((i) => question.options[i] ?? ''), ...(said.other === null ? [] : [said.other])].filter(Boolean).join('; ')
}

/** A number as a person writes it into a requirement: never `1e+21`, no digits that nobody typed. */
export const plainNumber = (n: number): string => n.toFixed(6).replace(/\.?0+$/, '')
