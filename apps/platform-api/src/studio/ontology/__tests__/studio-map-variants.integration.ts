/**
 * Approvals of a decision table with variants (STP-2): the rule with its basis and each variant are entries of their own in one file. Whoever may approve
 * one variant may do nothing about the basis or another variant, not on the page, not in the file, and not through a new version of the whole package.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readPart, PACKAGE_PARTS } from '@nexgile/agent-spec/schema'
import { valueOfFile } from '@nexgile/agent-spec/files'
import { StudioMapApproved, type StudioFileInput, type StudioMapDecide } from '@nexgile/platform-client'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { findProject } from '../../projects/store.ts'
import { approvedHere } from '../catch-up.ts'
import { example, keyOf, mapWorld, type MapWorld } from './map-world.ts'

setDefaultTimeout(120_000)

let m: MapWorld
beforeAll(async () => {
  m = await mapWorld('stp2')
}, 120_000)
beforeEach(() => {
  m.w.clock.now += 130_000
})
afterAll(() => m?.w.close(), 60_000)

const FILE = 'ontology/rules/refund-by-country.yaml'
const RULE = 'rule/refund-by-country'
const variant = (id: string) => `variant/refund-by-country.${id}`
const [AUSTRIA, FRANCE, SWITZERLAND] = ['austria', 'france', 'switzerland'].map(variant) as [string, string, string]
/** Nobody has approved anything, and somebody of the organisation answers for Austria who may approve nothing else. */
const filesFor = (who: Person, change = (text: string) => text): StudioFileInput[] =>
  example('countries').map(({ path, content }) => {
    const draft = content.replaceAll(/^( *)state: approved$/gm, '$1state: draft').replaceAll(/^ *approved: \{.*\}\n/gm, '').replaceAll(/^( *)approved:\n(?:\1 +.*\n)+/gm, '')
    return { path, content: path === FILE ? change(draft.replace('role:austria-head', `person:${who.email}`)) : draft }
  })
const other = (text: string, from: string, to: string): string => { if (!text.includes(from)) throw new Error(`"${from}" is not there`); return text.replace(from, to) }
const now = async (id: string) => (await m.file(id, FILE))!
const valueOf = (text: string) => valueOfFile(FILE, new TextEncoder().encode(text)) as { state: string; table: { variants?: { of: Array<{ id: string; title: string; state: string; approved?: { by: string }; owner?: string; cells?: object }> } } }
const saysOf = async (id: string) => { const { state, table } = valueOf(await now(id)); return [state, ...(table.variants?.of ?? []).map((one) => `${one.id} ${one.state}`)] }
const change = async (id: string, from: string, to: string, who?: Person) => m.save(id, [{ path: FILE, content: other(await now(id), from, to) }], [], who)
const statesOf = async (id: string) => Object.fromEntries([...(await m.map(id, '?state=all')).entries, ...(await m.map(id, '?state=removed')).entries].filter((one) => one.id.startsWith('refund-by-country')).map((one) => [one.id.split('.')[1] ?? 'basis', one.state]))
const here = async (id: string) => (await m.inA(async (tx) => approvedHere(tx, (await findProject(tx, id))!))).notApproved.filter((path) => path.startsWith(FILE)).sort()
const people = () => ({ boss: m.c.members.A.owner, admin: m.c.members.A.admin, editor: m.c.members.A.editor, anna: m.c.members.A.viewer })

