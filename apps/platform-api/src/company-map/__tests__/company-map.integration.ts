/** One entry of the company map from a draft to a text that counts, and back (CMP-1): what it says, who decides, what is refused, and what the audit log has of it. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { BIDI_CONTROLS_MESSAGE, COMPANY_MAP_OWNER_GONE, CompanyMapDecidedMany, CompanyMapEntry, CompanyMapHistory, CompanyMapTried, type CompanyMapDecide } from '@nexgile/platform-client'
import { uniqueEmail, type Person } from '../../../test/helpers/two-orgs.ts'
import { companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('cmap')
  await m.source('CRM')
  for (const key of ['object/invoice', 'object/customer', 'read/get-invoice']) await m.addApproved(key, { source: from('crm', 'sales.it') })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const seenOf = ({ digest, revision }: { digest: string; revision: number }) => ({ seen: digest, revision })
const auditOf = async (action: string) => (await m.w.t.admin`select details, actor_id from audit_events where org_id = ${m.c.orgA.id} and action = ${action} order by occurred_at desc, id desc limit 1`)[0] as { details: Record<string, unknown>; actor_id: string } | undefined
/** The number of the version, for whoever may ask every source. */
const version = async () => (await m.list()).version!.number!

describe('from a draft to what counts', () => {
  test('a draft is for people who write or approve; once somebody else has approved it everybody has it', async () => {
    const draft = await m.add('number/net-sales', { source: from('crm'), also: ['turnover', 'revenue'] })
    expect([draft.state, draft.counts, draft.blocks, draft.sources, draft.risk, draft.alone, draft.problems]).toEqual(['draft', false, ['no_right', 'you_wrote'], ['database crm'], 'high', 'money', []])
    expect([draft.ownerPerson?.id, draft.owner]).toEqual([m.editor.userId, `person:${m.editor.userId}`])
    const unseen = await m.w.call(m.viewer, 'GET', m.url('/entries/number/net-sales'))
    const unknown = await m.w.call(m.viewer, 'GET', m.url('/entries/number/nothing'))
    expect([unseen.status, unseen.body.error.message]).toEqual([404, unknown.body.error.message])
    expect((await m.list('?state=all', m.viewer)).entries.map(({ id }) => id).sort()).toEqual(['customer', 'get-invoice', 'invoice'])

    const before = await version()
    const { entry, version: made } = await m.approve('number/net-sales')
    expect([entry.state, entry.counts, made!.number, entry.approved?.by?.id, entry.blocks]).toEqual(['approved', true, before + 1, m.admin.userId, ['nothing_to_approve']])
    const read = await m.entry('number/net-sales', m.viewer)
    expect([read.state, read.content.title, read.may, read.more, read.names.map(({ id, state }) => [id, state])]).toEqual(['approved', 'Number net-sales', { write: false, approve: false }, false, [['invoice', 'approved']]])
    expect(read.history.map(({ decision }) => decision)).toEqual(['approve'])
    expect(await auditOf('company_map.entry_approved')).toMatchObject({ actor_id: m.admin.userId, details: { entry: 'number/net-sales', digest: draft.digest, version: made!.number, people: 1, needed: 1, together: 1 } })
  })

  test('a change waits beside what counts until somebody else has approved it', async () => {
    const now = await m.entry('number/net-sales')
    const answer = await m.w.call(m.editor, 'PUT', m.url('/entries/number/net-sales'), { revision: now.revision, content: { ...now.content, description: 'Without what was sent back.' }, note: 'Finance says so' })
    expect([answer.status, answer.body.version]).toEqual([200, null])
    const changed = CompanyMapEntry.parse(answer.body.entry)
    expect([changed.state, changed.counts, changed.rejectMeans, changed.approved?.changes.map(({ path }) => path), changed.origins.length]).toEqual(['draft', true, 'back', [['description']], 1])
    expect((await m.entry('number/net-sales', m.viewer)).content.description).toBe('The sum of all invoices.')
    // the wrong person first
    expect((await m.refused(m.send('number/net-sales', { decision: 'approve', ...seenOf(changed), note: '' }, await approverWhoWrote()))).reason).toBe('you_wrote')
    await m.approve('number/net-sales')
    const read = await m.entry('number/net-sales', m.viewer)
    expect([read.content.description, read.history.length]).toEqual(['Without what was sent back.', 2])
  })
  /** The editor who wrote it, with the right to approve. */
  async function approverWhoWrote() {
    await m.give(m.editor, ['company_map.approve'])
    return m.editor
  }

  test('the text that was approved before can be written again: it counts as if nothing had been', async () => {
    await m.takeRights(m.editor)
    const now = await m.entry('number/net-sales')
    const change = (revision: number, description: string) => m.decide('number/net-sales', { decision: 'change', revision, content: { ...now.content, description }, note: '' }, m.editor)
    const other = (await change(now.revision, 'Something else')).entry
    const back = (await change(other.revision, String(now.content.description))).entry
    expect([back.state, back.digest]).toEqual(['approved', now.digest])
    // the same words again are no change
    expect((await change(back.revision, String(now.content.description))).entry.revision).toBe(back.revision)
  })

  test('a rejected change goes back to what was approved, a rejected draft is out, and its id stays taken', async () => {
    const now = await m.entry('number/net-sales')
    const { entry } = await m.decide('number/net-sales', { decision: 'change', revision: now.revision, content: { ...now.content, title: 'Sales' }, note: '' }, m.editor)
    expect((await m.refused(m.send('number/net-sales', { decision: 'reject', revision: entry.revision, note: 'No', means: 'out' }))).reason).toBe('changed')
    const before = await version()
    const back = await m.decide('number/net-sales', { decision: 'reject', revision: entry.revision, note: 'The old name is right', means: 'back' })
    expect([back.version, back.entry.state, back.entry.title, await version()]).toEqual([null, 'approved', 'Number net-sales', before])
    expect((await m.refused(m.send('number/net-sales', { decision: 'reject', revision: back.entry.revision, note: 'No', means: 'out' }))).reason).toBe('nothing_to_reject')

    const draft = await m.add('number/margin', { source: from('crm') }, m.owner)
    // whoever only writes takes back what they wrote alone, and turns nobody else down
    expect((await m.send('number/margin', { decision: 'reject', revision: draft.revision, note: 'Mine is better', means: 'out' }, m.editor)).status).toBe(403)
    const own = await m.add('number/own-draft', { source: from('crm') })
    expect((await m.decide('number/own-draft', { decision: 'reject', revision: own.revision, note: 'Not needed', means: 'out' }, m.editor)).entry.state).toBe('removed')
    const out = await m.decide('number/margin', { decision: 'reject', revision: draft.revision, note: 'Nobody uses it', means: 'out' })
    expect([out.entry.state, out.version]).toEqual(['removed', null])
    expect((await m.list('?state=all')).entries.map(({ id }) => id)).not.toContain('margin')
    expect((await m.list('?state=removed')).entries.map(({ id }) => id)).toContain('margin')
    const again = await m.refused(m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'number', content: { id: 'margin', title: 'Margin' } }))
    expect([again.reason, again.entry?.state]).toEqual(['taken', 'removed'])
    // without a wish it gets the next one
    expect((await m.w.call(m.editor, 'POST', m.url('/entries'), { kind: 'number', content: { title: 'Margin' } })).body.error.details.reason).toBe('taken')
  })

  test('an approval is taken back: nobody gets an answer out of it, and everybody sees why', async () => {
    const before = await m.entry('number/net-sales')
    const { entry, version: made } = await m.decide('number/net-sales', { decision: 'stop', revision: before.revision, note: 'The tax is in it since May' })
    expect([entry.state, entry.counts, entry.outdated?.reason, typeof made?.number]).toEqual(['outdated', false, 'The tax is in it since May', 'number'])
    const read = await m.entry('number/net-sales', m.viewer)
    expect([read.state, read.counts, read.outdated?.reason]).toEqual(['outdated', false, 'The tax is in it since May'])
    expect((await m.refused(m.send('number/net-sales', { decision: 'stop', revision: entry.revision, note: 'Again' }))).reason).toBe('nothing_to_stop')
    expect((await m.approve('number/net-sales')).entry.state).toBe('approved')
  })

  test('an entry that was taken out does not count, and comes back as a draft', async () => {
    const before = await m.entry('number/net-sales')
    const out = await m.decide('number/net-sales', { decision: 'take_out', revision: before.revision, note: '' })
    expect([out.entry.state, typeof out.version?.number]).toEqual(['removed', 'number'])
    expect((await m.w.call(m.viewer, 'GET', m.url('/entries/number/net-sales'))).status).toBe(404)
    const others: CompanyMapDecide[] = [{ decision: 'take_out', revision: out.entry.revision, note: '' }, { decision: 'give', revision: out.entry.revision, owner: 'role:finance', note: '' }, { decision: 'area', revision: out.entry.revision, area: 'Sales' }, { decision: 'change', revision: out.entry.revision, content: { title: 'x' }, note: '' }, { decision: 'approve', ...seenOf(out.entry), note: '' }]
    for (const body of others) expect([body.decision, (await m.refused(m.send('number/net-sales', body))).reason]).toEqual([body.decision, 'taken_out'])
    expect((await m.w.call(m.viewer, 'POST', m.url('/entries/number/net-sales'), { decision: 'bring_back', revision: out.entry.revision })).status).toBe(403)
    const back = await m.decide('number/net-sales', { decision: 'bring_back', revision: out.entry.revision }, m.editor)
    expect([back.entry.state, back.entry.counts, back.entry.approved]).toEqual(['draft', false, null])
    expect((await m.refused(m.send('number/net-sales', { decision: 'bring_back', revision: back.entry.revision }))).reason).toBe('not_taken_out')
    // whoever brought it back is not the one who approves it, as if they had written it
    await m.decide('number/net-sales', { decision: 'take_out', revision: back.entry.revision, note: '' }, m.editor)
    const again = await m.decide('number/net-sales', { decision: 'bring_back', revision: back.entry.revision + 1 }, m.admin)
    expect(again.entry.blocks).toEqual(['you_wrote'])
    await m.approve('number/net-sales', m.owner)
  })

  test('whoever writes drops a draft, also one of somebody else, and nothing that somebody approved', async () => {
    const draft = await m.add('number/dropped', {}, m.owner)
    expect((await m.decide('number/dropped', { decision: 'take_out', revision: draft.revision, note: '' }, m.editor)).entry.state).toBe('removed')
    const approved = await m.entry('number/net-sales')
    const takeOut = (revision: number) => m.send('number/net-sales', { decision: 'take_out', revision, note: '' }, m.editor)
    expect((await takeOut(approved.revision)).status).toBe(403)
    // with a change that waits beside it, and after somebody has stopped it, too
    const changed = await m.decide('number/net-sales', { decision: 'change', revision: approved.revision, content: { ...approved.content, description: 'Another sum' }, note: '' }, m.editor)
    expect([(await takeOut(changed.entry.revision)).status, changed.entry.state]).toEqual([403, 'draft'])
    await m.decide('number/net-sales', { decision: 'reject', revision: changed.entry.revision, means: 'back', note: 'No' })
    const stopped = await m.decide('number/net-sales', { decision: 'stop', revision: changed.entry.revision + 1, note: 'Wrong' })
    expect([(await takeOut(stopped.entry.revision)).status, stopped.entry.state]).toEqual([403, 'outdated'])
    await m.approve('number/net-sales', m.owner)
  })
})

