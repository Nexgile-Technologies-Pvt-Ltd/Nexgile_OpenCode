/** The rules for messages in what the platform asks a model by itself (CTL-13), against PostgreSQL: a wiki, a pull request, an environment. The provider writes down what it gets. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { isKeptFrom, type WikiModel, wikiModels } from '../../../wiki/model.ts'
import { group, give } from '../../rule-sets/__tests__/rules-world.ts'
import { A, app, B, change, ctx, EMAIL, HERON, make, makeSet, NAMES, openMessagesWorld, ownService, provider, service, turnMessages, w, withoutNames } from './messages-world.ts'

openMessagesWorld()
afterEach(() => turnMessages(true))
beforeEach(() => {
  w.clock.now += 60_000
})

const models = () => wikiModels(app.deps)
const mia = () => ctx.members.A.editor.userId
async function model(by: Parameters<ReturnType<typeof wikiModels>['of']>[2] = { userId: mia() }): Promise<WikiModel> {
  const one = await models().of(A(), null, by)
  if (!one) throw new Error('there is no model')
  return one
}
const ask = async (of: WikiModel, message: string, instructions = 'You write a page.') => {
  await of.ask({ instructions, message }, { signal: AbortSignal.timeout(20_000), maxTokens: 100 })
  return provider.asked.at(-1)!
}
const record = () => w.t.admin<{ rule: string; outcome: string; place: string; count: number; user: string | null }[]>`select rule_name as rule, outcome, place, count, user_id::text as user from message_rule_hits order by id`

describe('a question that the platform asks a model by itself', () => {
  test('has a sign where a rule found something, the same one in each question of this work, and the record has each find once', async () => {
    await make({ name: 'Addresses', what: EMAIL })
    const one = await model()
    const first = await ask(one, 'Owner: eva@acme.test')
    expect(first).toMatch(/^Owner: \[email 1 \w{5}\]$/)
    expect(await ask(one, 'Again eva@acme.test')).toBe(`Again ${first.slice('Owner: '.length)}`)
    expect(await ask(one, 'Now tom@acme.test')).toMatch(/^Now \[email 2 \w{5}\]$/)
    expect(await record()).toEqual([1, 1].map((count) => ({ rule: 'Addresses', outcome: 'hidden', place: 'platform', count, user: mia() })))
    expect(JSON.stringify(await w.t.admin`select message_rule_hits::text as all from message_rule_hits`)).not.toMatch(/eva@|tom@/)
  })

  test('nobody is asked: what a rule asks about, or refuses, has a sign too; a rule that only writes down changes nothing', async () => {
    const { rule } = await make({ name: 'Heron', what: HERON, then: 'ask' })
    expect(await ask(await model(), 'Project Heron starts')).toMatch(/^\[own 1 \w{5}\] starts$/)
    const changed = await change(rule, { looks: { what: HERON, then: 'refuse' } })
    expect(changed.status).toBe(200)
    expect(await ask(await model(), 'Project Heron starts')).toMatch(/^\[own 1 \w{5}\] starts$/)
    await change({ id: rule.id, version: rule.version + 1 }, { looks: { what: HERON, then: 'note' } })
    expect(await ask(await model(), 'Project Heron starts')).toBe('Project Heron starts')
    expect((await record()).map(({ outcome }) => outcome)).toEqual(['hidden_asked', 'refused', 'noted'])
  })

  test('the checking service hears nothing of it, and no model is asked for a subject', async () => {
    await make({ name: 'Ours', what: ownService() })
    await make({ name: 'Prices', what: { kind: 'subject', about: 'What a customer pays', everywhere: true }, then: 'refuse' })
    expect(await ask(await model(), 'Our prices rise by 4 %')).toBe('Our prices rise by 4 %')
    expect([service.asked, provider.asked.length]).toEqual([[], 1])
  })

  test('while nobody can look for names, a text with a rule that hides them goes to no model, and later it does', async () => {
    const { rule } = await make({ name: 'People', what: NAMES })
    const one = await model()
    await withoutNames(async () => {
      const work = await model()
      const error = await ask(work, 'Mail it to Petra Schneider').then(() => null, (error: unknown) => error)
      expect(error).toMatchObject({ name: 'ModelRefused', isPassing: true })
      expect(provider.asked).toEqual([])
      // a rule that only writes down stops nothing
      expect((await change(rule, { looks: { what: NAMES, then: 'note' } })).status).toBe(200)
      expect(await ask(await model(), 'Mail it to Petra Schneider')).toBe('Mail it to Petra Schneider')
    })
    expect(await ask(one, 'Mail it to Petra Schneider')).toMatch(/^Mail it to \[person 1 \w{5}\]$/)
  })

  test('a file that a rule names is left out, whatever the rule does with it but to write it down', async () => {
    const what = { kind: 'files' as const, names: ['*.xlsx', 'finance/**'] }
    const { rule } = await make({ name: 'Money', what, then: 'refuse' })
    const kept = (one: WikiModel) => ['src/a.ts', 'plan.xlsx', 'finance/2027/a.md'].filter((path) => isKeptFrom(one, path))
    const one = await model()
    for (let i = 0; i < 3; i++) expect(kept(one)).toEqual(['plan.xlsx', 'finance/2027/a.md'])
    await ask(one, 'About src/a.ts')
    await ask(one, 'Once more')
    await change(rule, { looks: { what, then: 'note' } })
    const next = await model()
    expect(kept(next)).toEqual([])
    await ask(next, 'About plan.xlsx')
    expect(await record()).toEqual(['refused', 'noted'].map((outcome) => ({ rule: 'Money', outcome, place: 'platform', count: 2, user: mia() })))
  })

  test('which rules count: those of the set of who asked, of nobody else, none of another organisation, and none without the switch', async () => {
    const set = await makeSet('Finance', {})
    await give(set, [{ kind: 'group', id: await group('Finance', [ctx.members.A.editor]) }])
    await make({ name: 'Addresses', what: EMAIL, setId: set.id })
    expect(await ask(await model(), 'eva@acme.test')).toContain('[email 1')
    expect(await ask(await model({ userId: ctx.members.A.admin.userId }), 'eva@acme.test')).toBe('eva@acme.test')
    expect(await ask(await model({}), 'eva@acme.test')).toBe('eva@acme.test')
    await make({ name: 'All addresses', what: EMAIL })
    expect(await ask(await model({}), 'eva@acme.test')).toContain('[email 1')
    expect((await record()).at(-1)).toMatchObject({ rule: 'All addresses', user: null })
    expect(await models().of(B(), null, {})).toBeNull()
    await turnMessages(false)
    const off = await model()
    expect([await ask(off, 'eva@acme.test'), off.leavesOut]).toEqual(['eva@acme.test', undefined])
  })
})
