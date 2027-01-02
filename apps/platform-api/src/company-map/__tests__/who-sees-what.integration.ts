/**
 * Who sees what of the company map (CMP-1, docs/security/company-map.md: S1, S2, Z2). An entry that rests on a source which somebody may not ask is, for them, one that is not there: they try it here in
 * every way that there is, as somebody who may write and approve, as somebody who only reads, and with tokens. Each answer has to be the one that they would get for a name that nobody has.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapEntry } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../modules/api-tokens/store.ts'
import { companyWorld, from, WORDS, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
/** What only people who may ask `HR Vault` know. */
const SECRET = /board|wages|quorum|hr.?vault/i
/** A name that is there, and one of the same form that is not. */
const PAIRS: ReadonlyArray<readonly [string, string]> = [['board-wages', 'zzzzz-wagon'], ['board_wages', 'zzzzz_wagon'], ['board-costs', 'zzzzz-coast'], ['board_costs', 'zzzzz_coast'], ['board-thing', 'zzzzz-think'], ['hr-vault', 'hz-vaulz'], ['role:board-secretary', 'role:zzzzz-secretary'], ['Boardroom', 'Zzzzzroom'], ['quorum', 'quzzum'], ['Wages of the board', 'Wagon of the zzzzz'], ['wages-of-the-board', 'wagon-of-the-zzzzz']]
const unknown = (text: string): string => PAIRS.reduce((now, [there, not]) => now.replaceAll(there, not), text)

let hidden: CompanyMapEntry
let decision: string
beforeAll(async () => {
  m = await companyWorld('sees')
  await m.source('CRM')
  await m.source('HR Vault', [])
  await m.give(m.editor, ['company_map.approve'])
  await m.addApproved('object/customer', { source: from('crm', 'crm.customers') }, m.owner)
  await m.add('object/invoice', { source: from('crm', 'crm.invoices') }, m.owner)
  const secret = { source: from('hr-vault', 'hr.board_wages'), owner: 'role:board-secretary', questions: { connection: 'hr-vault', also: ['quorum'], rows: [{ who: 'role:sales', all: true }] } }
  await m.add('object/board-wages', { ...secret, title: 'Wages of the board' }, m.owner)
  await m.decide('object/board-wages', { decision: 'area', revision: 1, area: 'Boardroom' }, m.owner)
  await m.decide('object/board-wages', { decision: 'approve', seen: (await m.entry('object/board-wages')).digest, revision: 1, note: 'The board agreed' })
  // drafts about it, and entries that only name it
  await m.add('object/board-people', secret, m.owner)
  await m.addApproved('link/board-link', { from: { object: 'board-wages', fields: ['number'] }, to: { object: 'customer', fields: ['number'] }, source: from('crm') }, m.owner)
  await m.addApproved('number/board-costs', { object: 'board-wages', source: from('crm') }, m.owner)
  await m.addApproved('example/board-question', { query: 'SELECT count() FROM board_wages', source: { kind: 'person', ref: 'The board' } }, m.owner)
  await m.addApproved('thing/board-thing', { in: { 'hr-vault': { object: 'board-wages', key: 'number' } }, leading: 'hr-vault', source: from('hr-vault') }, m.owner)
  await m.addApproved('word/board-word', { stands_for: { thing: 'board-thing' }, source: { kind: 'person', ref: 'The board' } }, m.owner)
  await m.addApproved('word/board-sum', { stands_for: { number: 'board-costs' }, source: { kind: 'person', ref: 'The board' } }, m.owner)
  // and one that both sides know a part of
  await m.addApproved('thing/customer', { in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'board-wages', key: 'number' } }, leading: 'hr-vault', leads: { name: 'crm', pay: 'hr-vault' }, source: [from('crm'), from('hr-vault', 'hr.board_wages')] }, m.owner)
  await m.add('number/own', { object: 'customer', source: from('crm') }, m.editor)
  hidden = await m.entry('object/board-wages')
  decision = hidden.history[0]!.id
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

