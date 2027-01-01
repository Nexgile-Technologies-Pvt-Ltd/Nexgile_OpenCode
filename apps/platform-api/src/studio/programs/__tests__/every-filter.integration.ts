/** Every filter of every list of Studio shows what it says, alone and with each other one (#2215). What is asked and what has to come stands in `every-filter.ts`. Needs TEST_DATABASE_URL. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { filtersIn, forgottenOf } from '@nexgile/agent-runtime/testing'
import { STUDIO_ROUTE_IDS } from '../../../flags/registry.ts'
import { folded } from '../../../text-search/looked-for.ts'
import { ASKED, searchOf, VARIED, wrongOf } from './every-filter.ts'
import { fieldsOf, type FilledLists, fillLists, type Json, routeOf, rowsOf } from './filled-lists.ts'

setDefaultTimeout(120_000)

/** What has filters and is looked at somewhere else, or is no list. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  // the 20 nearest people or groups: below
  'studio.access.find': 'below', 'studio.groups.find': 'below', 'studio.units.find': 'below', 'studio.notes.people': 'below', 'studio.findings.people': 'below',
  'studio.findings.list': '`improve/all/__tests__/every-filter.integration.ts`', 'studio.findings.agents': 'the same', 'studio.findings.audit': 'the same', 'studio.findings.auditFile': 'the rows of the same question',
  'studio.findings.report': '`improve/all/__tests__/report.integration.ts`', 'studio.findings.reportFile': 'the same',
  'studio.registry.list': '`registry/__tests__/registry-list.integration.ts`', 'studio.registry.csv': 'the same', 'studio.registry.offerValues': '`registry/__tests__/registry-values.integration.ts`',
  'studio.allRuntimes.get': 'numbers of days: `all-runtimes/__tests__/all-runtimes.integration.ts`', 'studio.allRuntimes.csv': 'the same', 'studio.allRuntimes.use': '`all-runtimes/__tests__/use.integration.ts`', 'studio.allRuntimes.useFile': 'the same',
  'studio.builders.get': '`builders/__tests__/builders.integration.ts`', 'studio.builders.file': 'the same', 'studio.runtimes.numbers': 'numbers of days: `runtimes/__tests__`',
  'studio.companyMap.entries': '`company-map/__tests__/take.integration.ts`', 'studio.tries.chats': 'their titles are encrypted one by one: `tries/__tests__/try-chats.integration.ts`',
  'studio.contentRules.timeReport': '`content-rules/__tests__/time-report.integration.ts`', 'studio.contentRules.timeFile': 'the same', 'studio.answers.notRight': 'names what it is about: `answers/__tests__`', 'studio.projects.list': '`deleted` is another list: `projects/__tests__`',
  ...Object.fromEntries(['studio.units.sight', 'studio.units.lookAtMove', 'studio.pipeline.tests', 'studio.pipeline.release', 'studio.packages.list', 'studio.packages.get', 'studio.assistant.events', 'studio.store.compare', 'studio.given.compare', 'studio.skills.get', 'studio.skills.file',
    'studio.progress.list', 'studio.modelChoice.get', 'studio.trial.enter', 'studio.contentRules.setReport', 'studio.contentRules.measures', 'studio.map.source', 'studio.toolTexts.get', 'studio.versions.file', 'studio.versions.download', 'studio.versions.compare', 'studio.tests.files',
    'studio.tests.saved'].map((id) => [id, 'says which one, or how, and leaves nothing out of a list'])),
}

/** What a person chooses somebody from: those who are found first, without a second page. `of`: whom an entry is about, and whether an entry says everything that the search looks in. */
const NEAREST: Readonly<Record<string, { as?: 'editor'; groups?: true }>> = {
  'studio.access.find': { as: 'editor', groups: true }, 'studio.groups.find': {}, 'studio.units.find': { groups: true }, 'studio.notes.people': {}, 'studio.findings.people': {},
}

let filled: FilledLists
beforeAll(async () => {
  filled = await fillLists('every-filter', [...Object.keys(NEAREST), ...Object.keys(ASKED)], (_, at) => {
    // each of these fixtures makes the units anew
    at.set('studio.units.find', at.get('studio.units.people')!)
    return VARIED(at)
  })
}, 300_000)
afterAll(() => filled?.s.w.close(), 60_000)

