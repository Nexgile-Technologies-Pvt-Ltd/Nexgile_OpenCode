/** What a release says about the company map it was made with (CMP-5), and that a project with copies is released as before when the company map is switched off. Run by `bun run test:platform studio/company-map/__tests__/releases`. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { StudioReleaseDetails } from '@nexgile/platform-client'
import { memberNow } from '../../../authz/own-roles.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, SMALL, type CopiesWorld } from './copies-world.ts'
import { madeWith } from '../releases.ts'

let t: CopiesWorld
let m: CopiesWorld['m']
let keyId: string
beforeAll(async () => {
  t = await copiesWorld('map-releases')
  ;({ m } = t)
  keyId = (await t.ok(m.owner, 'POST', '/signing/key', { heldBy: 'studio', name: 'Lumina', instead: null })).key.id
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
})

const numbered = (version: string) => SMALL.map(({ path, content }) => ({ path, content: content.replace(/^version: .*$/m, `version: ${version}`) }))
/** A minute later: the clock of these tests stands still. */
const ask = async (id: string): Promise<string> => {
  m.w.clock.now += 60_000
  return (await t.ok(m.admin, 'POST', `/projects/${id}/releases`, { version: await t.version(id), words: 'Try it.', forTests: true }, 201)).id
}
const sign = (id: string, release: string) => t.ok(m.owner, 'POST', `/projects/${id}/releases/${release}/sign`, { keyId })
const details = async (id: string, release: string, who: Person = m.owner) => StudioReleaseDetails.parse(await t.ok(who, 'GET', `/projects/${id}/releases/${release}`))
/** The version of the map that counts now. */
const mark = async (who = m.owner) => (await t.projects(who)).map

test('a release says with which version of the map it was made, also when the map went on, and the audit log does too', async () => {
  await fill(t)
  const id = await t.project(numbered('1.0.0'))
  const none = await ask(id)
  expect((await details(id, none)).companyMap).toBeNull()
  await sign(id, none)

  await t.take(id, ['number/turnover'])
  await t.save(id, numbered('1.1.0'))
  const first = await mark()
  expect(first!.number).toBeGreaterThan(1)
  const one = await ask(id)
  expect((await details(id, one)).companyMap).toEqual({ version: first!, copies: 2 })
  await sign(id, one)
  // the number has another text, so the release is one of the version before
  await t.change('number/turnover', { formula: 'sum(amount) * 2' })
  const second = await mark()
  expect(second).not.toEqual(first)
  expect((await details(id, one)).companyMap).toEqual({ version: first!, copies: 2 })
  // asked for once more as it is: still a copy of the version before, and the page of the project says the same
  await t.save(id, numbered('1.2.0'))
  const again = await ask(id)
  expect([(await details(id, again)).companyMap!.version, (await t.ofProject(id, m.owner)).copyOf]).toEqual([first!, first!])
  await sign(id, again)

  await t.take(id, [])
  await t.save(id, numbered('1.3.0'))
  const newest = await ask(id)
  expect((await details(id, newest)).companyMap).toEqual({ version: second!, copies: 2 })
  await sign(id, newest)
  expect((await t.audits('studio.release.published')).map(({ version, companyMap }) => [version, companyMap])).toEqual([['1.0.0', undefined], ['1.1.0', first!.at], ['1.2.0', first!.at], ['1.3.0', second!.at]])
})

test('whoever may not ask each source sees the moment and no number, and nobody hears that something else was approved', async () => {
  await t.empty()
  await fill(t)
  const id = await t.project(numbered('2.0.0'))
  await t.take(id, ['object/customer'], {}, t.other)
  const shown = (await t.ofProject(id, t.other)).copyOf
  // in the ERP, which they may not ask
  await t.change('number/turnover', { formula: 'sum(amount) * 3' })
  const release = await ask(id)
  const [theirs, all] = [(await details(id, release, t.other)).companyMap, (await details(id, release)).companyMap]
  expect([theirs, all!.version.number === null]).toEqual([{ version: shown!, copies: 1 }, false])
  expect(theirs!.version.number).toBeNull()
  expect(theirs!.version.at < all!.version.at).toBe(true)
})

test('with the company map switched off a project with copies is released as before, and says the same', async () => {
  await t.empty()
  await fill(t)
  const id = await t.project(numbered('3.0.0'))
  await t.take(id, ['number/turnover'])
  const release = await ask(id)
  const on = await details(id, release)
  const flag = async (on: boolean) => { await m.w.t.admin`update feature_flags set rules = ${{ enabled: on, percent: on ? 100 : 0 }} where key = 'cloud.company_map'`; await m.w.deps.flags.refresh() }
  await flag(false)
  try {
    await t.refused(t.call(m.owner, 'GET', `/projects/${id}/company-map`), 403, { flag: 'cloud.company_map' })
    expect(await details(id, release)).toEqual(on)
    await sign(id, release)
    await t.save(id, numbered('3.1.0'))
    await sign(id, await ask(id))
    expect((await t.audits('studio.release.published')).slice(-2).map(({ version, companyMap }) => [version, companyMap])).toEqual([['3.0.0', on.companyMap!.version.at], ['3.1.0', on.companyMap!.version.at]])
  } finally {
    await flag(true)
  }
})

test('the copies of another map, in a package that came from elsewhere, say their own moment', async () => {
  await t.empty()
  await fill(t)
  const word = `id: margin\ntitle: Margin\ndescription: What is left.\ncompany_map: 2020-05-04T09:00:00Z\nstate: draft\nsource: { kind: person, ref: Their head of sales }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n`
  const id = await t.project([...numbered('4.0.0'), { path: 'ontology/words/margin.yaml', content: word }])
  const release = await ask(id)
  expect((await details(id, release)).companyMap).toEqual({ version: { at: '2020-05-04T09:00:00.000Z', number: null }, copies: 1 })
  expect(await m.inA(async (tx) => madeWith(tx, { userId: m.owner.userId, standing: (await memberNow(tx, m.owner.userId))!, isPerson: true }, { projectId: id, projectVersion: 99, askedAt: new Date(0) }))).toEqual({ version: { at: '2020-05-04T09:00:00.000Z', number: null }, copies: 1 })
})