test('the file of a table is one entry for its basis and one for each variant, and each is approved alone', async () => {
  const { boss, anna } = people()
  const id = await m.project(filesFor(anna))
  expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'draft', france: 'draft', switzerland: 'draft' })
  const basis = await m.entry(id, RULE)
  // the basis says for whom there are others and who approves them, and nothing of what they say
  expect((basis.content.table as { variants: unknown }).variants).toEqual({
    by: 'customer.region',
    of: [{ id: 'austria', title: 'Austria', values: ['AT'], owner: `person:${anna.email}` }, { id: 'switzerland', title: 'Switzerland and Liechtenstein', values: ['CH', 'LI'] }, { id: 'france', title: 'France', values: ['FR'] }],
  })
  expect(basis).toMatchObject({ alone: 'money', decides: 'all', rule: null, blocks: [], file: FILE })
  const france = await m.entry(id, FRANCE)
  // whoever approves a variant sees which field chooses it, and the table beside which it stands
  expect(france).toMatchObject({ title: 'France', alone: 'money', risk: 'high', blocks: [], content: { by: 'customer.region', values: ['FR'], rule: 'refund-by-country' }, names: [{ kind: 'rule', id: 'refund-by-country', state: 'draft' }], file: FILE })
  expect((france.rule!.table as { rows: unknown[] }).rows).toHaveLength(4)
  // and where the table comes from, because a variant has no source of its own
  expect([basis.origins.length, france.origins]).toEqual([1, basis.origins])

  expect(await saysOf(id)).toEqual(['draft', 'austria draft', 'switzerland draft', 'france draft'])
  await m.approve(id, RULE, boss)
  expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'switzerland draft', 'france draft'])
  await m.approve(id, FRANCE, boss)
  expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'switzerland draft', 'france approved'])
  expect(valueOf(await now(id)).table.variants!.of[2]!.approved).toMatchObject({ by: `person:${boss.email}` })
  expect(await here(id)).toEqual([`${FILE}#austria`, `${FILE}#switzerland`])
  // the comments of the author are still there
  expect(await now(id)).toContain('# Whatever a variant does not say comes from the rows above.')
  // and the whole file is one that every reader takes
  expect(readPart(PACKAGE_PARTS.rules.schema, valueOf(await now(id))).ok).toBe(true)
})

