/** What the page "Use it from a program" reads from its address and from the Runtime, before it shows anything (TLK-3). */
import { type Chosen, chosenIn, jsonOf, queryOf, setLine, treeOf, withoutFiles } from '@nexgile/agent-spec/program-code'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { describe, expect, test } from 'bun:test'
import type { AreaOfMe } from '../../pages/index.ts'
import { factsIn } from '../chosen.ts'
import { endAfter, mayGive } from '../key.ts'
import { formsOf, hasOwnValues, sampleOf } from '../own-values.ts'
import { codeOfAgent, codeOfStart, codeOfTalk, type Facts, mayUseCode, startIn } from '../place.ts'

const TEXT = { type: 'string' } as const
const FILE = { type: 'string', format: 'file', media: ['text/plain'] } as const
const form = (properties: Record<string, unknown>, ...required: string[]): ObjectData => ({ type: 'object', properties, required }) as ObjectData
const facts = (more: Partial<Omit<Facts, 'input' | 'question'>> & { input?: ObjectData; question?: { title: string; to: string; form: ObjectData } } = {}): Facts => ({
  kind: 'workflow', package: 'refund', name: 'refund', title: 'Refund a customer', description: null, packageTitle: 'Refund a customer', version: '1.0.0', address: 'https://agents.example.com',
  input: form({ order: TEXT }, 'order'), output: null, isNameTwice: false, starts: { api: ['by-shop', 'by-till'], manual: ['by-hand'] }, needsPerson: false, question: null,
  a2a: { isPartOn: true, isOpen: true, address: null, card: null }, tool: '', webhookHosts: null, hasFiles: true, hasChat: false, examples: [], workflows: [], administrators: [], may: { makeKey: true, talk: false, startWith: 'by-hand' }, ...more,
}) as unknown as Facts

describe('addresses', () => {
  test('a start names its package and its workflow, and perhaps the start itself', () => {
    expect(startIn('refund.take-back')).toEqual({ package: 'refund', workflow: 'take-back', trigger: null })
    expect(startIn('refund.take-back.by-program')).toEqual({ package: 'refund', workflow: 'take-back', trigger: 'by-program' })
    for (const wrong of ['', 'refund', '.take-back', 'refund.', 'refund.take-back.', 'a.b.c.d']) expect(startIn(wrong), wrong).toBeNull()
  })
  test('the page stands below the one from which somebody came, and strange names stay one part of the address', () => {
    expect(codeOfAgent('finance', { package: 'helpdesk', id: 'refunds' })).toBe('areas/finance/agents/helpdesk/refunds/code')
    expect(codeOfStart('finance', 'refund.refund.by-hand')).toBe('areas/finance/starts/refund.refund.by-hand/code')
    expect(codeOfTalk('finance', 'a/b?c')).toBe('areas/finance/conversations/a%2Fb%3Fc/code')
  })
  test('the link is there only where the part "programs" is on', () => {
    const area = (features: string[]) => ({ id: 'finance', roles: ['viewer'], features }) as unknown as AreaOfMe
    expect(mayUseCode(area(['programs']))).toBe(true)
    expect(mayUseCode(area(['chat']))).toBe(false)
  })
})

describe('what is chosen', () => {
  test('without anything in the address, it is the first way in cURL, for the console of this computer', () => {
    expect(chosenIn(new URLSearchParams(), false)).toEqual({ way: 'stream', language: 'curl', shell: 'sh', workflow: null })
    expect(chosenIn(new URLSearchParams(), true).shell).toBe('powershell')
  })
  test('the address says the same again, also with a workflow', () => {
    const one: Chosen = { way: 'told', language: 'csharp', shell: 'powershell', workflow: 'take-back' }
    expect(chosenIn(new URLSearchParams(queryOf(one)), false)).toEqual(one)
  })
  test('what nobody knows is the usual one: an address comes from outside', () => {
    expect(chosenIn(new URLSearchParams('way=__proto__&in=cobol&shell=cmd'), false)).toEqual({ way: 'stream', language: 'curl', shell: 'sh', workflow: null })
  })
  test('the start from which somebody came is the first one, and one that is not for programs changes nothing', () => {
    expect(factsIn('finance', facts(), 'by-till').starts.api).toEqual(['by-till', 'by-shop'])
    expect(factsIn('finance', facts(), 'by-hand').starts.api).toEqual(['by-shop', 'by-till'])
    expect(factsIn('finance', facts())).toMatchObject({ area: 'finance', starts: { api: ['by-shop', 'by-till'], manual: ['by-hand'] } })
  })
  test('the line for the key holds only its name', () => {
    expect(setLine('sh', 'NEXGILE_ACCESS_KEY')).toBe("export NEXGILE_ACCESS_KEY='…'")
    expect(setLine('powershell', 'NEXGILE_ACCESS_KEY')).toBe("$env:NEXGILE_ACCESS_KEY = '…'")
  })
})