describe('who decides', () => {
  test('somebody else who wrote only a part of the text cannot approve it either', async () => {
    await m.add('word/turnover', { stands_for: { number: 'net-sales' }, source: { kind: 'person', ref: 'Finance' } })
    const now = await m.entry('word/turnover')
    await m.decide('word/turnover', { decision: 'change', revision: now.revision, content: { ...now.content, description: 'Sales without tax' }, note: '' }, m.admin)
    expect((await m.entry('word/turnover')).blocks).toEqual(['you_wrote'])
    expect((await m.entry('word/turnover', m.owner)).blocks).toEqual([])
    expect((await m.approve('word/turnover', m.owner)).entry.state).toBe('approved')
  })

  test('whoever wrote the first text has written it also after somebody else changed a comma in it, or all of it', async () => {
    await m.add('word/gross-sales', { stands_for: { number: 'net-sales' }, source: { kind: 'person', ref: 'Finance' } }, m.admin)
    for (const description of ['Sales, with tax', 'What customers pay, tax included']) {
      const now = await m.entry('word/gross-sales')
      await m.decide('word/gross-sales', { decision: 'change', revision: now.revision, content: { ...now.content, description }, note: '' }, m.editor)
      expect([(await m.entry('word/gross-sales', m.admin)).blocks, (await m.entry('word/gross-sales', m.owner)).blocks]).toEqual([['you_wrote'], []])
      expect((await m.refused(m.send('word/gross-sales', { decision: 'approve', ...seenOf(await m.entry('word/gross-sales', m.admin)), note: '' }, m.admin))).reason).toBe('you_wrote')
    }
    expect((await m.approve('word/gross-sales', m.owner)).entry.state).toBe('approved')
    await m.decide('word/gross-sales', { decision: 'take_out', revision: (await m.entry('word/gross-sales')).revision, note: 'Only for this test' }, m.owner)
  })

  test('whoever gives an entry to somebody has written that, and the new owner has to be somebody of the organisation', async () => {
    const now = await m.entry('word/turnover')
    for (const owner of ['person:nobody@acme.test', `person:${m.c.members.B.owner.userId}`, 'role:', 'somebody']) expect([owner, (await m.refused(m.send('word/turnover', { decision: 'give', revision: now.revision, owner, note: '' }))).reason]).toEqual([owner, 'no_such_owner'])
    const given = await m.decide('word/turnover', { decision: 'give', revision: now.revision, owner: `person:${m.viewer.email.toUpperCase()}`, note: 'Knows it best' })
    expect([given.entry.ownerPerson?.id, given.entry.state, given.entry.counts, given.entry.blocks]).toEqual([m.viewer.userId, 'draft', true, ['you_wrote']])
    expect((await m.refused(m.send('word/turnover', { decision: 'give', revision: given.entry.revision, owner: `person:${m.viewer.userId}`, note: '' }))).reason).toBe('same_owner')
    // responsible is not the same as allowed to
    expect((await m.send('word/turnover', { decision: 'approve', ...seenOf(given.entry), note: '' }, m.viewer)).status).toBe(403)
    await m.approve('word/turnover', m.owner)
  })

  test('an action that cannot be taken back needs two people, and a change starts over', async () => {
    const draft = await m.add('action/book-refund', { source: from('crm') })
    expect([draft.problems, draft.approvals, draft.alone]).toEqual([[], { needed: 2, given: [] }, 'action'])
    const first = await m.approve('action/book-refund')
    expect([first.version, first.entry.state, first.entry.approvals.given.map(({ person }) => person?.id), first.entry.blocks]).toEqual([null, 'draft', [m.admin.userId], ['you_did']])
    expect((await m.list()).approvedByYou).toEqual({ total: 1, keys: [{ kind: 'action', id: 'book-refund' }] })
    expect((await m.refused(m.send('action/book-refund', { decision: 'approve', ...seenOf(first.entry), note: '' }))).reason).toBe('you_did')
    await m.decide('action/book-refund', { decision: 'change', revision: first.entry.revision, content: { ...first.entry.content, title: 'Give money back' }, note: '' }, m.editor)
    expect((await m.entry('action/book-refund')).approvals.given).toEqual([])
    expect((await m.approve('action/book-refund', m.owner)).entry.state).toBe('draft')
    const second = await m.approve('action/book-refund', m.admin)
    expect([second.entry.state, second.entry.approved?.by?.id, second.entry.approved?.others.map((who) => who?.id)]).toEqual(['approved', m.admin.userId, [m.owner.userId]])
  })

  test('how many people that takes is a setting, which only whoever may approve changes', async () => {
    expect((await m.w.call(m.editor, 'PATCH', m.url(), { peopleForFinal: 1 })).status).toBe(403)
    expect((await m.w.call(m.admin, 'PATCH', m.url(), { peopleForFinal: 3 })).body).toEqual({ peopleForFinal: 3, otherTools: true })
    expect(await auditOf('company_map.settings_changed')).toMatchObject({ details: { peopleForFinal: { from: 2, to: 3 } } })
    await m.add('action/close-account', { source: from('crm') })
    expect((await m.entry('action/close-account')).approvals.needed).toBe(3)
    await m.w.call(m.admin, 'PATCH', m.url(), { peopleForFinal: 1 })
    expect((await m.approve('action/close-account')).entry.state).toBe('approved')
    await m.w.call(m.admin, 'PATCH', m.url(), { peopleForFinal: 2 })
  })

  test('whether other AI tools may read the map is a setting of the same people, and the other one stays (USE-8)', async () => {
    for (const who of [m.editor, m.viewer]) expect((await m.w.call(who, 'PATCH', m.url(), { otherTools: false })).status).toBe(403)
    expect((await m.list()).settings.otherTools).toBe(true)
    expect((await m.w.call(m.admin, 'PATCH', m.url(), { otherTools: false })).body).toEqual({ peopleForFinal: 2, otherTools: false })
    expect((await auditOf('company_map.settings_changed'))!.details).toEqual({ otherTools: { from: true, to: false } })
    expect((await m.list()).settings).toMatchObject({ peopleForFinal: 2, otherTools: false })
    for (const body of [{}, { otherTools: 'no' }, { otherTools: false, more: true }]) expect([body, (await m.w.call(m.admin, 'PATCH', m.url(), body)).status]).toEqual([body, 400])
    await m.w.call(m.admin, 'PATCH', m.url(), { otherTools: true })
  })

  test('two people approve at the same moment: one does, the other hears who was first', async () => {
    const draft = await m.add('word/invoice', { stands_for: { number: 'net-sales' } })
    const answers = await Promise.all([m.admin, m.owner].map((who) => m.send('word/invoice', { decision: 'approve', ...seenOf(draft), note: '' }, who)))
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
    const late = answers.find(({ status }) => status === 409)!
    expect([late.body.error.details.reason, late.body.error.details.entry.state]).toEqual(['changed', 'approved'])
    const [{ n }] = (await m.w.t.admin`select count(*)::int as n from company_map_decisions where org_id = ${m.c.orgA.id} and entry_id = 'invoice' and kind = 'word' and decision = 'approve'`) as unknown as [{ n: number }]
    expect(n).toBe(1)
  })
})