type Attempt = readonly [name: string, method: string, path: string, body?: unknown]
/** Everything that names something hidden. */
const attempts = (): Attempt[] => {
  const key = '/entries/object/board-wages'
  const { digest: seen, revision } = hidden
  const own = (content: Record<string, unknown>, kind: keyof typeof WORDS = 'number') => ({ kind, content: { ...WORDS[kind]('mine'), object: kind === 'number' ? 'customer' : undefined, id: 'mine', ...content } })
  const create = (name: string, body: unknown): Attempt => [name, 'POST', '/entries', body]
  return [
    ['read it', 'GET', key],
    ['its history', 'GET', `${key}/history`],
    ['its history before a decision about it', 'GET', `${key}/history?before=${decision}`],
    ['the history of a number over it', 'GET', '/entries/number/board-costs/history'],
    ['a number over it', 'GET', '/entries/number/board-costs'],
    ['a thing that is only there', 'GET', '/entries/thing/board-thing'],
    ['change it', 'PUT', key, { revision, content: { title: 'Mine' } }],
    ['approve it', 'POST', key, { decision: 'approve', seen, revision }],
    ['reject it', 'POST', key, { decision: 'reject', revision, note: 'no', means: 'out' }],
    ['give it away', 'POST', key, { decision: 'give', revision, owner: 'role:me' }],
    ['give it to nobody', 'POST', key, { decision: 'give', revision, owner: 'person:nobody' }],
    ['move it', 'POST', key, { decision: 'area', revision, area: 'Mine' }],
    ['take a find', 'POST', key, { decision: 'take', revision, proposal: seen }],
    ['turn a find down', 'POST', key, { decision: 'turn_down', revision, proposal: seen }],
    ['stop it', 'POST', key, { decision: 'stop', revision, note: 'no' }],
    ['take it out', 'POST', key, { decision: 'take_out', revision }],
    ['bring it back', 'POST', key, { decision: 'bring_back', revision }],
    ['try it', 'POST', `${key}/try`, { revision }],
    ['approve it with others', 'POST', '/decisions', { decision: 'approve', entries: [{ kind: 'object', id: 'board-wages', seen, revision }] }],
    ['take it out with others', 'POST', '/decisions', { decision: 'take_out', entries: [{ kind: 'object', id: 'board-wages', revision }, { kind: 'number', id: 'board-costs', revision: 1 }] }],
    create('a link to it', own({ from: { object: 'customer', fields: ['number'] }, to: { object: 'board-wages', fields: ['number'] } }, 'link')),
    create('a number over it', own({ object: 'board-wages' })),
    create('a word for it', own({ stands_for: { thing: 'board-thing' } }, 'word')),
    create('a word for a number over it', own({ stands_for: { number: 'board-costs' } }, 'word')),
    create('a thing with it', own({ in: { crm: { object: 'board-wages', key: 'number' } }, leading: 'crm' }, 'thing')),
    create('a thing with a part of its source', own({ in: { crm: { object: 'customer', key: 'number' }, other: { source: 'hr-vault', object: 'customer', key: 'amount' } } }, 'thing')),
    create('a question to it', own({ query: 'SELECT count() FROM board_wages' }, 'example')),
    create('a question to both', own({ query: 'SELECT count() FROM customer JOIN board_wages ON customer.number = board_wages.number' }, 'example')),
    create('a question for a number over it', own({ query: 'SELECT board_costs FROM customer' }, 'example')),
    create('an object from there', own({ source: from('hr-vault') }, 'object')),
    create('an object that is asked there', own({ questions: { connection: 'hr-vault', rows: [] } }, 'object')),
    create('a read from there', own({ connection: 'hr-vault', object: 'customer' }, 'read')),
    create('a source beside an open one', own({ source: [from('crm'), from('hr-vault')] })),
    ['name it in an entry of their own', 'PUT', '/entries/number/own', { revision: 1, content: { title: 'Mine', object: 'board-wages' } }],
    ['name its source in an entry of their own', 'PUT', '/entries/number/own', { revision: 1, content: { title: 'Mine', object: 'customer', source: from('hr-vault') } }],
    ['try a text that names it', 'POST', '/try', own({ object: 'board-wages' })],
    ['try a text from there', 'POST', '/try', own({ source: from('hr-vault') }, 'object')],
    ['try a question to it', 'POST', '/try', own({ query: 'SELECT count() FROM board_wages' }, 'example')],
    ['drafts from there', 'POST', '/drafts', { from: 'from-sql', entries: [{ kind: 'object', content: { title: 'x', source: from('hr-vault') } }] }],
    ['drafts that name it', 'POST', '/drafts', { from: 'from-sql', entries: [{ kind: 'number', content: { title: 'x', object: 'board-wages', source: from('crm') } }] }],
    ['compare drafts from there', 'POST', '/drafts/compare', { from: 'from-sql', entries: [{ kind: 'object', content: { title: 'x', id: 'board-wages', source: from('hr-vault') } }] }],
    ['compare a draft with a name like its own', 'POST', '/drafts/compare', { from: 'from-sql', entries: [{ kind: 'object', content: { title: 'Wages of the board', source: from('crm') } }] }],
    ['filter by its source', 'GET', '?state=all&source=database%20hr-vault'],
    ['filter by its owner', 'GET', '?state=all&owner=role:board-secretary'],
    ['filter by its area', 'GET', '?state=all&area=Boardroom'],
    ['search for a word of it', 'GET', '?state=all&search=quorum'],
    ['search for its name', 'GET', '?state=all&search=Wages%20of%20the%20board'],
  ]
}

