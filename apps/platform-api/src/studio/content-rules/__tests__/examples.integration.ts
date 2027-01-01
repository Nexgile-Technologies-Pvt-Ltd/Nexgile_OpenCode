/**
 * SAF-2 on PostgreSQL: the examples that must stay right. Who writes and sees them, what a run says, what an approval asks for when one is broken, and the
 * ready beginnings. Run by `bun run test:platform studio/content-rules/__tests__/examples.integration`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { type MeaningFinder, MeaningsAway, processMeaningFinder } from '@nexgile/agent-runtime/content-checks/alone'
import { type OrganizationRules, RULE_BEGINNINGS } from '@nexgile/agent-spec/content-rules'
import { ORG_ROLES, STUDIO_RULE_TRY_LIMITS as L, StudioContentRulesPage, StudioRuleExampleConflict } from '@nexgile/platform-client'
import { callWith, mintToken } from '../../../../test/helpers/api-tokens.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { seal } from '../env.ts'
import { insertExample } from '../examples-store.ts'
import { EXAMPLE_LABEL } from '../examples.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)

let s: RulesWorld
let A: RulesWorld['A']
let finder: MeaningFinder
beforeAll(async () => {
  s = await rulesWorld('rules-examples')
  A = s.A
  finder = processMeaningFinder()
  s.r.m.w.deps.meaningFinder = finder
  await s.r.haveKey()
})
beforeEach(() => s.empty())
afterAll(async () => {
  closePackageReading()
  await finder?.close()
  await s?.r.m.w.close()
})

const db = () => s.r.m.w.t.admin
const orgA = () => s.r.m.c.orgA.id
const grace = () => s.r.m.c.members.B.owner
const VISIT: OrganizationRules = { content: { places: { input: { birth_date: 'hide' } } } }
const BIRTH = { text: 'Jonas, born 4 May 1980, is 46 years old.', hidden: ['4 May 1980'] }
const ORDER = { text: 'My order 4711 of 4 May has not arrived.' }
const states = (results: ReadonlyArray<{ state: string }>) => results.map(({ state }) => state)
const send = (who: Person | null, method: string, rest: string, body?: object, org?: string) => s.call(who, method, `/examples${rest}`, body, org)
const audits = async (): Promise<object[]> => (await db()`select details from audit_events where org_id = ${orgA()} and action = 'studio.rules.examples_changed' order by occurred_at desc, id desc`).map(({ details }: { details: object }) => details)
const FULL = { place: 'input', then: 'pass', waits: false, hidden: [], note: '' } as const
const wait = async (over: object = {}, who: Person = A.admin) => {
  const { id, revision } = (await s.page()).draft!.version
  return s.call(await s.r.fresh(who), 'POST', '/draft/approve', { id, revision, words: 'Looked at it.', ...over })
}

describe('written, changed and deleted', () => {
  test('one is there for everybody who may write or approve, with its text; everybody else sees that it is there', async () => {
    const made = await s.example({ ...BIRTH, note: 'A letter about a visit.' })
    expect(made).toMatchObject({ revision: 1, beginning: null, changed: { by: { id: A.admin.userId } }, example: { ...FULL, ...BIRTH, note: 'A letter about a visit.' } })
    for (const role of ORG_ROLES) {
      const { examples, mayWrite } = await s.examples(A[role])
      const isOne = role === 'owner' || role === 'admin'
      expect([role, examples.length, examples[0]!.example?.text ?? null, mayWrite]).toEqual([role, 1, isOne ? BIRTH.text : null, isOne])
    }
    const token = await mintToken(s.r.m.w, orgA(), A.owner, ['studio:read'])
    const asked = await callWith(s.r.m.w, token, 'GET', `/api/v1/orgs/${orgA()}/studio/content-rules/examples`)
    expect(asked.status).toBe(200)
    expect(asked.text).not.toContain('Jonas')
  })

  test('the text is encrypted in the table, and the record of the organisation says how many and not what', async () => {
    const { id } = await s.example(BIRTH)
    await send(A.admin, 'PUT', `/${id}`, { revision: 1, example: { ...FULL, ...ORDER } })
    // a second press finds nothing, and the record does not say that it did
    for (const status of [200, 404]) expect((await send(A.admin, 'DELETE', `/${id}`)).status).toBe(status)
    await s.example(BIRTH)
    const [row] = await db()`select t::text as row from studio_rule_examples t where org_id = ${orgA()}`
    expect(row.row).not.toContain('Jonas')
    expect(row.row).not.toContain(Buffer.from('Jonas').toString('hex'))
    expect((await audits()).slice(0, 4)).toEqual([
      { added: 1, changed: 0, deleted: 0, of: 1, beginning: null }, { added: 0, changed: 0, deleted: 1, of: 0, beginning: null },
      { added: 0, changed: 1, deleted: 0, of: 1, beginning: null }, { added: 1, changed: 0, deleted: 0, of: 1, beginning: null },
    ])
  })

  test('the same one twice is one, also from two people at once, and the same text that wants something else shows the one that is there', async () => {
    const before = (await audits()).length
    const [one, two] = await Promise.all([s.example(BIRTH), s.example(BIRTH, A.owner)])
    expect(one.id).toBe(two.id)
    expect((await audits()).length).toBe(before + 1)
    const other = await send(A.admin, 'POST', '', { ...FULL, ...BIRTH, hidden: [] })
    expect(other.status).toBe(409)
    expect(StudioRuleExampleConflict.parse(other.body.error.details)).toMatchObject({ reason: 'example_there', example: { id: one.id, example: BIRTH } })
    // at another place it is another example
    expect((await s.example({ ...BIRTH, place: 'to_model' })).id).not.toBe(one.id)
    expect((await s.examples()).examples).toHaveLength(2)
  })

  test('an emoji is one character, up to the longest text there is', async () => {
    const text = '🎉'.repeat(L.exampleChars)
    const { id } = await s.example({ ...BIRTH, text, hidden: [] })
    expect((await send(A.admin, 'PUT', `/${id}`, { revision: 1, example: { ...FULL, ...BIRTH, text: `${text.slice(2)}!`, hidden: [] } })).status).toBe(200)
    expect((await send(A.admin, 'POST', '', { ...FULL, ...BIRTH, text: `${text}!`, hidden: [] })).status).toBe(400)
  })

  test('two people change one: the second one sees what the first one wrote, and a second press changes nothing', async () => {
    const { id } = await s.example(BIRTH)
    const change = (revision: number, over: object, who = A.admin) => send(who, 'PUT', `/${id}`, { revision, example: { ...FULL, ...BIRTH, ...over } })
    expect((await change(1, { note: 'First.' })).body).toMatchObject({ revision: 2, example: { note: 'First.' } })
    expect((await change(1, { note: 'First.' })).body).toMatchObject({ revision: 2 })
    const late = await change(1, { note: 'Second.' }, A.owner)
    expect([late.status, late.body.error.details]).toMatchObject([409, { reason: 'example_changed', example: { revision: 2, example: { note: 'First.' } } }])
    expect((await change(2, { note: 'Second.' }, A.owner)).body).toMatchObject({ revision: 3, changed: { by: { id: A.owner.userId } } })
    // into the text of another one
    await s.example(ORDER)
    expect((await change(3, { ...ORDER, hidden: [] })).body.error.details).toMatchObject({ reason: 'example_there' })
    expect((await send(A.admin, 'DELETE', `/${id}`)).status).toBe(200)
    expect((await send(A.admin, 'DELETE', `/${id}`)).status).toBe(404)
    expect((await change(3, {})).status).toBe(404)
  })

  test('what is no example is said with its place, and nothing is kept', async () => {
    const wrong: object[] = [
      { hidden: ['5 May'] }, { hidden: [''] }, { text: '' }, { text: 'x'.repeat(L.exampleChars + 1), hidden: [] }, { place: 'nowhere' }, { then: 'hide' }, { note: 'x'.repeat(L.note + 1) }, { more: 1 },
      { hidden: Array.from({ length: L.hidden + 1 }, () => '4 May 1980') },
    ]
    for (const over of wrong) {
      const answer = await send(A.admin, 'POST', '', { ...FULL, ...BIRTH, ...over })
      expect([JSON.stringify(over).slice(0, 60), answer.status, answer.body.error.code]).toEqual([JSON.stringify(over).slice(0, 60), 400, 'validation_failed'])
    }
    const place = await send(A.admin, 'POST', '', { ...FULL, ...BIRTH, hidden: ['5 May'] })
    expect(place.body.error.details[0].path).toStartWith('hidden')
    expect((await s.examples()).examples).toEqual([])
  })

  test('only whoever writes the rules writes examples, and nobody of another organisation is told that one is there', async () => {
    const { id } = await s.example(BIRTH)
    for (const role of ['editor', 'viewer'] as const) {
      expect((await send(A[role], 'POST', '', { ...FULL, ...ORDER })).status).toBe(403)
      expect((await send(A[role], 'PUT', `/${id}`, { revision: 1, example: { ...FULL, ...ORDER } })).status).toBe(403)
      expect((await send(A[role], 'DELETE', `/${id}`)).status).toBe(403)
    }
    for (const org of [orgA(), s.r.m.c.orgB.id]) {
      const answers = [
        await send(grace(), 'PUT', `/${id}`, { revision: 1, example: { ...FULL, ...ORDER } }, org), await send(grace(), 'GET', '', undefined, org),
        await send(grace(), 'POST', '/run', { rules: 'newest', after: null }, org), await send(grace(), 'DELETE', `/${id}`, undefined, org),
      ]
      expect(answers.map(({ status }) => status)).toEqual(org === orgA() ? [404, 404, 404, 404] : [404, 200, 200, 404])
      expect(answers.map(({ text }) => text).join()).not.toContain('Jonas')
    }
    expect((await s.examples()).examples).toMatchObject([{ id, revision: 1 }])
  })
})

describe('a run of all of them', () => {
  test('says of each whether it is right with these rules, and why not', async () => {
    await s.example(BIRTH)
    await s.example(ORDER)
    await s.example({ text: 'Pay to DE89 3704 0044 0532 0130 00.', then: 'refuse' })
    await s.save(VISIT)
    const now = await s.run()
    expect(states(now.results)).toEqual(['broken', 'right', 'broken'])
    expect(now.results.map(({ faults }) => faults)).toEqual([[{ what: 'readable', words: '4 May 1980' }], [], [{ what: 'then', is: 'pass' }]])
    expect(states((await s.run('draft')).results)).toEqual(['right', 'right', 'broken'])
    // whoever may not see the examples is told which are broken, and not how
    expect((await s.run('newest', A.viewer)).results).toMatchObject([{ state: 'broken', faults: [] }, { state: 'right' }, { state: 'broken', faults: [] }])
  })

  test('there is none, and one that is gone meanwhile', async () => {
    expect(await s.run()).toEqual({ results: [], answers: 1, of: 0 })
    await s.example(BIRTH)
    const { id } = await s.example(ORDER)
    await s.example({ ...ORDER, place: 'to_model' })
    await send(A.admin, 'DELETE', `/${id}`)
    const rest = await send(A.admin, 'POST', '/run', { rules: 'newest', after: id })
    expect(rest.body).toMatchObject({ results: [{ state: 'right' }], of: 2, next: null })
    expect((await send(A.admin, 'POST', '/run', { rules: 9, after: null })).status).toBe(404)
    expect((await s.conflict(send(A.admin, 'POST', '/run', { rules: 'draft', after: null }))).reason).toBe('changed')
  })

  test('without the small models an example with a name says that nobody can tell, and the next run looks again', async () => {
    await s.save({ content: { places: { input: { name: 'hide' } } } })
    await s.example({ text: 'Hello, my name is Jonas Weber.', hidden: ['Jonas Weber'] })
    const { deps } = s.r.m.w
    const away = async () => Promise.reject(new MeaningsAway('too_little_memory'))
    deps.meaningFinder = { find: away, harms: away, places: away, whyNot: async () => 'too_little_memory', close: async () => undefined }
    try {
      expect(states((await s.run('draft')).results)).toEqual(['not_run'])
    } finally {
      deps.meaningFinder = finder
    }
    expect(states((await s.run('draft')).results)).toEqual(['right'])
  })

  test('1,000 of them, in parts, and a second time at once. One more has no room', async () => {
    const texts = Array.from({ length: L.examples }, (_, i) => ({ ...FULL, text: `Case ${i}: Jonas, born ${1 + (i % 28)} May 19${50 + (i % 50)}, asks for his order ${4_000 + i}.`, hidden: [`${1 + (i % 28)} May 19${50 + (i % 50)}`] }))
    await s.save(VISIT)
    // a person has no hour for this: the routes let nobody press so often
    const { deps } = s.r.m.w
    await deps.db.withOrg(orgA(), async (tx) => {
      for (const example of texts) {
        const id = Bun.randomUUIDv7()
        const sealed = await seal({ encryptForOrg: (...given) => deps.keys.encryptForOrg(...given) }, tx, EXAMPLE_LABEL, id, new TextEncoder().encode(JSON.stringify(example)))
        await insertExample(tx, { id, sealed, chars: example.text.length, from: null }, { userId: A.admin.userId, at: new Date(s.r.m.w.clock.now) })
      }
    }, { userId: A.admin.userId, name: 'test.examples' })
    const listed = performance.now()
    expect((await s.examples()).examples).toHaveLength(L.examples)
    const listMs = performance.now() - listed
    expect(await s.refused(send(A.admin, 'POST', '', { ...FULL, ...ORDER }))).toEqual([422, 'limit_reached', 'studio_rule_examples'])
    // one of them can still be changed, and there is a limit for all texts together
    const [one] = (await s.examples()).examples
    expect((await send(A.admin, 'PUT', `/${one!.id}`, { revision: 1, example: { ...one!.example!, note: 'The first one.' } })).status).toBe(200)
    await db()`update studio_rule_examples set chars = ${L.exampleChars} where org_id = ${orgA()} and id in (select id from studio_rule_examples where org_id = ${orgA()} and id <> ${one!.id} order by id limit ${L.examplesChars / L.exampleChars})`
    expect(await s.refused(send(A.admin, 'PUT', `/${one!.id}`, { revision: 2, example: { ...one!.example!, note: 'The very first one.' } }))).toEqual([422, 'limit_reached', 'studio_rule_examples_chars'])
    const took: number[] = []
    for (const _ of [1, 2]) {
      const from = performance.now()
      const all = await s.run('draft')
      took.push(performance.now() - from)
      expect(all.of).toBe(L.examples)
      expect(all.answers).toBeGreaterThanOrEqual(L.examples / L.run)
      expect(new Set(all.results.map(({ id }) => id)).size).toBe(L.examples)
      expect(states(all.results).filter((state) => state !== 'right')).toEqual([])
    }
    console.info(`1,000 examples: listed in ${Math.round(listMs)} ms, run in ${took.map(Math.round).join(' and ')} ms`)
    expect(listMs).toBeLessThan(1_000)
    expect(took[1]!).toBeLessThan(4_000)
  })
})

describe('an approval', () => {
  test('with every example right, the version says so', async () => {
    await s.example(BIRTH)
    await s.example(ORDER)
    await s.save(VISIT)
    await s.step(A.admin, 'ask')
    const page = StudioContentRulesPage.parse((await wait({}, A.owner)).body)
    expect(page.newest?.version.approved).toMatchObject({ words: 'Looked at it.', examples: { of: 2, broken: 0, notRun: 0, words: null } })
  })

  test('with a broken one it asks why, and the reason stays with the version and in the record', async () => {
    await s.example(BIRTH)
    await s.example(ORDER)
    await s.save({ content: { harm: { places: { input: { hate: 'refuse' } } } } })
    await s.step(A.admin, 'ask')
    const said = await s.conflict(wait({}, A.owner))
    expect(said).toMatchObject({ reason: 'examples_broken', examples: { of: 2, broken: 1, notRun: 0 } })
    expect((await s.page(A.owner)).draft?.version.state).toBe('asked')
    for (const despite of ['', '   ', 'x'.repeat(5_000)]) expect((await wait({ despite }, A.owner)).status).toBe(400)
    const page = StudioContentRulesPage.parse((await wait({ despite: 'The visit letters end this month.' }, A.owner)).body)
    expect(page.newest?.version.approved?.examples).toEqual({ of: 2, broken: 1, notRun: 0, words: 'The visit letters end this month.' })
    const [row] = await db()`select details from audit_events where org_id = ${orgA()} and action = 'studio.rules.approved' order by occurred_at desc, id desc limit 1`
    expect(row.details).toMatchObject({ examples: 2, examplesBroken: 1, examplesNotRun: 0 })
    // a viewer sees it too: it is why these rules hold
    expect((await s.page(A.viewer)).newest?.version.approved?.examples?.words).toBe('The visit letters end this month.')
  })

  test('an example that nobody could try needs a reason as well', async () => {
    await s.example({ text: 'Hello, my name is Jonas Weber.', hidden: ['Jonas Weber'] })
    await s.save({ content: { places: { input: { name: 'hide' } } } })
    await s.step(A.admin, 'ask')
    const { deps } = s.r.m.w
    const away = async () => Promise.reject(new MeaningsAway('too_little_memory'))
    deps.meaningFinder = { find: away, harms: away, places: away, whyNot: async () => 'too_little_memory', close: async () => undefined }
    try {
      const said = await s.conflict(wait({}, A.owner))
      expect(said).toMatchObject({ reason: 'examples_broken', examples: { of: 1, broken: 0, notRun: 1 } })
      expect(said.message).toStartWith('1 of the 1 examples could not be tried')
    } finally {
      deps.meaningFinder = finder
    }
    expect((await wait({}, A.owner)).status).toBe(200)
  })

  test('a reason that is not needed is not kept, and without examples nothing is said about them', async () => {
    await s.save(VISIT)
    await s.step(A.admin, 'ask')
    expect(StudioContentRulesPage.parse((await wait({ despite: 'Because.' }, A.owner)).body).newest?.version.approved?.examples).toBeNull()
    await s.example(BIRTH)
    await s.save({ ...VISIT, checks: { later: {} } })
    await s.step(A.admin, 'ask')
    expect(StudioContentRulesPage.parse((await wait({ despite: 'Because.' }, A.owner)).body).newest?.version.approved?.examples).toEqual({ of: 1, broken: 0, notRun: 0, words: null })
  })

  test('an example that somebody changes while they run is run again, and whoever wrote the version still cannot approve it', async () => {
    await s.example({ text: 'My order 4711 has not arrived.' })
    const { id } = await s.example({ text: 'Hello, my name is Jonas Weber.' })
    await s.save({ content: { places: { input: { birth_date: 'hide', name: 'hide' } } } })
    await s.step(A.admin, 'ask')
    const { deps } = s.r.m.w
    let changed = 0
    deps.meaningFinder = {
      ...finder,
      find: async (texts, signal) => {
        if (texts.some((text) => text.includes('Weber')) && changed++ === 0) await send(A.admin, 'PUT', `/${id}`, { revision: 1, example: { ...FULL, text: 'Hello, my name is Jonas Weber!', hidden: ['Jonas Weber'] } })
        return finder.find(texts, signal)
      },
    }
    try {
      expect(await s.refused(wait({}, A.admin))).toEqual([403, 'forbidden', 'edited_by_you'])
      expect(changed).toBe(0)
      // with the text of before it would be broken
      const answer = await wait({}, A.owner)
      expect([answer.status, answer.status === 200 ? '' : answer.text]).toEqual([200, ''])
      const page = StudioContentRulesPage.parse(answer.body)
      expect(changed).toBeGreaterThanOrEqual(2)
      expect(page.newest?.version.approved?.examples).toEqual({ of: 2, broken: 0, notRun: 0, words: null })
    } finally {
      deps.meaningFinder = finder
    }
  })

  test('whoever loses the right while the examples run approves nothing', async () => {
    await s.example({ text: 'Hello, my name is Jonas Weber.', hidden: ['Jonas Weber'] })
    await s.save({ content: { places: { input: { name: 'hide' } } } })
    await s.step(A.admin, 'ask')
    const { deps } = s.r.m.w
    const role = (is: string) => db()`update memberships set role = ${is} where org_id = ${orgA()} and user_id = ${A.bea.userId}`
    deps.meaningFinder = { ...finder, find: async (texts, signal) => { await role('viewer'); return finder.find(texts, signal) } }
    try {
      expect((await s.refused(wait({}, A.bea))).slice(0, 2)).toEqual([403, 'forbidden'])
      expect((await s.page()).draft?.version.state).toBe('asked')
    } finally {
      deps.meaningFinder = finder
      await role('admin')
    }
    expect((await wait({}, A.bea)).status).toBe(200)
  })

  test('a second press after it was signed is no mistake', async () => {
    await s.example(BIRTH)
    await s.save(VISIT)
    await s.step(A.admin, 'ask')
    const owner = await s.r.fresh(A.owner)
    const before: number = (await db()`select count(*)::int as n from audit_events where org_id = ${orgA()} and action = 'studio.rules.approved'`)[0].n
    const { draft } = await s.page()
    const body = { id: draft!.version.id, revision: draft!.version.revision, words: 'Yes.' }
    const [one, two] = await Promise.all([s.call(owner, 'POST', '/draft/approve', body), s.call(owner, 'POST', '/draft/approve', body)])
    expect([one.status, two.status]).toEqual([200, 200])
    expect((await db()`select count(*)::int as n from audit_events where org_id = ${orgA()} and action = 'studio.rules.approved'`)[0].n).toBe(before + 1)
  })
})

describe('ready beginnings', () => {
  const begin = async (name: string, who: Person = A.admin) => {
    const { draft, newest } = await s.page()
    return s.call(who, 'POST', `/beginnings/${name}`, { draft: draft && { id: draft.version.id, revision: draft.version.revision }, newest: newest?.version.number ?? null })
  }

  test('each of the five gives a draft with its 20 examples, all right', async () => {
    expect(RULE_BEGINNINGS.map(({ id }) => id)).toEqual(['bank', 'insurance', 'health', 'shop', 'public-office'])
    for (const { id, examples } of RULE_BEGINNINGS) {
      await s.empty()
      const page = StudioContentRulesPage.parse((await begin(id)).body)
      expect(page.draft?.version).toMatchObject({ number: 1, state: 'draft' })
      const { examples: kept } = await s.examples()
      expect(kept).toHaveLength(examples.length)
      expect(kept.every(({ beginning }) => beginning === id)).toBe(true)
      expect(states((await s.run('draft')).results).filter((state) => state !== 'right')).toEqual([])
    }
  })

  test('asked for once more after an answer that got lost, each of the five is there once, and nobody else has begun it', async () => {
    for (const { id, examples } of RULE_BEGINNINGS) {
      await s.empty()
      const ask = () => s.call(A.admin, 'POST', `/beginnings/${id}`, { draft: null, newest: null })
      const first = await ask()
      expect([id, first.status]).toEqual([id, 200])
      const again = await ask()
      expect([id, again.status, again.body.error?.details?.reason]).toEqual([id, 200, undefined])
      expect(again.body.draft.version).toEqual(first.body.draft.version)
      expect((await s.examples()).examples).toHaveLength(examples.length)
    }
  })

  test('pressed twice it changes nothing: what somebody changed stays so, and one that was deleted comes back', async () => {
    await begin('bank')
    const [first, second, third] = (await s.examples()).examples
    await send(A.admin, 'PUT', `/${first!.id}`, { revision: 1, example: { ...FULL, ...ORDER, note: 'Ours.' } })
    await send(A.admin, 'DELETE', `/${third!.id}`)
    const seen = await s.page()
    const page = StudioContentRulesPage.parse((await begin('bank')).body)
    expect(page.draft?.version.revision).toBe(seen.draft!.version.revision)
    expect((await s.examples()).examples.map(({ id }) => id)).toContain(second!.id)
    const { examples } = await s.examples()
    expect(examples).toHaveLength(20)
    expect(examples[0]!.example).toMatchObject({ ...ORDER, note: 'Ours.' })
    expect(examples.at(-1)!.example).toEqual(third!.example)
    expect(examples.map(({ example }) => example!.text)).not.toContain(first!.example!.text)
  })

  test('a text that is an example already does not come twice, and rules that hold already make no new version', async () => {
    const [, second] = RULE_BEGINNINGS[0]!.examples
    const ours = await s.example({ ...second!, note: 'Ours.' })
    await begin('bank')
    const { examples } = await s.examples()
    expect(examples).toHaveLength(20)
    expect(examples.filter(({ example }) => example!.text === second!.text)).toEqual([ours])
    await s.step(A.admin, 'ask')
    expect((await wait({}, A.owner)).status).toBe(200)
    await send(A.admin, 'DELETE', `/${examples.at(-1)!.id}`)
    const page = StudioContentRulesPage.parse((await begin('bank')).body)
    expect([page.newest?.version.number, page.draft]).toEqual([1, null])
    expect((await s.examples()).examples).toHaveLength(20)
  })

  test('on top of what is there nothing gets looser, and another beginning comes on top of it', async () => {
    await s.signed({ content: { places: { input: { iban: 'refuse', name: 'ask' } }, own: [{ name: 'Projects', words: ['Falcon'], then: 'refuse' }] } })
    // what the draft has already, and no version yet, is not lost either
    await s.save({ content: { places: { input: { iban: 'refuse', name: 'ask' } }, own: [{ name: 'Projects', words: ['Falcon'], then: 'refuse' }, { name: 'Plants', words: ['Kiel'], then: 'note' }] } })
    await begin('bank')
    await begin('health')
    const { draft } = await s.page()
    const { content } = draft!.rules as OrganizationRules
    expect(content?.places?.input).toMatchObject({ iban: 'refuse', name: 'ask' })
    expect(content?.own?.map(({ name }) => name)).toEqual(expect.arrayContaining(['Projects', 'Plants']))
    expect((await s.examples()).examples.length).toBeGreaterThan(20)
  })

  test('a name that is none, somebody who may not, a page that is old, and a version that waits', async () => {
    expect((await begin('zoo')).status).toBe(404)
    expect((await begin('bank', A.editor)).status).toBe(403)
    await s.save(VISIT)
    expect((await s.conflict(s.call(A.admin, 'POST', '/beginnings/bank', { draft: null, newest: null }))).reason).toBe('has_draft')
    await s.step(A.admin, 'ask')
    expect((await begin('bank')).status).toBe(409)
    // and then no examples came either
    expect((await s.examples()).examples).toEqual([])
  })
})