describe('what keeps an entry from counting', () => {
  test('something is missing, no source, nobody responsible, the last day is over, other words than were read', async () => {
    const tried = async (key: string, content: Record<string, unknown>) => {
      await m.add(key, content)
      const now = await m.entry(key)
      if (now.blocks.length === 0) return [now.blocks]
      return [now.blocks, (await m.refused(m.send(key, { decision: 'approve', ...seenOf(now), note: '' }))).reason]
    }
    expect(await tried('number/half', { source: from('crm'), formula: undefined })).toEqual([['not_complete'], 'not_complete'])
    expect(await tried('number/old', { source: from('crm'), valid: { from: '2020-01-01', until: '2020-12-31' } })).toEqual([['last_day_is_over'], 'last_day_is_over'])
    expect(await tried('number/unclear', { source: from('crm'), formula: 'sum(nothing)' })).toEqual([['not_complete'], 'not_complete'])
    // a case that no order can be: the value is not one of its field
    const field = { type: 'object', properties: { total: { type: 'integer' } }, required: ['total'] }
    const gives = { type: 'object', properties: { free: { type: 'boolean' } }, required: ['free'] }
    expect(await tried('rule/postage', { source: from('crm'), input: field, output: gives, table: { rows: [{ id: 'big', when: { total: 'a lot' }, then: { free: true } }], otherwise: { free: false } } })).toEqual([['not_complete'], 'not_complete'])
    expect(await tried('rule/postage-over-100', { source: from('crm'), input: field, output: gives, table: { rows: [{ id: 'big', when: { total: { more: 100 } }, then: { free: true } }], otherwise: { free: false } } })).toEqual([[]])
    const now = await m.entry('number/net-sales')
    expect((await m.refused(m.send('number/net-sales', { decision: 'approve', seen: `sha256:${'0'.repeat(64)}`, revision: now.revision, note: '' }))).reason).toBe('changed')
    expect(await tried('number/from-nowhere', { source: [] })).toEqual([['no_source'], 'no_source'])
    // whoever types one in and says nothing about it is the source, and responsible
    const typed = await m.add('number/typed')
    expect([typed.origins.map(({ kind }) => kind), typed.ownerPerson?.id]).toEqual([['person'], m.editor.userId])
    // whoever writes and does not approve hears that, and not what else is missing
    const draft = await m.add('number/by-the-owner', { source: from('crm') }, m.owner)
    const no = await m.send('number/by-the-owner', { decision: 'approve', ...seenOf(draft), note: '' }, m.editor)
    expect([no.status, no.body.error.code, no.body.error.details?.reason]).toEqual([403, 'forbidden', undefined])
  })

  test('the id of an entry stays what it is', async () => {
    const now = await m.entry('number/by-the-owner')
    const change = (id: string | undefined) => m.send('number/by-the-owner', { decision: 'change', revision: now.revision, content: { ...now.content, id, title: 'Another name' }, note: '' } as CompanyMapDecide, m.editor)
    const no = await change('another-id')
    expect([no.status, no.body.error.details?.[0]?.path]).toEqual([400, 'body.content.id'])
    expect((await m.w.call(m.admin, 'GET', m.url('/entries/number/another-id'))).status).toBe(404)
    expect((await change(undefined)).status).toBe(200)
  })

  test('a file or a page that says "approved" does not make it so', async () => {
    const entry = await m.add('number/loud', { source: from('crm'), state: 'approved', approved: { by: 'person:me', at: '2026-01-01T00:00:00Z' }, version: 7 })
    expect([entry.state, entry.approved, entry.counts, entry.content.state, entry.content.approved]).toEqual(['draft', null, false, undefined, undefined])
  })

  test('words that no entry can have are refused, with the place', async () => {
    const send = (content: unknown, kind = 'number') => m.w.call(m.editor, 'POST', m.url('/entries'), { kind, content })
    for (const [content, path] of [[{ title: '  ' }, 'body.content.title'], [{}, 'body.content.title'], [{ title: 'A', id: 'Not An Id' }, 'body.content.id'], [{ title: 'A', formula: 1.5 }, 'body.content'], [{ title: 'A \u202Eredro' }, 'body.content'], [{ title: 'A', description: 'Not \u2066right\u2069' }, 'body.content'], [{ title: 'A', owner: 'person:nobody@acme.test' }, 'body.content.owner'], [{ title: 'A', object: 'nothing' }, 'body.content']] as const) {
      const answer = await send(content)
      expect([content, answer.status, answer.body.error.details?.[0]?.path]).toEqual([content, 400, path])
    }
    expect((await send({ title: 'A' }, 'query')).status).toBe(400)
    expect((await send({ title: 'A', description: 'x'.repeat(4_300_000) })).status).toBe(413)
  })
})