describe('own values', () => {
  const letter = form({ words: TEXT, photo: FILE }, 'words', 'photo')
  const shape = form({ order: TEXT, photo: FILE, pages: { type: 'array', items: FILE }, letter, letters: { type: 'array', items: letter }, day: { type: 'string', format: 'date' } }, 'order', 'photo', 'letters')
  test('a field for a file is not typed: the example makes one up, and a group keeps the rest of it', () => {
    const left = withoutFiles(shape)
    expect(Object.keys(left.properties)).toEqual(['order', 'letter', 'letters', 'day'])
    expect(left.required).toEqual(['order', 'letters'])
    expect(left.properties['letter']).toEqual(form({ words: TEXT }, 'words'))
    expect(JSON.stringify(left)).not.toContain('"file"')
    // what is typed for the group goes out with the file that is made up
    const { tree, files } = treeOf(form({ letter }, 'letter'), { values: { letter: { words: 'Good day' } } })
    expect(files.map(({ field }) => field)).toEqual(['letter.photo'])
    expect(jsonOf(tree, () => 'f-1')).toEqual({ letter: { words: 'Good day', photo: 'f-1' } })
  })
  test('the fields begin with what the example says', () => {
    expect(sampleOf(form({ order: TEXT, is_new: { type: 'boolean' } }, 'order', 'is_new'))).toEqual({ order: 'Example order', is_new: 'yes' })
    expect(Object.keys(sampleOf(form({})))).toEqual([])
  })
  test('nothing can be typed where nothing goes in', () => {
    const nothing = factsIn('finance', facts({ input: form({}) }))
    expect(hasOwnValues(nothing, 'wait')).toBe(false)
    expect(hasOwnValues(nothing, 'told')).toBe(true)
    expect(hasOwnValues({ ...nothing, kind: 'agent' }, 'wait')).toBe(true)
    expect(hasOwnValues(factsIn('finance', facts({ input: form({ photo: FILE }, 'photo') })), 'wait')).toBe(false)
  })
  test('the answer to a question is typed only where it is answered', () => {
    const asks = factsIn('finance', facts({ question: { title: 'Is it sure?', to: 'role:finance-head', form: form({ note: TEXT }, 'note') } }))
    expect(formsOf(asks, 'answer').answer).toMatchObject({ properties: { note: TEXT } })
    expect(formsOf(asks, 'wait').answer).toBeNull()
  })
})

describe('the key', () => {
  test('it ends at the end of a day, and never later than the Runtime takes', () => {
    expect(endAfter(7, new Date(2027, 2, 26, 15))).toEqual(new Date(2027, 3, 2, 23, 59, 59))
    // 2027-03-01 to 2028-03-01 has 366 days
    for (const now of [new Date(2027, 2, 1, 0, 0), new Date(2028, 1, 29, 12), new Date(2026, 11, 31, 23, 59)]) {
      const end = endAfter(365, now)
      expect(end.getTime()).toBeGreaterThan(now.getTime())
      const year = new Date(now)
      year.setFullYear(year.getFullYear() + 1)
      expect(end.getTime()).toBeLessThanOrEqual(year.getTime() + 86_400_000)
    }
  })
  test('nobody gives a key more than they may do themselves', () => {
    const may = (more: Partial<Facts['may']>) => ({ makeKey: true, talk: false, startWith: null, ...more }) as Facts['may']
    const none = { api: [], manual: ['by-hand'] }
    expect(mayGive(facts({ kind: 'agent', may: may({}) }), ['talk'])).toBe(false)
    expect(mayGive(facts({ kind: 'agent', may: may({ talk: true }) }), ['talk'])).toBe(true)
    expect(mayGive(facts({ may: may({}) }), ['start'])).toBe(true)
    expect(mayGive(facts({ may: may({}), starts: none }), ['answer'])).toBe(false)
    expect(mayGive(facts({ may: may({ startWith: 'by-hand' }), starts: none }), ['answer'])).toBe(true)
  })
})
