/**
 * What somebody may not see is not there: not in an answer, and not in the difference between two answers (docs/security/company-map.md: S1, S6). Everything of the company map that can be read is read twice
 * by people who see only a part of it, and in between others write, approve, change, stop and take out what is not for them. Each answer has to be the same as before, to the letter.
 *
 * The addresses come from the list of all routes, with what each may be asked. So a new one is tried here from its first day, and one that needs a value that nobody has written down below says so.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, from, keyOf, WORDS, type CompanyWorld } from './company-world.ts'

/** Where else in the product the map, its words or its counts stand. */
const BESIDE = ['/home', '/activity', '/data-connections', '/data-pages', '/data-people', '/data-places', '/studio/company-map/projects']
/** It stays open and tells what happens as it happens: `events.integration.ts`. */
const STREAMS = ['/company-map/events']

interface Shape { def: { type: string; innerType?: Shape; in?: Shape; entries?: Record<string, string>; values?: unknown[]; shape?: Record<string, Shape> }; safeParse(value: unknown): { success: boolean } }
const inner = (shape: Shape): Shape => (shape.def.innerType ? inner(shape.def.innerType) : shape.def.type === 'pipe' && shape.def.in?.def.type === 'object' ? inner(shape.def.in) : shape)

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('unchanged')
  await m.source('CRM')
  await m.source('HR Vault', [])
  const said = { stands_for: undefined, source: { kind: 'person', ref: 'The sales team' } }
  await m.addApproved('object/customer', { title: 'Customer', source: from('crm', 'crm.customers') }, m.owner)
  await m.addApproved('object/invoice', { title: 'Invoice', source: from('crm', 'crm.invoices') }, m.owner)
  await m.addApproved('number/turnover', { title: 'Turnover', object: 'invoice', source: from('crm') }, m.owner)
  await m.addApproved('word/quiet', { title: 'Quiet customer', ...said }, m.owner)
  // it is approved, and only the people who write know of the change that waits beside it
  await m.addApproved('word/credit', { title: 'Credit limit', ...said }, m.owner)
  // one of which both sides know a part
  await m.addApproved('object/wages', { title: 'Wages', source: from('hr-vault', 'hr.wages'), questions: { connection: 'hr-vault', rows: [{ who: 'role:sales', all: true }] } }, m.owner)
  await m.addApproved('thing/customer', { title: 'Customer', in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'wages', key: 'number' } }, leading: 'crm', source: from('crm') }, m.owner)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const WORDS_ASKED = ['hidden', 'hidden sum', 'customer', 'credit limit', 'wages']
const HIDDEN = ['word/hidden-word', 'object/hidden-object', 'number/hidden-number', 'object/wages']

/** Everything that this person can ask about what they see, and about what they do not. */
async function addressesOf(who: Person): Promise<string[]> {
  const names = [...(await m.list('?limit=100', who)).entries.map(({ kind, id }) => `${kind}/${id}`), ...HIDDEN]
  const { versions } = (await m.w.call(who, 'GET', m.url('/versions'))).body as { versions: Array<{ version: { at: string } }> }
  const times = versions.slice(0, 3).map(({ version }) => version.at)
  expect(times.length).toBeGreaterThan(1)
  const ids = (kind: string) => names.filter((name) => name.startsWith(`${kind}/`)).map((name) => keyOf(name).id)
  const all = [...names, names.join(',')]
  const asked: Record<string, readonly string[]> = {
    words: WORDS_ASKED, word: WORDS_ASKED, query: WORDS_ASKED, search: WORDS_ASKED, q: WORDS_ASKED, entry: names, entries: all, of: all, numberId: ids('number'), at: times, from: times, to: times, before: times,
    source: ['crm', 'hr-vault', 'database crm', 'database hr-vault', 'person The sales team'], owner: ['role:finance-lead', 'role:finance-head', 'none'], area: ['none', 'Boardroom'], schema: ['crm', 'hr'], name: ['customers', 'wages'], limit: ['1', '50'],
  }
  const found = new Set<string>()
  const unknown: string[] = []
  for (const { method, path, query } of Object.values(ROUTES) as Array<{ method: string; path: string; query?: Shape }>) {
    const rest = path.replace('/api/v1/orgs/:orgId', '')
    if (method !== 'GET' || rest === path || STREAMS.includes(rest) || !(rest.startsWith('/company-map') || BESIDE.includes(rest))) continue
    const at = path.replace(':orgId', m.c.orgA.id)
    const filled = at.includes(':kind/:entryId') ? names.map((name) => at.replace(':kind/:entryId', name))
      : at.includes('/things/:entryId') ? ids('thing').map((id) => at.replace(':entryId', id))
      : at.includes('/matches/:entryId') ? ['hidden-match'].map((id) => at.replace(':entryId', id))
      : at.includes(':numberId') ? ids('number').map((id) => at.replace(':numberId', id))
      : at.includes(':source') ? ['crm', 'hr-vault', 'no-vault'].map((key) => at.replace(':source', key))
      // what a person makes for themselves: nobody has made one here
      : [at.replace(/:(?:runId|wrongId|watchId)/, crypto.randomUUID())]
    const shape = Object.entries(query ? (inner(query).def.shape ?? {}) : {})
    // a number is asked for days, and a version for its moment
    const days: Record<string, readonly string[]> = rest.endsWith('/value') ? { from: ['2026-12-01'], to: ['2026-12-31'] } : {}
    const valuesOf = (key: string, one: Shape): readonly string[] => { const { entries } = inner(one).def; return entries ? Object.values(entries) : (days[key] ?? asked[key] ?? []) }
    const needed = shape.filter(([, one]) => !one.safeParse(undefined).success)
    const open = shape.filter(([, one]) => one.safeParse(undefined).success)
    let base = ['']
    for (const [key, one] of needed) {
      if (valuesOf(key, one).length === 0) unknown.push(`${rest}?${key}`)
      base = base.flatMap((before) => valuesOf(key, one).map((value) => `${before}&${key}=${encodeURIComponent(value)}`))
    }
    for (const address of filled) {
      if (address.includes('/:')) unknown.push(rest)
      for (const before of base) for (const more of ['', ...(base.length > 40 ? [] : open.flatMap(([key, one]) => valuesOf(key, one).map((value) => `&${key}=${encodeURIComponent(value)}`)))]) {
        const asks = `${before}${more}`.slice(1)
        found.add(asks ? `${address}?${asks}` : address)
      }
    }
    if (rest === '/company-map/versions/changes') for (const first of times) for (const last of times) for (const name of names) found.add(`${at}?from=${encodeURIComponent(first)}&to=${encodeURIComponent(last)}&entry=${encodeURIComponent(name)}`)
  }
  // a repository is no part of this world: the folder of a model is read with the rights of its own test
  expect(unknown.filter((one) => one !== '/company-map/models/folder?repositoryId')).toEqual([])
  return [...found]
}

