/** A made-up conversation with the help desk of the format (CHT-6), each part checked against its schema. */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { TrySource, TryStep, TryTalk, TryTool } from '@nexgile/agent-spec/studio-link'
import { StudioTryChat, type StudioTry, type StudioTryLook } from '@nexgile/platform-client'
import { AT, DONE, look, OLIVIA, RUNTIME, step, tried } from '../../__tests__/made-up'
import type { SeenTry } from '../../try-store'
import type { SeenAnswer, SeenTurn } from '../talk'

const FIXTURES = join(import.meta.dirname, '../../../../../../../packages/agent-spec/fixtures/v1')
const readFixture = (name: string) => {
  const folder = join(FIXTURES, name)
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
  const read = readPackage(new Map(files.map((path) => [relative(folder, path).replaceAll(sep, '/'), readFileSync(path)])))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read
}
/** One of the example packages of the format. */
export const packageOf = (name: string) => readFixture(name).package
export const HELPDESK = readFixture('helpdesk')
export const MODEL = HELPDESK.package.model
export const AGENT = MODEL.agents.refunds!

/** The nth id: of a try, a message or a conversation. */
export const id = (number: number): string => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`
export const CHAT = id(1)

export const tool = (more: Partial<TryTool> & { key: string }): TryTool => ({
  kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'INV-1' } }, state: 'done', output: { value: { invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' } }, problem: null, ms: 41, ...more,
})
export const RULES = tool({
  key: 'rules', id: 'find-rules', input: { value: { question: 'How long?' } }, ms: 88,
  output: { value: [
    { title: 'Returns', address: 'documents/returns.md', version: 'v1', changed_at: null, place: 'Returns > How long', text: 'A lamp can go back within 30 days.' },
    { title: 'Returns', address: 'documents/returns.md', version: 'v1', changed_at: null, place: 'Returns > Broken goods', text: 'What is broken can always go back.' },
    { title: 'Prices', address: 'documents/prices.md', version: 'v1', changed_at: null, place: 'Prices', text: 'A lamp costs 24.80.' },
  ] },
})
export const source = (more: Partial<TrySource> = {}): TrySource => ({ number: 1, title: 'INV-1', tool: 'read:get-invoice', key: 'invoice', document: null, ...more })
export const OF_RULES = source({ title: 'Returns', tool: 'read:find-rules', key: 'rules', document: { address: 'documents/returns.md', version: 'v1', places: ['Returns > How long'] } })
export const talk = (text: string, more: Partial<TryTalk> = {}): TryTalk => ({ text, by: 'agent', sources: [], firstWordMs: 800, waitedMs: 0, ...more })

/** The try behind one answer. */
export const asked = (number: number, turn = 1, more: Partial<StudioTry> = {}): StudioTry =>
  tried({ id: id(number), group: id(number), start: { kind: 'agent', id: 'refunds' }, chat: { id: CHAT, turn }, costUsd: '0.0121', ...DONE, ...more })
export const answer = (said: TryTalk | null, { more = {}, seen = {}, one = asked(1) }: { more?: Partial<TryStep>; seen?: Partial<SeenTry>; one?: StudioTry } = {}): SeenAnswer => {
  const { steps: _, said: __, result: ___, at, more: ____, ...rest } = look()
  const steps = said ? [step({ key: 'answer', kind: 'agent', talk: said, ...more })] : []
  return { try: one, seen: { ...rest, try: one, steps, said: [], result: null, isWhole: true, seenAt: Date.parse(AT) + 9_500, ...seen } }
}
export const turn = (number: number, text: string, answers: readonly SeenAnswer[]): SeenTurn => ({ group: answers[0]!.try.group, turn: number, text, files: [], answers })

/** As the service gives it. A look of it says nothing about what stands there once for all of them. */
const inChat = (look: object | null) => {
  if (!look) return null
  const { try: _, together: __, newestVersion: ___, ...rest } = look as StudioTryLook
  return rest
}
export const chatOf = (turns: ReadonlyArray<{ turn: number; text: string; tries: ReadonlyArray<{ try: StudioTry; look: object | null }> }>, more: object = {}): StudioTryChat =>
  StudioTryChat.parse({ id: CHAT, agent: 'refunds', runtime: { id: RUNTIME, name: 'Berlin' }, area: 'try-out', models: [null], as: { roles: ['employee'] }, turns: turns.map((one) => ({ files: [], group: one.tries[0]!.try.group, ...one, tries: one.tries.map(({ look, ...rest }) => ({ ...rest, look: inChat(look) })) })), newestVersion: 3, ...more })
export { AT, OLIVIA, RUNTIME }