describe('several at once', () => {
  const many = (body: unknown, who = m.admin) => m.w.call(who, 'POST', m.url('/decisions'), body)
  test('all of them or none, and one version for all', async () => {
    const keys = ['link/a', 'link/b', 'link/c']
    // by these fields agents may bring the tables together, so nothing speaks against the links
    const ends = { from: { object: 'joined-invoice', fields: ['customer'] }, to: { object: 'joined-customer', fields: ['number'] } }
    const fields = Object.fromEntries(['number', 'customer'].map((name) => [name, { type: 'string', title: name, agents_may: ['show', 'join'] }]))
    for (const { object } of Object.values(ends)) { await m.add(`object/${object}`, { fields, source: from('crm') }); await m.approve(`object/${object}`) }
    for (const key of keys) await m.add(key, { ...ends, source: from('crm') })
    const entries = await Promise.all(keys.map(async (key) => ({ kind: 'link', id: key.slice(5), ...seenOf(await m.entry(key)) })))
    const before = await version()
    const wrong = await m.refused(many({ decision: 'approve', entries: [...entries, { kind: 'number', id: 'nothing', seen: entries[0]!.seen, revision: 1 }] }))
    expect([wrong.reason, wrong.entries]).toEqual(['some', [{ kind: 'number', id: 'nothing', reason: 'not_there' }]])
    expect((await m.entry('link/a')).state).toBe('draft')
    const done = CompanyMapDecidedMany.parse((await many({ decision: 'approve', entries, note: 'Seen' })).body)
    expect([done.version!.number, done.decided.length, (await m.entry('link/c', m.viewer)).state, await version()]).toEqual([before + 1, 3, 'approved', before + 1])
    expect(await auditOf('company_map.entry_approved')).toMatchObject({ details: { together: 3, version: before + 1 } })
  })

  test('what can do much harm, and what somebody guessed, is approved one by one', async () => {
    const number = await m.add('number/costs', { source: from('crm') })
    expect((await m.refused(many({ decision: 'approve', entries: [{ kind: 'number', id: 'costs', ...seenOf(number) }] }))).entries).toEqual([{ kind: 'number', id: 'costs', reason: 'alone' }])
    expect((await m.refused(many({ decision: 'approve', entries: [{ kind: 'number', id: 'net-sales', ...seenOf(await m.entry('number/net-sales')) }] }))).entries).toEqual([{ kind: 'number', id: 'net-sales', reason: 'nothing_to_approve' }])
  })

  test('giving, areas, rejecting and taking out', async () => {
    const entries = async (...ids: string[]) => Promise.all(ids.map(async (id) => ({ kind: 'link', id, revision: (await m.entry(`link/${id}`)).revision })))
    expect((await many({ decision: 'area', entries: await entries('a', 'b'), area: 'Finance' }, m.editor)).body).toMatchObject({ version: null })
    expect((await m.entry('link/a', m.viewer)).area).toBe('Finance')
    expect((await m.list('?state=all&area=Finance')).entries.map(({ id }) => id)).toEqual(['a', 'b'])
    expect((await many({ decision: 'give', entries: await entries('a', 'b'), owner: 'role:finance-lead' }, m.editor)).status).toBe(200)
    expect((await m.entry('link/b')).owner).toBe('role:finance-lead')
    const rejected = await Promise.all((await entries('a', 'b')).map(async (one) => ({ ...one, means: 'back' })))
    expect((await many({ decision: 'reject', entries: rejected, note: 'Not them' })).status).toBe(200)
    expect([(await m.entry('link/b')).state, (await m.entry('link/b')).ownerPerson?.id]).toEqual(['approved', m.editor.userId])
    expect((await many({ decision: 'take_out', entries: await entries('a', 'b', 'c') }, m.editor)).status).toBe(403)
    const out = CompanyMapDecidedMany.parse((await many({ decision: 'take_out', entries: await entries('a', 'b', 'c') })).body)
    expect([typeof out.version?.number, (await m.list('?state=removed&kind=link')).total]).toEqual(['number', 3])
  })
  test('at most fifty, and each once', async () => {
    const one = { kind: 'link', id: 'a', revision: 1 }
    expect((await many({ decision: 'take_out', entries: [one, one] })).status).toBe(400)
    expect((await many({ decision: 'take_out', entries: Array.from({ length: 51 }, (_, n) => ({ ...one, id: `a${n}` })) })).status).toBe(400)
  })
})