describe('who approves only one variant', () => {
  test('approves this one after somebody approved the basis that names them, and nothing before', async () => {
    const { boss, admin, anna } = people()
    const id = await m.project(filesFor(anna))
    // a file that anybody may edit names them, and that is no right
    expect((await m.entry(id, AUSTRIA, anna)).decides).toBe('nothing')
    expect((await m.entry(id, AUSTRIA, anna)).blocks).toEqual(['no_right', 'rule_first'])
    const before = await m.entry(id, AUSTRIA)
    expect((await m.send(id, AUSTRIA, { decision: 'approve', seen: before.digest!, revision: before.revision }, anna)).status).toBe(403)
    // nor may somebody approve it who may approve everything else: it belongs to one person
    expect((await m.refused(id, AUSTRIA, { decision: 'approve', seen: before.digest!, revision: before.revision }, admin)).reason).toBe('other_owner')

    await m.approve(id, RULE, boss)
    const mine = await m.entry(id, AUSTRIA, anna)
    expect(mine).toMatchObject({ decides: 'variant', blocks: [] })
    const done = await m.approve(id, AUSTRIA, anna)
    expect(done.entry).toMatchObject({ state: 'approved', approved: { by: { id: anna.userId } } })
    expect(await saysOf(id)).toEqual(['approved', 'austria approved', 'switzerland draft', 'france draft'])
    expect((await auditRows(m.w.t.admin, m.c.orgA.id, 'studio.entry.approved')).filter((row) => row.target_id === id).map((row) => (row.details as { entry: string }).entry)).toEqual([RULE, AUSTRIA])
  })

  test('may decide about nothing else: not about the basis, not about another variant, and not for whom theirs holds or who approves it', async () => {
    const { boss, anna, admin } = people()
    const id = await m.project(filesFor(anna))
    await m.approve(id, RULE, boss)
    await m.approve(id, AUSTRIA, anna)
    const files = await now(id)
    const refused = async (key: string, body: (entry: Awaited<ReturnType<MapWorld['entry']>>) => StudioMapDecide) => {
      const entry = await m.entry(id, key, anna)
      const answer = await m.send(id, key, body(entry), anna)
      expect([key, answer.status, answer.body.error?.code]).toEqual([key, 403, 'forbidden'])
      expect(await now(id)).toBe(files)
    }
    for (const key of [RULE, FRANCE, SWITZERLAND, 'rule/days-to-answer', 'variant/days-to-answer.gold']) {
      expect((await m.entry(id, key, anna)).decides).toBe('nothing')
      await refused(key, ({ digest, revision }) => ({ decision: 'approve', seen: digest!, revision }))
      await refused(key, ({ revision, content }) => ({ decision: 'change', revision, content: { ...content, title: 'Mine' } }))
      await refused(key, ({ revision, rejectMeans }) => ({ decision: 'reject', revision, note: 'No', means: rejectMeans }))
      await refused(key, ({ revision }) => ({ decision: 'stop', revision, note: 'No' }))
    }
    await refused(AUSTRIA, ({ revision, content }) => ({ decision: 'change', revision, content: { ...content, values: ['AT', 'FR'] } }))
    await refused(AUSTRIA, ({ revision, content }) => ({ decision: 'change', revision, content: { ...content, title: 'Everybody' } }))
    await refused(AUSTRIA, ({ revision }) => ({ decision: 'give', revision, owner: `person:${admin.email}` }))
    await refused(AUSTRIA, ({ revision }) => ({ decision: 'reject', revision, note: 'Away with it', means: 'out' }))
    // together with their own is no way in either
    const [own, theirs] = [await m.entry(id, AUSTRIA, anna), await m.entry(id, FRANCE, anna)]
    const together = await m.w.call(anna, 'POST', m.url(id, '/approvals'), { entries: [own, theirs].map(({ kind, id: name, digest, revision }) => ({ kind, id: name, seen: digest, revision })) })
    expect(together.status).toBe(403)
    // the switch of the whole map is not theirs
    expect((await m.w.call(anna, 'PATCH', m.url(id), { peopleForFinal: 1 })).status).toBe(403)
    expect(await now(id)).toBe(files)
  })

  test('changes the cells of their own variant, turns a change of it down, and takes its approval back', async () => {
    const { boss, anna } = people()
    const id = await m.project(filesFor(anna))
    await m.approve(id, RULE, boss)
    await m.approve(id, AUSTRIA, anna)
    const mine = await m.entry(id, AUSTRIA, anna)
    const cells = structuredClone(mine.content.cells) as { small: { when: { amount: { at_most: string } } } }
    cells.small.when.amount.at_most = '350.00'
    const changed = await m.decide(id, AUSTRIA, { decision: 'change', revision: mine.revision, content: { ...mine.content, cells } }, anna)
    expect(changed.entry).toMatchObject({ state: 'draft', rejectMeans: 'back', decides: 'variant' })
    expect(await now(id)).toContain('at_most: "350.00"')
    expect(await statesOf(id)).toMatchObject({ basis: 'approved', austria: 'draft' })
    const back = await m.decide(id, AUSTRIA, { decision: 'reject', revision: changed.entry.revision, note: 'Too much', means: 'back' }, anna)
    expect(back.entry.state).toBe('approved')
    expect(await saysOf(id)).toEqual(['approved', 'austria approved', 'switzerland draft', 'france draft'])
    expect(await now(id)).not.toContain('350.00')
    const stopped = await m.decide(id, AUSTRIA, { decision: 'stop', revision: back.entry.revision, note: 'The law is another one' }, anna)
    expect(stopped.entry).toMatchObject({ state: 'outdated', outdated: { reason: 'The law is another one' } })
    expect(await saysOf(id)).toEqual(['approved', 'austria outdated', 'switzerland draft', 'france draft'])
    expect(await here(id)).toContain(`${FILE}#austria`)
  })
})