test('each answer of Studio with a filter is looked at here or elsewhere, and so is each of its filters', () => {
  const having = STUDIO_ROUTE_IDS.filter((id) => routeOf(id).method === 'GET' && filtersIn(fieldsOf(routeOf(id).query)).length > 0)
  expect(having.filter((id) => !(id in ASKED) && !(id in ELSEWHERE))).toEqual([])
  expect(Object.keys(ELSEWHERE).filter((id) => id in ASKED || !(having as string[]).includes(id))).toEqual([])
  expect(Object.entries(ASKED).flatMap(([id, asked]) => forgottenOf(id, { asked, fields: fieldsOf(routeOf(id).query), search: searchOf(id) }))).toEqual([])
})

describe('what comes is what fits', () => {
  for (const id of Object.keys(ASKED)) {
    test(id, async () => {
      const { wrong, asked } = await wrongOf(filled, id)
      expect(wrong).toEqual([])
      expect(asked).toBeGreaterThan(1)
    })
  }
})

describe('whoever chooses a person finds them', () => {
  for (const [id, { as, groups }] of Object.entries(NEAREST)) {
    test(id, async () => {
      const ask = async (q: string): Promise<Json[]> => {
        const { status, body, text } = await filled.ask(id, { q }, filled.s.c.members.A[as ?? 'owner'])
        if (status !== 200) throw new Error(`${q}: ${status} ${text.slice(0, 300)}`)
        return rowsOf(id, body)
      }
      const all = (await filled.pagesOf('studio.access.people', null)).flatMap((page) => page.people as Json[])
      const named = (await filled.pagesOf('studio.groups.list', null)).flatMap((page) => page.groups as Json[])
      const wrong: string[] = []
      let found = 0
      for (const q of ['groß 1', 'GROSS 2', 'soren lukasz 3', 'Łukasz 41', "o'connor 1", 'O’CONNOR 2', 'kowalska 4', 'muller-ludenscheidt 5', 'İPEK', 'ipek yilmaz 2', '50 % _x\\y 7', '%', '_', '.*', 'nobody has this']) {
        const got = await ask(q)
        const has = (...texts: unknown[]) => texts.some((text) => folded(String(text ?? '')).includes(folded(q)))
        const want = [...all.filter(({ name, email }) => has(name, email)), ...(groups ? named.filter(({ name }) => has(name)) : [])].map((one) => one.id as string)
        const came = got.map((one) => (one.who ?? one).id as string)
        found += came.length
        const strange = came.filter((one) => !want.includes(one))
        if (strange.length > 0 || came.length !== new Set(came).size) wrong.push(`${q}: ${strange.length} of ${came.length} do not have it`)
        if (came.length < want.length && came.length < 20) wrong.push(`${q}: ${came.length} came, and ${want.length} have it`)
      }
      expect(wrong).toEqual([])
      expect(found).toBeGreaterThan(20)
    })
  }
})

test('the numbers beside the filters of the map are those of its list', async () => {
  for (const state of ['all', 'open', 'draft', 'tested', 'approved', 'outdated', 'removed']) {
    const pages = await filled.pagesOf('studio.map.list', 50, { state })
    const rows = pages.flatMap((page) => page.entries as Json[])
    const count = (values: unknown[]) => Object.fromEntries([...Map.groupBy(values.map(String), (one) => one)].map(([value, those]) => [value, those.length]).toSorted())
    const said = (facet: Json[]) => Object.fromEntries(facet.map(({ value, count: n }) => [String(value), n]).toSorted())
    expect([state, said(pages[0]!.facets.kinds), said(pages[0]!.facets.risks), said(pages[0]!.facets.owners), said(pages[0]!.facets.sources)])
      .toEqual([state, count(rows.map((row) => row.kind)), count(rows.map((row) => row.risk)), count(rows.map((row) => row.owner)), count(rows.flatMap((row) => row.sources))])
    if (state !== 'all' && state !== 'open') expect([state, pages[0]!.states[state]]).toEqual([state, rows.length])
  }
})
