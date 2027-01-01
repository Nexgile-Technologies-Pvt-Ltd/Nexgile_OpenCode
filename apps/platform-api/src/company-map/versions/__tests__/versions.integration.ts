/**
 * The versions of the company map (CMP-7, docs/cloud/company-map-versions.md): each approval is one, every one can be read and compared with every other one, and somebody who may not ask a source
 * learns nothing of what changed there, also not that something did.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { insertToken } from '../../../modules/api-tokens/store.ts'
import { from } from '../../__tests__/company-world.ts'
import { putDrafts } from '../../drafts.ts'
import { versionsWorld, type VersionsWorld } from './versions-world.ts'

describe('versions and what is different between them', () => {
  let m: VersionsWorld
  const at: string[] = []
  beforeAll(async () => {
    m = await versionsWorld('versions')
    await m.source('CRM')
    at.push((await m.addApproved('object/invoice', { source: from('crm', 'crm.invoices') })) && (await m.now()))
    at.push((await m.addApproved('number/turnover', { title: 'Turnover', source: from('crm') })) && (await m.now()))
    at.push(await m.alter('number/turnover', { formula: 'sum(amount) * 2' }, { note: 'As finance counts it since October' }))
    at.push(await m.alter('number/turnover', { description: 'In plain words.' }))
  }, 60_000)
  afterAll(async () => { await m?.w.close() })

  test('each approval is one, with a number, a person and a sentence, the newest first', async () => {
    const { versions, next } = await m.versions()
    expect(versions.map(({ version, isNow, made, by, note, entries, total }) => [version.number, version.at, isNow, made, by?.id, note, entries.map(({ id, title, became }) => `${id} ${title} ${became}`), total])).toEqual([
      [4, at[3], true, 'approve', m.admin.userId, null, ['turnover Turnover changed'], 1],
      [3, at[2], false, 'approve', m.admin.userId, 'As finance counts it since October', ['turnover Turnover changed'], 1],
      [2, at[1], false, 'approve', m.admin.userId, null, ['turnover Turnover new'], 1],
      [1, at[0], false, 'approve', m.admin.userId, null, ['invoice Object invoice new'], 1],
    ])
    expect(next).toBeNull()
  })

  test('the list comes in pages, and for one entry only its versions', async () => {
    const first = await m.versions('?limit=3')
    expect([first.versions.length, first.next]).toEqual([3, at[1]!])
    expect((await m.versions(`?limit=3&before=${first.next}`)).versions.map(({ version }) => version.number)).toEqual([1])
    expect((await m.versions('?entry=object/invoice')).versions.map(({ version }) => version.number)).toEqual([1])
    expect((await m.versions('?entry=number/turnover')).versions.map(({ version }) => version.number)).toEqual([4, 3, 2])
    expect((await m.versions('?entry=number/nobody')).versions).toEqual([])
  })

  test('a change of words that people read is not one of numbers', async () => {
    const words = await m.changes()
    expect([words.from?.number, words.to?.number, words.total]).toEqual([3, 4, { new: 0, changed: 1, outdated: 0, gone: 0 }])
    expect(words.entries.map(({ id, became, altersNumbers, changes }) => [id, became, altersNumbers, changes.map(({ path, before, after }) => [path.join('.'), before, after])])).toEqual([
      ['turnover', 'changed', false, [['description', 'The sum of all invoices.', 'In plain words.']]],
    ])
    const formula = await m.changes(`?to=${at[2]}`)
    expect(formula.entries.map(({ altersNumbers, changes }) => [altersNumbers, changes.map(({ path, before, after }) => [path.join('.'), before, after])])).toEqual([[true, [['formula', 'sum(amount)', 'sum(amount) * 2']]]])
  })

  test('any two can be compared, in both directions, and with the time before the first one', async () => {
    const over = await m.changes(`?from=${at[1]}&to=${at[3]}`)
    expect(over.entries.map(({ id, altersNumbers, changes }) => [id, altersNumbers, changes.map(({ path }) => path.join('.')).sort()])).toEqual([['turnover', true, ['description', 'formula']]])
    const around = await m.changes(`?from=${at[3]}&to=${at[1]}`)
    expect(around.entries[0]!.changes.find(({ path }) => path[0] === 'formula')).toMatchObject({ before: 'sum(amount) * 2', after: 'sum(amount)' })
    const first = await m.changes(`?to=${at[0]}`)
    expect([first.from, first.to?.number, first.entries.map(({ id, became }) => `${id} ${became}`)]).toEqual([null, 1, ['invoice new']])
    const all = await m.changes(`?from=2020-01-01T00:00:00.000Z`)
    expect([all.from, all.total, all.entries.map(({ id, became }) => `${id} ${became}`)]).toEqual([null, { new: 2, changed: 0, outdated: 0, gone: 0 }, ['turnover new', 'invoice new'].sort()])
    const gone = await m.changes(`?from=${at[3]}&to=2020-01-01T00:00:00.000Z`)
    expect([gone.to, gone.total]).toEqual([null, { new: 0, changed: 0, outdated: 0, gone: 2 }])
    expect((await m.changes(`?from=${at[3]}&to=${at[3]}`)).entries).toEqual([])
    expect((await m.changes('?entry=object/invoice')).entries.map(({ became }) => became)).toEqual(['new'])
  })

  test('an entry as it counted at a moment', async () => {
    const entry = await m.entryThen('number/turnover', at[1]!)
    expect([entry.content.formula, entry.state, entry.content.description]).toEqual(['sum(amount)', 'approved', 'The sum of all invoices.'])
    expect((await m.entryThen('number/turnover', new Date(Date.parse(at[3]!) - 1).toISOString())).content.formula).toBe('sum(amount) * 2')
    for (const path of [`/versions/entry?entry=number/turnover&at=${at[0]}`, `/versions/entry?entry=number/nobody&at=${at[3]}`, '/versions/entry?entry=number/turnover&at=2020-01-01T00:00:00.000Z'])
      expect([path, (await m.w.call(m.owner, 'GET', m.url(path))).status]).toEqual([path, 404])
  })

  test('several entries as they counted at a moment, each once, without the ones that did not count (USE-1)', async () => {
    const then = async (entries: string, moment: string) => { const { status, body } = await m.w.call(m.owner, 'GET', m.url(`/versions/entries?entries=${entries}&at=${moment}`)); return [status, ((body.entries ?? []) as Array<{ kind: string; id: string; content: { formula?: string } }>).map(({ kind, id, content }) => `${kind}/${id} ${content.formula ?? ''}`.trim())] }
    expect(await then('number/turnover,object/invoice,number/turnover,number/nobody', at[1]!)).toEqual([200, ['number/turnover sum(amount)', 'object/invoice']])
    expect(await then('number/turnover', at[3]!)).toEqual([200, ['number/turnover sum(amount) * 2']])
    expect([await then('number/turnover', at[0]!), await then('number/turnover', '2020-01-01T00:00:00.000Z')]).toEqual([[200, []], [200, []]])
    for (const query of ['', `at=${at[1]}`, 'entries=number/turnover', `entries=turnover&at=${at[1]}`, `entries=${Array.from({ length: 51 }, (_, n) => `number/a${n}`).join(',')}&at=${at[1]}`]) expect([query, (await m.w.call(m.owner, 'GET', m.url(`/versions/entries?${query}`))).status]).toEqual([query, 400])
    expect((await m.w.call(m.c.members.B.owner, 'GET', m.url(`/versions/entries?entries=number/turnover&at=${at[3]}`))).status).toBe(404)
  })

  test('what is asked in the wrong words is said by the name of the field', async () => {
    for (const [path, field] of [
      ['/versions?before=yesterday', 'query.before'], ['/versions?entry=turnover', 'query.entry'], ['/versions?entry=report/turnover', 'query.entry'], ['/versions?limit=0', 'query.limit'], ['/versions?limit=51', 'query.limit'],
      ['/versions/changes?from=31', 'query.from'], ['/versions/changes?after=nowhere', 'query.after'], ...[['yes', 'Turnover', 'number', 'turnover'], [true, 7, 'number', 'turnover'], [true, 'Turn\0over', 'number', 'turnover'], [true, 'Turnover', 'number'], { length: 4 }].map((place) => [`/versions/changes?after=${Buffer.from(JSON.stringify(place)).toString('base64url')}`, 'query.after'] as const), ['/versions/entry?entry=number/turnover', 'query.at'], [`/versions/entry?at=${at[0]}`, 'query.entry'], ['/uses', 'query.entries'], ['/uses?entries=', 'query.entries'], ['/uses?entries=number/a,b', 'query.entries'],
    ] as const) {
      const answer = await m.w.call(m.owner, 'GET', m.url(path))
      expect([path, answer.status, JSON.stringify(answer.body.error?.details ?? '').includes(field)]).toEqual([path, 400, true])
    }
    expect((await m.w.call(m.owner, 'GET', m.url('/versions?all=yes'))).status).toBe(400)
  })

  test('nobody of another organisation gets any of it, and a token with the scope does', async () => {
    const grace = m.c.members.B.owner
    for (const path of ['/versions', '/versions/changes', `/versions/entry?entry=number/turnover&at=${at[3]}`, '/uses?entries=number/turnover']) {
      expect([path, (await m.w.call(grace, 'GET', m.url(path))).status]).toEqual([path, 404])
      expect([path, (await m.w.call(null, 'GET', m.url(path))).status]).toEqual([path, 401])
    }
    expect((await m.w.call(grace, 'GET', m.url('/versions', m.c.orgB.id))).body).toEqual({ versions: [], next: null })
    expect((await m.w.call(grace, 'GET', m.url('/versions/changes', m.c.orgB.id))).body).toEqual({ from: null, to: null, entries: [], next: null, total: { new: 0, changed: 0, outdated: 0, gone: 0 } })
    expect((await m.w.call(grace, 'GET', m.url(`/versions/entry?entry=number/turnover&at=${at[3]}`, m.c.orgB.id))).status).toBe(404)
  })

  test('while the switch is off, none of it answers', async () => {
    const set = async (isOn: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: isOn, percent: 100 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }
    await set(false)
    try {
      for (const path of ['/versions', '/versions/changes', `/versions/entry?entry=number/turnover&at=${at[3]}`, '/uses?entries=number/turnover']) {
        const answer = await m.w.call(m.owner, 'GET', m.url(path))
        expect([path, answer.status, answer.body.error?.code]).toEqual([path, 403, 'feature_disabled'])
      }
      expect((await m.sendBack({ to: at[0]!, seen: at[3]! })).body.error?.code).toBe('feature_disabled')
    } finally {
      await set(true)
    }
  })

  test('what an answer rested on can be read again with its version, and only then', async () => {
    const { countingEntries } = await import('../../counting.ts')
    const { standingIn } = await import('../../../authz/own-roles.ts')
    const then = (moment: string) => m.inA(async (tx) => countingEntries(tx, { userId: m.editor.userId, standing: (await standingIn(tx, m.editor.userId))!, isPerson: false }, { now: m.w.clock.now, at: moment }))
    const second = await then(at[1]!)
    expect([second.version?.at, second.entries.map(({ id, content }) => [id, content.formula ?? null]).sort()]).toEqual([at[1]!, [['invoice', null], ['turnover', 'sum(amount)']]])
    expect((await then(at[2]!)).entries.find(({ id }) => id === 'turnover')?.content.formula).toBe('sum(amount) * 2')
    expect(await then('2020-01-01T00:00:00.000Z')).toEqual({ version: null, entries: [] })
  })

  test('words of a document are in no comparison for somebody who may not open it, and neither for a program of nobody', async () => {
    const file = await m.place('document', 'Handbook of the board', { private: true })
    const source = (quote: string) => ({ kind: 'document' as const, ref: 'handbook.md', quote })
    const [env, act] = [{ audit: m.w.deps.auditSink, now: m.w.deps.now }, { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }]
    const finds = [{ kind: 'word' as const, content: { id: 'rest', title: 'Rest', description: 'What is left.', source: source('All that the board keeps') } }]
    await m.inA((tx) => putDrafts(env, tx, act, { userId: m.editor.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'map-agent', finds, documents: { 'handbook.md': file }, standing: { owner: 'role:sales-lead', valid: { from: '2027-01-01', until: null } }, writer: null }))
    await m.approve('word/rest')
    await m.alter('word/rest', { description: 'What is left over.', source: source('All that the board hides') }, { by: m.owner })
    const mine = await m.changes('?entry=word/rest')
    expect(JSON.stringify(mine.entries[0]!.changes)).toContain('All that the board hides')
    for (const who of [m.editor, m.viewer]) {
      const theirs = await m.changes('?entry=word/rest', who)
      expect([theirs.entries[0]!.changes.map(({ path }) => path.join('.')), JSON.stringify(theirs).match(/board/)]).toEqual([['description'], null])
    }
    const made = new Date(m.w.clock.now)
    const { token } = await m.inA((tx) => insertToken(tx, { kind: 'service', userId: null, name: 'of nobody', scopes: ['company_map:read'], serviceRole: 'viewer', createdBy: m.owner.userId, createdAt: made, expiresAt: new Date(made.getTime() + 86_400_000) }))
    const nobody = await m.w.call(null, 'GET', m.url('/versions/changes?entry=word/rest'), undefined, { authorization: `Bearer ${token}` })
    expect([nobody.status, nobody.body.entries[0].changes.length, nobody.text.match(/board/)]).toEqual([200, 1, null])
  })
})

describe('somebody who may not ask one of the sources', () => {
  let m: VersionsWorld
  const SECRET = /wages|hr.?vault|board/i
  const at: Record<string, string> = {}
  beforeAll(async () => {
    m = await versionsWorld('hiddenv')
    await m.source('CRM')
    await m.source('HR Vault', [])
    await m.addApproved('object/customer', { source: from('crm', 'crm.customers') }, m.owner)
    at.open = await m.now()
    await m.add('object/wages', { title: 'Wages of the board', source: from('hr-vault', 'hr.wages') }, m.owner)
    const wages = await m.entry('object/wages')
    at.secret = (await m.decide('object/wages', { decision: 'approve', seen: wages.digest, revision: wages.revision, note: 'The board agreed' })).version!.at
    await m.addApproved('thing/customer', { in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'wages', key: 'number' } }, leading: 'crm', source: [from('crm'), from('hr-vault', 'hr.wages')] }, m.owner)
    at.thing = await m.now()
    at.cut = await m.alter('thing/customer', { in: { crm: { object: 'customer', key: 'number' }, 'hr-vault': { object: 'wages', key: 'customer' } } }, { by: m.owner, note: 'For the board' })
    at.both = await m.alter('object/wages', { description: 'Of all boards.' }, { by: m.owner })
    at.last = await m.alter('object/customer', { description: 'Whoever buys.' }, { by: m.owner })
  }, 60_000)
  afterAll(async () => { await m?.w.close() })

  test('sees the versions in which something changed for them, without numbers that have gaps', async () => {
    expect((await m.versions()).versions.map(({ version }) => version.number)).toEqual([6, 5, 4, 3, 2, 1])
    for (const who of [m.editor, m.viewer]) {
      const { versions } = await m.versions('', who)
      expect(versions.map(({ version, entries, total, note, isNow }) => [version.at, version.number, entries.map(({ id, became }) => `${id} ${became}`), total, note, isNow])).toEqual([
        [at.last!, null, ['customer changed'], 1, null, true], [at.thing!, null, ['customer new'], 1, null, false], [at.open!, null, ['customer new'], 1, null, false],
      ])
      expect(JSON.stringify(versions)).not.toMatch(SECRET)
    }
  })

  test('a comparison says nothing of the rest, and counts nothing of it', async () => {
    const mine = await m.changes(`?from=${at.open}`, m.editor)
    expect([mine.total, mine.entries.map(({ kind, id, became }) => `${kind}/${id} ${became}`)]).toEqual([{ new: 1, changed: 1, outdated: 0, gone: 0 }, ['thing/customer new', 'object/customer changed']])
    expect(JSON.stringify(mine)).not.toMatch(SECRET)
    // in the other source alone: for them there is no difference, and both are the same version
    const cut = await m.changes(`?from=${at.thing}&to=${at.both}`, m.editor)
    expect([cut.total, cut.entries, cut.from?.at, cut.to?.at]).toEqual([{ new: 0, changed: 0, outdated: 0, gone: 0 }, [], at.thing!, at.thing!])
    expect((await m.changes(`?from=${at.thing}&to=${at.both}`)).total).toEqual({ new: 0, changed: 2, outdated: 0, gone: 0 })
    // without a start it is what was before the last version that is one for them
    expect((await m.changes(`?to=${at.both}`, m.editor)).entries.map(({ kind, id, became }) => `${kind}/${id} ${became}`)).toEqual(['thing/customer new'])
    // the same answer as for a name that nobody has
    expect(await m.changes('?entry=object/wages', m.editor)).toEqual(await m.changes('?entry=object/wagon', m.editor))
    expect(await m.versions('?entry=object/wages', m.editor)).toEqual(await m.versions('?entry=object/wagon', m.editor))
  })

  test('an entry of before, its uses and the next page: as if it were not there', async () => {
    const both = async (path: string, who = m.editor) => {
      const answers = await Promise.all([path, path.replace('wages', 'wagon')].map((one) => m.w.call(who, 'GET', m.url(one))))
      return answers.map(({ status, text }) => [status, text.replaceAll(/"requestId":"[^"]*"/g, '')])
    }
    for (const path of [`/versions/entry?entry=object/wages&at=${at.both}`, '/uses?entries=object/wages']) {
      const [there, not] = await both(path)
      expect([path, there]).toEqual([path, not])
    }
    const thing = await m.entryThen('thing/customer', at.cut!, m.viewer)
    expect([Object.keys(thing.content.in as object), JSON.stringify(thing).match(SECRET)]).toEqual([['crm'], null])
  })

  test('a token sees what its person sees, and a service token only what needs no source', async () => {
    const token = async (kind: 'personal' | 'service', scopes: string[]) => {
      const at = new Date(m.w.clock.now)
      const { token: made } = await m.inA((tx) => insertToken(tx, { kind, userId: kind === 'personal' ? m.editor.userId : null, name: `t-${Math.random()}`, scopes: scopes as never, serviceRole: kind === 'service' ? 'viewer' : null, createdBy: m.owner.userId, createdAt: at, expiresAt: new Date(at.getTime() + 86_400_000) }))
      return (method: string, path: string, body?: unknown) => m.w.call(null, method, m.url(path), body, { authorization: `Bearer ${made}` })
    }
    const [mine, service, none] = [await token('personal', ['company_map:read']), await token('service', ['company_map:read']), await token('personal', ['org:read'])]
    expect((await mine('GET', '/versions')).body).toEqual(await m.versions('', m.editor))
    expect((await service('GET', '/versions')).body).toEqual({ versions: [], next: null })
    for (const path of ['/versions', '/versions/changes', `/versions/entry?entry=object/customer&at=${at.last}`, '/uses?entries=object/customer']) {
      const no = await none('GET', path)
      expect([path, no.status, no.text.includes('company_map:read')]).toEqual([path, 403, true])
    }
    // a token decides nothing, whoever it belongs to
    expect([401, 403]).toContain((await mine('POST', '/versions/back', { to: at.open, seen: at.last })).status)
  })

  test('the note of a version in which more changed than they see is not for them: it can be about the rest', async () => {
    const note = 'As the board wants it'
    const last = async (who = m.editor) => (await m.versions('?limit=1', who)).versions[0]!
    // one entry of a closed source changed with it
    await m.back({ to: at.both!, seen: await m.now(), note, entries: [{ kind: 'object', id: 'customer' }] }, m.admin)
    expect([(await last()).note, (await last()).total]).toEqual([note, 1])
    await m.back({ to: at.last!, seen: await m.now() }, m.admin)
    await m.back({ to: at.cut!, seen: await m.now(), note, entries: [{ kind: 'object', id: 'customer' }, { kind: 'object', id: 'wages' }] }, m.admin)
    expect([await last(), (await last(m.owner)).note, (await last(m.owner)).total]).toEqual([expect.objectContaining({ note: null, total: 1 }), note, 2])
    await m.back({ to: at.last!, seen: await m.now() }, m.admin)
    // and so with a thing of which they see one part, while the other part changed
    await m.back({ to: at.thing!, seen: await m.now(), note, entries: [{ kind: 'object', id: 'customer' }, { kind: 'thing', id: 'customer' }] }, m.admin)
    expect([await last(), (await last(m.owner)).note, (await last(m.owner)).total]).toEqual([expect.objectContaining({ note: null, total: 1 }), note, 2])
  })
})