describe('what somebody writes into the file', () => {
  test('is a draft, also when it says that it is approved: of a variant alone, of the basis alone', async () => {
    const { boss, editor, anna } = people()
    const id = await m.project(filesFor(anna))
    await m.approve(id, RULE, boss)
    await m.approve(id, AUSTRIA, anna)
    await m.approve(id, FRANCE, boss)
    await m.approve(id, SWITZERLAND, boss)
    expect(await here(id)).toEqual([])
    const good = await now(id)

    // a cell of Austria: the file still says who approved it
    await change(id, 'at_most: "300.00"', 'at_most: "499.00"', editor)
    expect(await statesOf(id)).toEqual({ basis: 'approved', austria: 'draft', france: 'approved', switzerland: 'approved' })
    expect(await here(id)).toEqual([`${FILE}#austria`])
    expect((await m.entry(id, AUSTRIA)).approved!.changes).toEqual([{ path: ['cells', 'small', 'when', 'amount', 'at_most'], before: '300.00', after: '499.00' }])

    // the words of before are approved again, as nobody had looked in between
    await m.save(id, [{ path: FILE, content: good }])
    expect(await here(id)).toEqual([])

    // a cell of the basis: the variants stay approved, each for what is different in it
    await change(id, 'who: the board', 'who: the owner', editor)
    expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'approved', france: 'approved', switzerland: 'approved' })
    await m.save(id, [{ path: FILE, content: good }])

    // the owner of Austria writes themselves into France, and approves it: the basis does not name them there
    await change(id, 'title: France\n', `title: France\n        owner: person:${anna.email}\n`, editor)
    expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'approved', france: 'draft', switzerland: 'approved' })
    const france = await m.entry(id, FRANCE, anna)
    expect(france).toMatchObject({ decides: 'nothing', blocks: ['no_right', 'rule_first'] })
    expect((await m.send(id, FRANCE, { decision: 'approve', seen: france.digest!, revision: france.revision }, anna)).status).toBe(403)
    // and for Austria they still decide, because the basis that somebody approved names them
    expect((await m.entry(id, AUSTRIA, anna)).decides).toBe('variant')
  })

  test('a variant that is taken out of it is out of the map, a new one is a draft, and another field that chooses is news for all of them', async () => {
    const { boss, editor, anna } = people()
    const id = await m.project(filesFor(anna))
    for (const key of [RULE, FRANCE, SWITZERLAND]) await m.approve(id, key, boss)
    const good = await now(id)
    const value = valueOf(good) as unknown as { table: { variants: { by: string; of: Array<Record<string, unknown>> } } }
    const without = structuredClone(value)
    without.table.variants.of = [...without.table.variants.of.filter((one) => one.id !== 'france'), { id: 'spain', title: 'Spain', values: ['ES'], state: 'approved' }]
    await m.save(id, [{ path: FILE, content: Bun.YAML.stringify(without) }], [], editor)
    expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'draft', france: 'removed', switzerland: 'approved', spain: 'draft' })
    expect((await m.entry(id, variant('spain'))).approvalNotKnown).toBe(true)
    await m.save(id, [{ path: FILE, content: good }])
    // it comes back with its approval, as an entry with a file of its own does
    expect(await statesOf(id)).toEqual({ basis: 'approved', austria: 'draft', france: 'approved', switzerland: 'approved', spain: 'removed' })
    await change(id, 'by: customer.region', 'by: reason', editor)
    expect(await statesOf(id)).toMatchObject({ basis: 'draft', france: 'draft', switzerland: 'draft' })
    // without the file, everything that stood in it is out
    await m.save(id, [], [FILE])
    expect(new Set(Object.values(await statesOf(id)))).toEqual(new Set(['removed']))
  })

  test('a file that nobody can read as parts is one entry, and its variants come back when it can be read again', async () => {
    const { boss, anna, editor } = people()
    const id = await m.project(filesFor(anna))
    for (const key of [RULE, FRANCE]) await m.approve(id, key, boss)
    const good = await now(id)
    for (const [from, to] of [['id: france', 'id: austria'], ['id: france', 'id: "No id at all"'], ['id: france', 'id: 5']] as const) {
      await m.save(id, [{ path: FILE, content: other(good, from, to) }], [], editor)
      expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'removed', france: 'removed', switzerland: 'removed' })
      expect((await m.entry(id, RULE)).problems.length).toBeGreaterThan(0)
      await m.save(id, [{ path: FILE, content: good }])
      expect(await statesOf(id)).toEqual({ basis: 'approved', austria: 'draft', france: 'approved', switzerland: 'draft' })
    }
  })
})