const without = (text: string): string => text.replace(/"requestId":"[^"]*"/, '').replace(/"(updatedAt|at)":"[^"]*"/g, '')

describe('somebody who may write and approve, but not ask the source', () => {
  /** Everything that names something hidden, and the same for what nobody has: where the two answers differ, and what they tell. */
  async function differences(all: readonly Attempt[], who: Person, orgId?: string): Promise<unknown[]> {
    const differ: unknown[] = []
    for (const [name, method, path, body] of all) {
      const there = await m.w.call(who, method, m.url(path, orgId), body)
      const not = await m.w.call(who, method, m.url(unknown(path), orgId), body && JSON.parse(unknown(JSON.stringify(body))))
      if (there.status === 500 || there.status !== not.status || unknown(without(there.text)) !== without(not.text)) differ.push([name, there.status, there.text.slice(0, 300), not.status, not.text.slice(0, 300)])
      // and nothing that they did not say themselves
      const told = [path, JSON.stringify(body ?? '')].join(' ')
      for (const word of there.text.match(new RegExp(SECRET, 'gi')) ?? []) if (!told.toLowerCase().includes(word.toLowerCase())) differ.push([name, 'tells', word])
    }
    return differ
  }

  test('gets for everything that is hidden the answer that they get for what nobody has', async () => {
    expect(await differences(attempts(), m.editor)).toEqual([])
    expect(attempts().length).toBeGreaterThanOrEqual(40)
    // nothing of it happened
    expect(await m.entry('object/board-wages')).toEqual(hidden)
  }, 30_000)

  test('and somebody of another organisation in their own map too, where they may do everything', async () => {
    // without those that write something new: in a map of their own everybody may write these words
    const names = attempts().filter(([, , path]) => !['/entries', '/drafts'].includes(path))
    expect(names.length).toBeGreaterThan(25)
    expect(await differences(names, m.c.members.B.owner, m.c.orgB.id)).toEqual([])
    expect(await m.entry('object/board-wages')).toEqual(hidden)
  }, 30_000)

  test('finds nothing of it in a list, a count or a part of something that they may see', async () => {
    for (const query of ['?state=all', '', '?state=removed', '?state=approved', '?state=all&source=database%20crm']) {
      const answer = await m.w.call(m.editor, 'GET', m.url(query))
      expect([query, answer.status, answer.text.match(SECRET)]).toEqual([query, 200, null])
    }
    const list = await m.list('?state=all', m.editor)
    expect(list.entries.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['number/own', 'object/customer', 'object/invoice', 'thing/customer'])
    expect([list.total, list.states.approved + list.states.draft, list.facets.kinds.reduce((sum, { count }) => sum + count, 0)]).toEqual([4, 4, 4])
    const answer = await m.w.call(m.editor, 'GET', m.url('/entries/thing/customer'))
    const thing = CompanyMapEntry.parse(answer.body)
    expect([answer.text.match(SECRET), thing.more, Object.keys(thing.content.in as object), thing.content.leading, thing.content.leads, thing.sources, thing.may, thing.blocks]).toEqual(
      [null, true, ['crm'], undefined, { name: 'crm' }, ['database crm'], { write: false, approve: false }, ['nothing_to_approve']])
    for (const body of [{ decision: 'take_out', revision: thing.revision }, { decision: 'give', revision: thing.revision, owner: 'role:me' }, { decision: 'area', revision: thing.revision, area: 'x' }, { decision: 'stop', revision: thing.revision, note: 'x' }]) {
      const no = await m.w.call(m.editor, 'POST', m.url('/entries/thing/customer'), body)
      expect([body.decision, no.status, no.body.error.details.reason, no.text.match(SECRET)]).toEqual([body.decision, 409, 'more', null])
    }
    // one that waits: they are told why they do not decide, and nothing of the part
    await m.add('thing/partner', { in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'board-wages', key: 'number' } }, leading: 'crm', source: [from('crm'), from('hr-vault', 'hr.board_wages')] }, m.owner)
    const waits = await m.w.call(m.editor, 'GET', m.url('/entries/thing/partner'))
    const { blocks, digest: seen, revision } = CompanyMapEntry.parse(waits.body)
    expect([blocks, waits.text.match(SECRET)]).toEqual([['more'], null])
    const no = await m.w.call(m.editor, 'POST', m.url('/entries/thing/partner'), { decision: 'approve', seen, revision, note: '' })
    expect([no.status, no.body.error.details.reason, no.text.match(SECRET)]).toEqual([409, 'more', null])
    await m.decide('thing/partner', { decision: 'take_out', revision, note: '' }, m.owner)
  })

  test('a name that is taken by something hidden is given with a number behind it, and nothing is said', async () => {
    const answer = await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'object', content: { ...WORDS.object('x'), id: 'board-people', source: from('crm') } })
    expect([answer.status, answer.body.entry.id, answer.body.entry.counts]).toEqual([201, 'board-people-2', false])
    // the same is said before somebody takes drafts over
    const compared = await m.w.call(m.editor, 'POST', m.url('/drafts/compare'), { from: 'from-sql', entries: [{ kind: 'object', content: { title: 'x', id: 'board-wages', source: from('crm', 'x') } }] })
    expect(compared.body.entries).toEqual([{ kind: 'object', id: 'board-wages-2', at: 0, title: 'x', becomes: 'added', state: null, changes: [], brings: [] }])
    await m.decide('object/board-people-2', { decision: 'take_out', revision: 1, note: '' }, m.editor)
  })
})