const read = async (who: Person, addresses: readonly string[]): Promise<Map<string, string>> => {
  // how often a person may ask in a minute is no part of this
  m.w.clock.now += 61_000
  const answers = new Map<string, string>()
  for (const address of addresses) {
    const { status, text } = await m.w.call(who, 'GET', address)
    answers.set(address, `${status} ${text.replace(/"requestId":"[^"]*"/g, '')}`)
  }
  return answers
}
/** Where two answers begin to be different. */
function firstDifference(was: string, is: string): string {
  let at = 0
  while (was[at] === is[at]) at++
  return [was, is].map((text) => text.slice(Math.max(0, at - 60), at + 120)).join('\n  now ')
}
/** What is another answer now than before. */
async function changed(who: Person, work: () => Promise<unknown>): Promise<{ differs: string[]; answered: number }> {
  const addresses = await addressesOf(who)
  const before = await read(who, addresses)
  expect([...(await read(who, addresses))].filter(([address, answer]) => before.get(address) !== answer).map(([address]) => address)).toEqual([])
  await work()
  const after = await read(who, addresses)
  return { differs: addresses.filter((address) => before.get(address) !== after.get(address)).map((address) => `${address.split(m.c.orgA.id)[1]}\n  was ${firstDifference(before.get(address)!, after.get(address)!)}`), answered: [...before.values()].filter((answer) => answer.startsWith('200 ')).length }
}

/** A program writes it: no person did, so how many of these were right is counted too. */
async function drafted(key: string, content: Record<string, unknown>): Promise<void> {
  const { kind, id } = keyOf(key)
  const { status, body } = await m.w.call(m.owner, 'POST', m.url('/drafts'), { from: 'from-sql', owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null }, entries: [{ kind, content: { ...WORDS[kind](id), id, ...content } }] })
  expect([status, body]).toEqual([200, expect.objectContaining({ added: 1 })])
}

describe('somebody reads everything twice, and in between others work on what is not for them', () => {
  test('who may only look notices nothing of a draft, of a change that waits, and of what becomes of them', async () => {
    const { differs, answered } = await changed(m.viewer, async () => {
      await drafted('word/hidden-word', { title: 'Hidden word', stands_for: undefined, source: { kind: 'person', ref: 'Somebody' } })
      await m.add('object/hidden-object', { title: 'Hidden object', source: from('crm', 'crm.customers') }, m.owner)
      const { revision, content } = await m.entry('word/credit', m.owner)
      const { status } = await m.w.call(m.owner, 'PUT', m.url('/entries/word/credit'), { revision, content: { ...content, description: 'Hidden words.' } })
      expect(status).toBe(200)
      const now = await m.entry('word/hidden-word')
      await m.decide('word/hidden-word', { decision: 'reject', revision: now.revision, means: 'out', note: 'Nobody says so' })
    })
    expect(differs).toEqual([])
    expect(answered).toBeGreaterThan(50)
  }, 180_000)

  test.each(['viewer', 'editor'] as const)('an entry over a source that is closed for the %s is written, approved, changed, stopped and taken out', async (name) => {
    const who = m[name]
    const id = `hidden-${name}`
    const { differs, answered } = await changed(who, async () => {
      const closed = { table: `hr.${name}`, source: from('hr-vault', `hr.${name}`), questions: { connection: 'hr-vault', rows: [{ who: 'role:sales', all: true }] } }
      await drafted(`object/${id}`, { title: 'Hidden object', ...closed })
      await m.approve(`object/${id}`)
      await m.addApproved(`number/${id}`, { title: 'Hidden sum', object: id, source: from('hr-vault') }, m.owner)
      await m.addApproved(`word/${id}`, { title: 'Hidden word', stands_for: { number: id }, source: { kind: 'person', ref: 'The board' } }, m.owner)
      const { revision, content } = await m.entry(`object/${id}`, m.owner)
      expect((await m.w.call(m.owner, 'PUT', m.url(`/entries/object/${id}`), { revision, content: { ...content, description: 'Hidden words.' } })).status).toBe(200)
      await m.decide(`word/${id}`, { decision: 'stop', revision: (await m.entry(`word/${id}`)).revision, note: 'Not any more' })
      await m.decide(`number/${id}`, { decision: 'take_out', revision: (await m.entry(`number/${id}`)).revision })
    })
    expect(differs).toEqual([])
    expect(answered).toBeGreaterThan(50)
  }, 180_000)
})