describe('a decision about one part of the file', () => {
  test('that rejects a variant takes it out of the table, and it can come back as a draft', async () => {
    const { boss, admin, anna } = people()
    const id = await m.project(filesFor(anna))
    await m.approve(id, RULE, boss)
    const france = await m.entry(id, FRANCE)
    const gone = await m.decide(id, FRANCE, { decision: 'reject', revision: france.revision, note: 'We are not there', means: 'out' }, admin)
    expect(gone.entry.state).toBe('removed')
    expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'switzerland draft'])
    // one variant less is another table, so somebody has to approve the basis again
    expect(await statesOf(id)).toMatchObject({ basis: 'draft', france: 'removed' })
    expect((await m.entry(id, RULE)).approved!.changes[0]!.path).toEqual(['table', 'variants', 'of'])
    const back = await m.decide(id, FRANCE, { decision: 'bring_back', revision: gone.entry.revision }, admin)
    expect(back.entry).toMatchObject({ state: 'draft', inPackage: true })
    // it stands behind the others now, and what it says is what it said
    expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'switzerland draft', 'france draft'])
    expect((await m.entry(id, FRANCE)).digest).toBe(france.digest)

    // without its last variant the table says nothing about variants
    for (const key of [AUSTRIA, SWITZERLAND, FRANCE]) await m.decide(id, key, { decision: 'reject', revision: (await m.entry(id, key)).revision, note: 'No', means: 'out' }, boss)
    expect(valueOf(await now(id)).table).not.toHaveProperty('variants')
    const swiss = await m.decide(id, SWITZERLAND, { decision: 'bring_back', revision: (await m.entry(id, SWITZERLAND)).revision }, boss)
    expect(valueOf(await now(id)).table.variants).toMatchObject({ by: 'customer.region', of: [{ id: 'switzerland', state: 'draft' }] })
    expect(swiss.entry.problems).toEqual([])
  })

  test('that turns a change of the basis down brings a variant back which the change had taken out, with its approval', async () => {
    const { boss, editor, anna } = people()
    const id = await m.project(filesFor(anna))
    for (const key of [RULE, FRANCE]) await m.approve(id, key, boss)
    const value = valueOf(await now(id))
    value.table.variants!.of = value.table.variants!.of.filter((one) => one.id !== 'france')
    await m.save(id, [{ path: FILE, content: Bun.YAML.stringify(value) }], [], editor)
    const basis = await m.entry(id, RULE)
    expect([basis.state, basis.rejectMeans]).toEqual(['draft', 'back'])
    await m.decide(id, RULE, { decision: 'reject', revision: basis.revision, note: 'France stays', means: 'back' }, boss)
    expect(await statesOf(id)).toEqual({ basis: 'approved', austria: 'draft', france: 'approved', switzerland: 'draft' })
    expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'switzerland draft', 'france approved'])
  })

  test('that gives a variant to somebody changes who approves it, and that is a matter of the basis', async () => {
    const { boss, admin, editor, anna } = people()
    const id = await m.project(filesFor(anna))
    await m.approve(id, RULE, boss)
    const austria = await m.entry(id, AUSTRIA)
    // the owner of a variant needs no right to approve anything else
    const given = await m.decide(id, AUSTRIA, { decision: 'give', revision: austria.revision, owner: `person:${editor.email}` }, admin)
    expect(given.entry).toMatchObject({ owner: `person:${editor.email}`, blocks: ['other_owner', 'rule_first'] })
    expect(await statesOf(id)).toMatchObject({ basis: 'draft', austria: 'draft' })
    // until somebody approves that, the one before still decides
    expect([(await m.entry(id, AUSTRIA, editor)).decides, (await m.entry(id, AUSTRIA, anna)).decides]).toEqual(['nothing', 'variant'])
    await m.approve(id, RULE, boss)
    expect([(await m.entry(id, AUSTRIA, editor)).decides, (await m.entry(id, AUSTRIA, anna)).decides]).toEqual(['variant', 'nothing'])
    await m.approve(id, AUSTRIA, editor)
    // somebody whom nobody knows is refused, and so is a person of another organisation
    const now = await m.entry(id, FRANCE)
    for (const owner of ['person:nobody@acme.test', `person:${m.c.members.B.owner.email}`]) expect((await m.refused(id, FRANCE, { decision: 'give', revision: now.revision, owner }, boss)).reason).toBe('no_such_owner')
    // another owner of the rule is one for each variant that has none of its own, and no change of what they say
    await m.approve(id, FRANCE, boss)
    const rule = await m.entry(id, RULE)
    await m.decide(id, RULE, { decision: 'give', revision: rule.revision, owner: `person:${boss.email}` }, admin)
    expect(await m.entry(id, FRANCE)).toMatchObject({ state: 'approved', owner: `person:${boss.email}` })
  })

  test('is refused when somebody else changed this part, and not when they changed another one', async () => {
    const { boss, editor, anna } = people()
    const id = await m.project(filesFor(anna))
    const france = await m.entry(id, FRANCE)
    await change(id, 'at_most: "300.00"', 'at_most: "310.00"', editor)
    expect((await m.decide(id, FRANCE, { decision: 'approve', seen: france.digest!, revision: france.revision }, boss)).entry.state).toBe('approved')
    const basis = await m.entry(id, RULE)
    await change(id, 'who: the board', 'who: the owner', editor)
    expect((await m.refused(id, RULE, { decision: 'approve', seen: basis.digest!, revision: basis.revision }, boss)).reason).toBe('changed')
  })

  test('is refused for a variant with a mistake, which is named by its place in it, and not for the others', async () => {
    const { boss, anna } = people()
    const id = await m.project(filesFor(anna, (text) => other(text, '          medium:\n            when: { amount: { more: "300.00"', '          gone:\n            when: { amount: { more: "300.00"')))
    await m.approve(id, RULE, boss)
    await m.approve(id, FRANCE, boss)
    const austria = await m.entry(id, AUSTRIA, anna)
    expect(austria.blocks).toEqual(['not_complete'])
    expect(austria.problems.map(({ path }) => path.slice(0, 2))).toEqual([['cells', 'gone']])
  })
})

