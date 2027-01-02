/**
 * A knowledge base as a file, as a program saves it and takes it in again (docs/agents/knowledge-bases.md, "A base as a file"): out of one area with an access key, and into another one over the
 * routes that are there for every document. What is in the file, document by document, is tested in `packages/agent-runtime/src/knowledge-bases/__tests__/whole.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel } from '@nexgile/agent-runtime/testing'
import { unzipSync } from 'fflate'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(60_000)
const pathOf = (area: string, more = '') => `/api/v1/areas/${area}/knowledge-bases${more}`

let t: TestInstallation
let program: Program
/** Olga owns the bases in both areas, Sven only searches, Ada looks after both areas, and the key belongs to the area for tests. */
let people: Record<'olga' | 'sven' | 'ada' | 'nora' | 'key', TestCaller>
beforeAll(async () => {
  t = await createInstallation()
  const settings = t.settings()
  program = await t.start({ search: { models: madeUpModels(madeUpVectorModel()) } }, { ...settings, areas: settings.areas.map((area) => ({ ...area, features: ['knowledge'] })) })
  people = {
    olga: await addPerson(program, 'Olga', { finance: ['finance-head'], sales: ['finance-head'] }), sven: await addPerson(program, 'Sven', { finance: ['clerk'] }), ada: await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] }),
    nora: await addPerson(program, 'Nora', { sales: ['finance-head'] }), key: await addKey(program, 'finance', 'administrator'),
  }
  await good(call(program, people.ada, 'POST', pathOf('finance'), { id: 'refunds', title: 'Refund rules', owner: 'finance-head', searchers: ['clerk'] }), 201)
  await good(call(program, people.olga, 'POST', pathOf('finance', '/refunds/changes?wait=20'), {
    put: [
      { name: 'limits & more/50% ☂', title: 'Limits', text: '# Limits\n\nThe refund is 80 euros for a night.', fields: { country: ['DE'] }, address: 'https://intranet.example/limits', changedOn: '2026-11-02T08:00:00+01:00' },
      { name: 'salaries', text: '# Salaries\n\nOnly for the head.', readers: ['role:finance-head'] },
    ],
  }), 201)
  await good(call(program, people.olga, 'POST', pathOf('finance', '/refunds/questions'), { question: '=How much, "for a night"?', right: [{ document: 'limits & more/50% ☂', text: 'The refund is 80 euros for a night.' }] }), 201)
})
afterAll(() => t.drop())

async function good(answer: ReturnType<typeof call>, status = 200): Promise<any> {
  const { status: is, body } = await answer
  expect([is, body.error]).toEqual([status, undefined])
  return body
}
const save = (who: TestCaller, query = '', area = 'finance') => fetch(`${program.url}${pathOf(area, '/refunds/whole/file')}${query}`, { headers: who.headers })

