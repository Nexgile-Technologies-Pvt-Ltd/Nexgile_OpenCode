/** RUL-5: an interview as the server sends it, for the tests of the pages. */
import type { ExpertInterview, ExpertInterviewSummary, ExpertQuestion, ExpertStatement, MyExpertQuestions, RuleCheckAreas } from '@nexgile/platform-client'

export const T0 = '2026-12-20T10:00:00.000Z'
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const MIA = { id: id(1), name: 'Mia Member' }
export const EVE = { id: id(2), name: 'Eve Editor' }
export const ORDERS = { id: id(10), name: 'orders', title: 'Orders' }
export const LIMIT = { id: id(20), ref: 'REQ-ORD-001', text: 'A customer orders up to 40 cakes a day.' }

export const question = (n: number, over: Partial<ExpertQuestion> = {}): ExpertQuestion => ({ id: id(100 + n), kind: 'code', question: `Question number ${n}?`, context: '', example: '', options: [], state: 'waiting', follows: null, feature: null, rule: null, answer: null, who: null, ...over })
export const answered = (n: number, text: string, over: Partial<ExpertQuestion> = {}): ExpertQuestion => question(n, { state: 'answered', answer: { option: null, text, at: T0 }, ...over })
export const statement = (n: number, over: Partial<ExpertStatement> = {}): ExpertStatement => ({ id: id(200 + n), questionId: id(101), what: 'new', state: 'proposed', text: `Sentence number ${n}.`, feature: ORDERS, rule: null, readInCode: false, added: [], outcome: null, ...over })
export const mine = (over: Partial<MyExpertQuestions> = {}): MyExpertQuestions => ({ from: { person: EVE, at: T0 }, questions: [question(1), question(2)], statements: [], answered: [], reading: false, ...over })

const HEAD = { id: id(50), state: 'sent' as const, expert: MIA, expertActive: true, createdBy: EVE, createdAt: T0, sentAt: T0, endedAt: null }
export const interview = (over: Partial<ExpertInterview> = {}): ExpertInterview => ({ ...HEAD, updatedAt: T0, features: [], gaps: { found: 0, answered: 0 }, error: null, reading: false, unread: 0, leftOut: 0, questions: [{ ...question(1), passedTo: null }], statements: [], ...over })
export const summary = (over: Partial<ExpertInterviewSummary> = {}): ExpertInterviewSummary => ({ ...HEAD, counts: { questions: 15, waiting: 4, statements: 0, attention: 0 }, ...over })
export const AREAS = { areas: [{ feature: ORDERS, level: 1 }], people: [MIA, { id: id(3), name: null }] } as unknown as RuleCheckAreas