describe('trying', () => {
  test('a text that nobody has saved: what is missing, and what can be checked without asking', async () => {
    const attempt = async (body: unknown, who = m.editor) => CompanyMapTried.parse((await m.w.call(who, 'POST', m.url('/try'), body)).body)
    const good = await attempt({ kind: 'number', content: { ...(await m.entry('number/net-sales')).content, source: from('crm', 'sales.it') } })
    expect([good.problems, good.risk, good.alone, good.checks.map(({ name, outcome }) => [name, outcome])]).toEqual([[], 'high', 'money', [['complete', 'passed'], ['names', 'passed'], ['tables', 'not_run'], ['days', 'passed']]])
    // a form that changes an entry does not speak of its source: the one of the entry stays, and nothing is missing
    const { source: _source, ...form } = (await m.entry('number/net-sales')).content as Record<string, unknown>
    expect((await attempt({ kind: 'number', id: 'net-sales', content: form })).problems).toEqual([])
    expect((await attempt({ kind: 'number', content: form })).problems.map(({ path }) => path)).toEqual([['source']])
    // and nothing of that hides a mistake in the formula that somebody is typing, with its place
    const { owner: _owner, valid: _valid, ...typed } = form
    const typing = await attempt({ kind: 'number', content: { ...typed, formula: 'sum(NOPE)' } })
    expect(typing.problems.map(({ path, at }) => [path.join('.'), at ?? null])).toEqual([['source', null], ['owner', null], ['valid', null], ['formula', 5]])
    expect(typing.problems.at(-1)!.message).toContain('NOPE')
    expect((await attempt({ kind: 'number', content: { ...typed, formula: 'sum(amount' } })).problems.at(-1)).toMatchObject({ path: ['formula'], at: 1 })
    const bad = await attempt({ kind: 'number', content: { title: 'x' } })
    expect([bad.problems.length > 0, bad.checks[0]]).toEqual([true, { name: 'complete', outcome: 'failed', note: expect.any(String) }])
    // signs that turn the words around are said as what they are, before anything else is looked at
    const turned = await attempt({ kind: 'number', content: { ...(await m.entry('number/net-sales')).content, description: 'The sum \u202E rebmun' } })
    expect([turned.problems.map(({ message }) => message), turned.checks]).toEqual([[BIDI_CONTROLS_MESSAGE], []])
    expect((await m.w.call(m.viewer, 'POST', m.url('/try'), { kind: 'number', content: { title: 'x' } })).status).toBe(403)
  })

  test('the tables of a source that was read: what is not there is said, and a saved entry keeps what came out', async () => {
    const [row] = (await m.w.t.admin`update data_connections set catalogue_at = now() where org_id = ${m.c.orgA.id} and name = 'CRM' returning id`) as unknown as [{ id: string }]
    await m.w.t.admin`insert into data_tables (org_id, connection_id, schema_name, name, kind, columns, state) values (${m.c.orgA.id}, ${row.id}, 'sales', 'orders', 'table', '[{"name": "total", "type": "numeric"}]'::text::jsonb, 'seen')`
    await m.add('number/good', { source: from('crm', 'sales.orders.total') })
    await m.add('number/gone', { source: from('crm', 'sales.orders.net') })
    const attempt = async (id: string) => CompanyMapEntry.parse((await m.w.call(m.editor, 'POST', m.url(`/entries/number/${id}/try`), { revision: 1 })).body.entry)
    const good = await attempt('good')
    expect([good.state, good.checks?.results.map(({ outcome }) => outcome), good.counts]).toEqual(['tested', ['passed', 'passed', 'passed', 'passed'], false])
    const gone = await attempt('gone')
    expect([gone.state, gone.checks?.results.find(({ name }) => name === 'tables')]).toEqual(['draft', { name: 'tables', outcome: 'failed', note: 'The source has no table or column with this name that you can ask: sales.orders.net.' }])
    expect(await auditOf('company_map.entry_tried')).toMatchObject({ details: { entry: 'number/gone', from: 'try', passed: 3, failed: 1, notKnown: 0 } })
    expect((await m.refused(m.w.call(m.editor, 'POST', m.url('/entries/number/good/try'), { revision: 7 }))).reason).toBe('changed')
  })
})