describe('everybody else', () => {
  const token = async (kind: 'personal' | 'service', userId: string, scopes: string[], role: 'admin' | 'editor' | 'viewer' | null) => {
    const at = new Date(m.w.clock.now)
    const { token: made } = await m.inA((tx) => insertToken(tx, { kind, userId: kind === 'personal' ? userId : null, name: `t-${Math.random()}`, scopes: scopes as never, serviceRole: role, createdBy: m.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))
    return (method: string, path: string, body?: unknown) => m.w.call(null, method, m.url(path), body, { authorization: `Bearer ${made}` })
  }

  test('somebody who only reads has what counts about the sources that they may ask, and is not told of drafts', async () => {
    const list = await m.list('?state=all', m.viewer)
    expect([list.entries.map(({ kind, id }) => `${kind}/${id}`), list.total, list.states, list.may]).toEqual([['thing/customer', 'object/customer'], 2, { draft: 0, tested: 0, approved: 2, outdated: 0, removed: 0 }, { write: false, approve: false }])
    for (const path of ['/entries/object/invoice', '/entries/object/invoice/history', '/entries/number/own', '/entries/object/board-wages']) expect([path, (await m.w.call(m.viewer, 'GET', m.url(path))).status]).toEqual([path, 404])
    const answer = await m.w.call(m.viewer, 'GET', m.url('/entries/thing/customer'))
    // they are not told that there is more
    expect([answer.text.match(SECRET), answer.body.more, answer.body.blocks]).toEqual([null, false, ['no_right', 'nothing_to_approve']])
    for (const [, method, path, body] of attempts().filter(([, way]) => way !== 'GET')) {
      const no = await m.w.call(m.viewer, method, m.url(path), body)
      expect([path, no.status, no.text.match(/Wages|quorum/)]).toEqual([path, 403, null])
    }
  })

  test('a token of somebody who writes gets what counts and never a draft, and decides nothing', async () => {
    const call = await token('personal', m.owner.userId, ['org:read', 'company_map:read', 'company_map:write'], null)
    const list = (await call('GET', '?state=all')).body
    expect([list.states.draft, list.may, list.approvedByYou]).toEqual([0, { write: false, approve: false }, { total: 0, keys: [] }])
    expect((await call('GET', '/entries/object/invoice')).status).toBe(404)
    // the owner may ask every source
    expect((await call('GET', '/entries/object/board-wages')).status).toBe(200)
    for (const [, method, path, body] of attempts()) {
      if (method === 'GET' || path === '/drafts' || path === '/try') continue
      const no = await call(method, path, body)
      expect([path, [401, 403].includes(no.status)]).toEqual([path, true])
    }
    const draft = await call('POST', '/drafts', { from: 'from-sql', entries: [{ kind: 'number', content: { title: 'From a token', id: 'from-token', object: 'customer', source: from('crm', 'customers') } }] })
    expect([draft.status, draft.body]).toEqual([200, expect.objectContaining({ added: 1 })])
    // whoever's token it is counts as the writer: they could have chosen the words
    expect((await m.entry('number/from-token', m.owner)).blocks).toContain('you_wrote')
    expect((await m.entry('number/from-token', m.admin)).blocks).not.toContain('you_wrote')
  })

  test('a token that may only read cannot put drafts in, and one of a service asks only what is open for everybody', async () => {
    const reads = await token('personal', m.owner.userId, ['org:read', 'company_map:read'], null)
    expect((await reads('POST', '/drafts', { from: 'from-sql', entries: [{ kind: 'object', content: { title: 'x', source: from('crm') } }] })).status).toBe(403)
    const service = await token('service', m.owner.userId, ['org:read', 'company_map:read', 'company_map:write'], 'editor')
    const list = await service('GET', '?state=all')
    expect([list.status, list.text.match(SECRET), list.body.entries.map(({ id }: { id: string }) => id)]).toEqual([200, null, ['customer', 'customer']])
    expect((await service('GET', '/entries/object/board-wages')).status).toBe(404)
  })

  test('a version is named by its moment: that something hidden was approved, and how often, is not told', async () => {
    const seen = async (who: typeof m.viewer) => [(await m.list('', who)).version, (await m.entry('object/customer', who)).history.map(({ version }) => version)]
    const before = [await seen(m.viewer), await seen(m.editor)]
    for (const [version] of before) expect(version).toEqual({ at: expect.any(String), number: null })
    const all = (await m.list()).version!
    for (const id of ['board-wages', 'board-people']) {
      await m.approve(`object/${id}`).catch(() => {})
      await m.decide(`object/${id}`, { decision: 'stop', revision: (await m.entry(`object/${id}`)).revision, note: 'Wrong' })
      await m.approve(`object/${id}`)
    }
    const after = (await m.list()).version!
    expect(after.number! - all.number!).toBeGreaterThan(3)
    expect([await seen(m.viewer), await seen(m.editor)]).toEqual(before)
    // what they may see makes a new one for them too, with the moment that everybody has
    await m.decide('object/customer', { decision: 'stop', revision: (await m.entry('object/customer')).revision, note: 'Wrong' })
    const { version } = await m.approve('object/customer')
    expect([(await m.list('', m.viewer)).version, (await m.list('', m.editor)).version, (await m.list()).version]).toEqual([{ at: version!.at, number: null }, { at: version!.at, number: null }, version])
    expect((await m.entry('object/customer', m.viewer)).history[0]!.version).toEqual({ at: version!.at, number: null })
  })

  test('the list of sources counts for each of them only the entries that they see', async () => {
    const sources = async (who: typeof m.viewer) => Object.fromEntries(((await m.w.call(who, 'GET', m.url('/sources'))).body.items as Array<{ key: string; entries: number }>).map(({ key, entries }) => [key, entries]))
    const listed = async (who: typeof m.viewer, key: string) => (await m.list(`?state=all&source=${encodeURIComponent(`database ${key}`)}`, who)).total
    expect(await sources(m.owner)).toEqual({ crm: await listed(m.owner, 'crm'), 'hr-vault': await listed(m.owner, 'hr-vault') })
    for (const who of [m.editor, m.viewer]) expect(await sources(who)).toEqual({ crm: await listed(who, 'crm') })
    expect(await listed(m.viewer, 'crm')).toBeLessThan(await listed(m.editor, 'crm'))
    expect(await listed(m.editor, 'crm')).toBeLessThan(await listed(m.owner, 'crm'))
  })

  test('another organisation has a map of its own, and the switch closes every door', async () => {
    const other = m.c.members.B.owner
    expect((await m.w.call(other, 'GET', m.url())).status).toBe(404)
    expect((await m.w.call(other, 'GET', m.url('', m.c.orgB.id))).body.total).toBe(0)
    await m.w.t.admin`update feature_flags set rules = ${{ enabled: false, percent: 0 }} where key = 'cloud.company_map'`
    await m.w.deps.flags.refresh()
    for (const [, method, path, body] of [...attempts(), ['events', 'GET', '/events'], ['settings', 'PATCH', '', { peopleForFinal: 1 }]] as Attempt[]) {
      const no = await m.w.call(m.owner, method, m.url(path), body)
      expect([path, no.status, no.body.error?.code]).toEqual([path, no.status === 404 ? 404 : 403, no.status === 404 ? 'not_found' : 'feature_disabled'])
    }
    await m.w.t.admin`update feature_flags set rules = ${{ enabled: true, percent: 100 }} where key = 'cloud.company_map'`
    await m.w.deps.flags.refresh()
  })
})

test('whoever gets a source sees its entries at once, and whoever loses it does not any more', async () => {
  await m.openFor('hr-vault', [m.viewer])
  expect((await m.list('?state=all', m.viewer)).entries.map(({ id }) => id)).toContain('board-wages')
  expect((await m.entry('thing/customer', m.viewer)).content.leading).toBe('hr-vault')
  await m.openFor('hr-vault', [])
  expect((await m.list('?state=all', m.viewer)).entries.map(({ id }) => id)).toEqual(['customer', 'customer'])
})