test('a rule that is out takes its variants along, and brings them back as drafts beside it. Nothing of them is approved before the rule', async () => {
  const { boss, admin, anna } = people()
  const id = await m.project(filesFor(anna))
  const [basis, digests] = [await m.entry(id, RULE), await Promise.all([AUSTRIA, FRANCE, SWITZERLAND].map(async (key) => (await m.entry(id, key)).digest))]
  const gone = await m.decide(id, RULE, { decision: 'reject', revision: basis.revision, note: 'Not this one', means: 'out' }, boss)
  expect(await statesOf(id)).toEqual({ basis: 'removed', austria: 'removed', france: 'removed', switzerland: 'removed' })
  // a variant cannot come back alone
  expect((await m.refused(id, FRANCE, { decision: 'bring_back', revision: (await m.entry(id, FRANCE)).revision }, boss)).reason).toBe('not_complete')
  await m.decide(id, RULE, { decision: 'bring_back', revision: gone.entry.revision }, boss)
  expect(await statesOf(id)).toEqual({ basis: 'draft', austria: 'draft', france: 'draft', switzerland: 'draft' })
  expect(await m.file(id, FILE)).toBeUndefined()
  const france = await m.entry(id, FRANCE)
  expect(france).toMatchObject({ inPackage: false, blocks: ['rule_first'] })
  expect((await m.refused(id, FRANCE, { decision: 'approve', seen: france.digest!, revision: france.revision }, boss)).reason).toBe('rule_first')
  // a change outside the package reaches the rule that names it
  await m.decide(id, FRANCE, { decision: 'change', revision: france.revision, content: { ...france.content, title: 'France and Monaco', values: ['FR', 'MC'] } }, admin)
  expect(((await m.entry(id, RULE)).content.table as { variants: { of: unknown[] } }).variants.of[2]).toEqual({ id: 'france', title: 'France and Monaco', values: ['FR', 'MC'] })
  const swiss = await m.entry(id, SWITZERLAND)
  await m.decide(id, SWITZERLAND, { decision: 'reject', revision: swiss.revision, note: 'No', means: 'out' }, admin)
  await m.approve(id, RULE, boss)
  expect(await saysOf(id)).toEqual(['approved', 'austria draft', 'france draft'])
  expect((await m.entry(id, AUSTRIA)).digest).toBe(digests[0])
  expect(await statesOf(id)).toEqual({ basis: 'approved', austria: 'draft', france: 'draft', switzerland: 'removed' })
})