describe('the list', () => {
  test('pages, filters and counts say the same', async () => {
    const all = await m.list('?state=all&limit=100')
    const pages: string[] = []
    let after: string | null = ''
    while (after !== null) {
      const page: Awaited<ReturnType<typeof m.list>> = await m.list(`?state=all&limit=3${after && `&after=${encodeURIComponent(after)}`}`)
      pages.push(...page.entries.map(({ kind, id }) => `${kind}/${id}`))
      after = page.next
    }
    expect(pages).toEqual(all.entries.map(({ kind, id }) => `${kind}/${id}`))
    expect(all.total).toBe(pages.length)
    expect(all.facets.kinds.reduce((sum, { count }) => sum + count, 0)).toBe(all.total)
    expect(all.states.approved + all.states.draft + all.states.tested + all.states.outdated).toBe(all.total)
    for (const { value, count } of all.facets.kinds) expect([value, (await m.list(`?state=all&kind=${value}`)).total]).toEqual([value, count])
    expect((await m.w.call(m.admin, 'GET', m.url('?after=nonsense'))).status).toBe(400)
  })
  test('the filter calls whoever is responsible by their name; all who are not here any more are one, and their entries are found together', async () => {
    const people = await Promise.all(['filter-anna', 'filter-ben', 'filter-cleo', 'filter-dora'].map((name) => m.w.signIn(uniqueEmail(name))))
    const [anna, ben, cleo, dora] = people as [Person, Person, Person, Person]
    for (const one of people) await m.w.t.admin`insert into memberships (org_id, user_id, role) values (${m.c.orgA.id}, ${one.userId}, 'editor')`
    const called = (who: Person, name: string | null) => m.w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
    await called(anna, 'Anna Example')
    await called(ben, null)
    const of = { anna: 'number/filter-of-anna', ben: 'number/filter-of-ben', cleo: 'number/filter-of-cleo', dora: 'number/filter-of-dora' }
    for (const [key, who] of [[of.anna, anna], [of.ben, ben], [of.cleo, cleo], [of.dora, dora]] as const) await m.add(key, { owner: `person:${who.userId}` })
    const whoIn = async (query: string) => {
      const { facets, entries, total } = await m.list(query)
      return { found: entries.map(({ kind, id }) => `${kind}/${id}`).sort(), total, owners: facets.owners.filter(({ value }) => value?.startsWith('person:')), people: entries.map(({ ownerPerson }) => ownerPerson?.name ?? null) }
    }
    const mine = (owners: ReadonlyArray<{ value: string | null }>) => owners.filter(({ value }) => people.some(({ userId }) => value === `person:${userId}`) || value === COMPANY_MAP_OWNER_GONE)
    expect(mine((await whoIn('')).owners).some(({ value }) => value === COMPANY_MAP_OWNER_GONE)).toBe(false)

    // one left the organisation, and the account of another one is deleted
    await m.w.t.admin`delete from memberships where org_id = ${m.c.orgA.id} and user_id = ${cleo.userId}`
    await m.w.t.admin`delete from memberships where user_id = ${dora.userId}`
    await m.w.t.admin`delete from users where id = ${dora.userId}`
    expect(mine((await whoIn('')).owners)).toEqual([
      { value: COMPANY_MAP_OWNER_GONE, count: 2 },
      // whoever has given no name has an address, and is here all the same
      ...[{ value: `person:${anna.userId}`, count: 1, name: 'Anna Example' }, { value: `person:${ben.userId}`, count: 1, name: ben.email }].sort((a, b) => (a.value < b.value ? -1 : 1)),
    ] as never)
    expect(await whoIn(`?owner=${COMPANY_MAP_OWNER_GONE}`)).toMatchObject({ found: [of.cleo, of.dora], total: 2, people: [null, null] })
    expect(await whoIn(`?owner=person:${ben.userId}`)).toMatchObject({ found: [of.ben], total: 1, people: [ben.email] })
    expect((await m.entry(of.ben)).ownerPerson).toEqual({ id: ben.userId, name: ben.email })
    // from a link that was made before they left
    expect(await whoIn(`?owner=person:${cleo.userId}`)).toMatchObject({ found: [of.cleo], total: 1 })
    // with nothing in this state the name of whoever is looked for is still there
    const none = await whoIn(`?state=outdated&owner=person:${anna.userId}`)
    expect([none.found, mine(none.owners)]).toEqual([[], [{ value: `person:${anna.userId}`, count: 0, name: 'Anna Example' }] as never])
  })

  test('a word is found in the name, the id, the description and the other words, in any writing', async () => {
    const found = async (search: string) => (await m.list(`?state=all&search=${encodeURIComponent(search)}`)).entries.map(({ id }) => id)
    expect(await found('REVENUE')).toEqual(['net-sales'])
    expect(await found('sent  back net')).toEqual(['net-sales'])
    expect(await found('100%')).toEqual([])
    expect(await found('_')).toEqual([])
  })
  test('a word is found however it is typed, in any language', async () => {
    const names: Array<[id: string, title: string, also: string[], typed: string[]]> = [
      ['facture-impayee', 'Facture impayée', ['Créance échue'], ['facture impayee', 'IMPAYÉE', 'creance']], ['grosskunde', 'Großkunde', [], ['grosskunde', 'GROSSKUNDE', 'großk']], ['receivables', '未払請求書', ['ｳﾘｶｹｷﾝ'], ['請求書', 'ウリカケキン', '未払']],
      ['sleeping-customer', '휴면 고객', [], ['휴면', '고객']], ['inactive', '沉默客户', ['休眠客户'], ['客户', '休眠']],
    ]
    for (const [id, title, also] of names) await m.add(`word/${id}`, { title, also, description: 'Somebody explained it.', stands_for: { number: 'net-sales' } })
    for (const [id, , , typed] of names) for (const search of typed) expect([search, (await m.list(`?state=all&search=${encodeURIComponent(search)}`)).entries.map((one) => one.id)]).toEqual([search, expect.arrayContaining([id])])
    // what is called so stands before what only speaks of it, also without its accents
    expect((await m.list(`?state=all&search=${encodeURIComponent('facture impayee')}`)).entries[0]?.id).toBe('facture-impayee')
  })
  test('whoever searches for a name gets what is called so first, and then the riskiest of what speaks of it, over the pages too', async () => {
    for (const [id, title, description] of [['lamps', 'Lamps', 'They light a room.'], ['lamps-of-shops', 'Worth of the lamps in all shops', 'In euros.'], ['profit', 'Profit', 'What is left of the money for lamps, in euros.'], ['lamps-lit', 'How many lamps are lit', 'Counted at noon.']] as const) await m.add(`word/${id}`, { title, description, stands_for: undefined })
    await m.add('number/lamp-sales', { title: 'Sold', description: 'What we got for lamps.', unit: 'EUR' })
    const order = ['lamps', 'lamps-lit', 'lamps-of-shops', 'lamp-sales', 'profit']
    expect((await m.list('?state=all&search=LAMPS')).entries.map(({ id }) => id)).toEqual(order)
    const pages: string[] = []
    for (let after: string | null = ''; after !== null;) {
      const page: Awaited<ReturnType<typeof m.list>> = await m.list(`?state=all&search=lamps&limit=1${after && `&after=${encodeURIComponent(after)}`}`)
      pages.push(...page.entries.map(({ id }) => id))
      after = page.next
    }
    expect(pages).toEqual(order)
  })
  test('the history goes on where the entry ends', async () => {
    const entry = await m.entry('number/net-sales')
    expect(entry.history.length).toBeGreaterThan(5)
    const older = CompanyMapHistory.parse((await m.w.call(m.admin, 'GET', m.url(`/entries/number/net-sales/history?before=${entry.history[1]!.id}`))).body)
    expect(older.decisions.map(({ id }) => id)).toEqual(entry.history.slice(2).map(({ id }) => id))
  })
})
