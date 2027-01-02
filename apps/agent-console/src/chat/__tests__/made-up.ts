/** Messages of a conversation for the tests. */
import type { AnswerMessage, Part, PersonMessage } from '../talk.ts'

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 28, 9, minute)).toISOString()

export const person = (turn: number, text = `Message ${turn}`): PersonMessage => ({ role: 'person', number: turn * 2 - 1, turn, at: at(turn), isReadable: true, parts: [{ kind: 'text', text }] })

export const answer = (turn: number, more: Partial<AnswerMessage> = {}): AnswerMessage => ({
  role: 'agent', number: turn * 2, turn, at: at(turn), isReadable: true, state: 'answered', problem: null, later: [], parts: [{ kind: 'text', text: `Answer ${turn}` }],
  release: { package: 'helpdesk', version: '1.0.0' }, isNewer: false, canTryAgain: false, waitsFor: null, reads: null, ...more,
} as AnswerMessage)

export const tool = (more: Partial<Part<'tool'>> = {}): Part<'tool'> => ({ kind: 'tool', id: 'o1', call: 'c1', tool: { kind: 'read', id: 'get-invoice' }, title: 'Read an invoice', state: 'read', ofTables: false, at: at(1), ms: 40, ...more })

export const source = (number: number, more: Partial<Part<'source'>> = {}): Part<'source'> => ({ kind: 'source', number, title: `Source ${number}`, tool: 'find-rules', receipt: `o${number}`, document: null, ...more })

const YOU = { may: true, why: null, sees: 'shown' } as const

export const approval = (more: Partial<Part<'approval'>> = {}): Part<'approval'> => ({
  kind: 'approval', id: 'a1', call: 'c1', from: 0, role: 'employee', to: [], standIn: null, isUnreached: false, at: at(1), until: at(50), endedAt: null, action: 'book-refund', title: 'Book a refund', effect: 'final',
  amount: { value: '480', currency: 'EUR' }, state: 'open', goesAt: null, countsAt: null, peopleNeeded: 1, decisions: [], you: YOU, ...more,
})

export const question = (more: Partial<Part<'question'>> = {}): Part<'question'> => ({
  kind: 'question', id: 'q1', call: 'c2', from: 0, role: 'employee', to: [], standIn: null, isUnreached: false, at: at(1), until: at(50), endedAt: null, title: 'Is the parcel damaged?', state: 'open', about: null, answeredBy: null, you: YOU, ...more,
})