test('several variants that are not about money are approved with one click, in one version of the file', async () => {
  const { boss, anna } = people()
  const plain = `id: greeting
title: How do we greet?
input: { type: object, properties: { country: { type: string, title: Country }, hour: { type: integer, title: Hour } }, required: [country, hour] }
output: { type: object, properties: { words: { type: string, title: Words } }, required: [words] }
table:
  rows:
    - { id: early, when: { hour: { less: 12 } }, then: { words: Good morning } }
  otherwise: { words: Good day }
  variants:
    by: country
    of:
      - { id: bavaria, title: Bavaria, values: [BY], otherwise: { then: { words: Servus } }, state: draft }
      - { id: hamburg, title: Hamburg, values: [HH], cells: { early: { then: { words: Moin } } }, otherwise: { then: { words: Moin } }, state: draft }
state: draft
source: { kind: person, ref: The front desk }
owner: role:front-desk
valid: { from: 2028-01-01, until: null }
`
  const path = 'ontology/rules/greeting.yaml'
  const id = await m.project([...filesFor(anna), { path, content: plain }])
  const seen = async (key: string) => { const { digest, revision } = await m.entry(id, key); return { ...keyOf(key), seen: digest!, revision } }
  const both = ['variant/greeting.bavaria', 'variant/greeting.hamburg']
  const approve = async (keys: string[]) => m.w.call(boss, 'POST', m.url(id, '/approvals'), { entries: await Promise.all(keys.map(seen)) })
  // one about money is never among them, also when the variant itself names no amount
  const mixed = await approve([...both, FRANCE])
  expect([mixed.status, mixed.body.error.details]).toMatchObject([409, { reason: 'some', entries: [{ ...keyOf(FRANCE), reason: 'alone' }] }])
  const all = StudioMapApproved.parse((await approve(['rule/greeting', ...both])).body)
  expect(all).toMatchObject({ approved: ['rule/greeting', ...both].map(keyOf), version: 2 })
  const value = valueOfFile(path, new TextEncoder().encode((await m.file(id, path))!)) as { state: string; table: { variants: { of: { state: string }[] } } }
  expect([value.state, ...value.table.variants.of.map(({ state }) => state)]).toEqual(['approved', 'approved', 'approved'])
})