describe('A saved knowledge base over HTTP', () => {
  test('is an archive with a name, and a program takes it in with what every program has', async () => {
    const look = await good(call(program, people.olga, 'GET', pathOf('finance', '/refunds/whole')))
    expect(look).toMatchObject({ version: 1, documents: 2, hidden: 0, fromSources: 0, fromCases: 0, lost: 0, parts: [{ after: null, to: null, documents: 2 }] })
    const answer = await save(people.olga, `?version=${look.version}`)
    expect([answer.status, answer.headers.get('content-type'), answer.headers.get('content-disposition')]).toEqual([200, 'application/zip', expect.stringContaining('filename="refunds-1.zip"')])
    const entries = unzipSync(new Uint8Array(await answer.arrayBuffer()))
    const said = JSON.parse(new TextDecoder().decode(entries['knowledge-base.json']))
    expect([said.kind, said.area, said.questions]).toEqual(['nexgile.knowledge-base', 'finance', 1])

    await good(call(program, people.ada, 'POST', pathOf('sales'), { id: said.base.id, title: said.base.title, owner: 'finance-head' }), 201)
    await good(call(program, people.olga, 'PATCH', pathOf('sales', '/refunds/settings'), said.base.settings))
    const put = []
    for (const { file, class: _, ...document } of said.documents) {
      const query = new URLSearchParams({ name: file.name, type: file.type, digest: file.digest })
      const given = await fetch(`${program.url}${pathOf('sales', '/refunds/files')}?${query}`, { method: 'POST', headers: { ...people.olga.headers, 'content-type': 'application/octet-stream' }, body: entries[file.at] as Uint8Array<ArrayBuffer> })
      const { changedOn, madeOn, ...more } = document
      put.push({ ...more, ...(changedOn && { changedOn }), ...(madeOn && { madeOn }), file: ((await given.json()) as { id: string }).id })
    }
    expect(await good(call(program, people.olga, 'POST', pathOf('sales', '/refunds/changes?wait=20'), { put }), 201)).toMatchObject({ version: 1, unreadable: 0 })
    const questions = await fetch(`${program.url}${pathOf('sales', '/refunds/questions/file')}`, { method: 'POST', headers: { ...people.olga.headers, 'content-type': 'text/csv' }, body: entries['questions.csv'] as Uint8Array<ArrayBuffer> })
    expect(await questions.json()).toEqual({ questions: 1, rows: 1, problems: [], isKept: true })

    const both = async (path: string, of: (body: any) => unknown) => [of(await good(call(program, people.olga, 'GET', pathOf('finance', `/refunds${path}`)))), of(await good(call(program, people.olga, 'GET', pathOf('sales', `/refunds${path}`))))]
    for (const [path, of] of [
      ['/documents', ({ documents }) => documents.map(({ name, title, address, changedOn, readers, type }: any) => ({ name, title, address, changedOn, readers, type }))],
      [`/document?${new URLSearchParams({ name: 'limits & more/50% ☂' })}`, ({ texts, fields }) => ({ texts, fields })],
      ['/questions', ({ questions: all }) => all.map(({ question, marks }: any) => ({ question, marks }))],
      ['/settings', ({ settings }) => settings],
    ] as Array<[string, (body: any) => unknown]>) {
      const [here, there] = await both(path, of)
      expect(there).toEqual(here)
    }
  })

  test('is for nobody who only searches, looks after the area, or works in another one, and what was taken stands in the record', async () => {
    const answers = async (who: TestCaller) => [(await call(program, who, 'GET', pathOf('finance', '/refunds/whole'))).status, (await save(who)).status]
    // an administrator and a key with that role see that the base is there, and read no text in it
    expect([await answers(people.sven), await answers(people.ada), await answers(people.key)]).toEqual([[403, 403], [403, 403], [403, 403]])
    for (const status of await answers(people.nora)) expect([403, 404]).toContain(status)
    const key = await addKey(program, 'finance', 'administrator')
    await good(call(program, people.ada, 'PATCH', pathOf('finance', '/refunds'), { editors: ['administrator'] }))
    const answer = await save(key)
    const said = JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(await answer.arrayBuffer()))['knowledge-base.json']))
    expect([said.documents.map(({ name }: any) => name), said.whole.hidden]).toEqual([['limits & more/50% ☂'], 1])
    const events = (await t.owner`select actor_id as by, details from area_events where type = 'base.saved' and area_id = 'finance' order by number desc limit 1`) as Array<{ by: string; details: object }>
    expect({ ...events[0] }).toEqual({ by: key.id, details: { base: 'refunds', version: 1, documents: 1 } })
  })

  test('says what is wrong with a wish', async () => {
    const wrong = async (query: string) => { const answer = await save(people.olga, query); return [answer.status, ((await answer.json()) as any).error.reason ?? null] }
    expect([await wrong('?version=99'), await wrong('?version=x'), await wrong(`?after=${'x'.repeat(600)}`)]).toEqual([[404, 'not_there'], [400, null], [400, null]])
    const empty = await save(people.olga, `?after=${encodeURIComponent('zzz')}`)
    expect(JSON.parse(new TextDecoder().decode(unzipSync(new Uint8Array(await empty.arrayBuffer()))['knowledge-base.json'])).documents).toEqual([])
  })
})
