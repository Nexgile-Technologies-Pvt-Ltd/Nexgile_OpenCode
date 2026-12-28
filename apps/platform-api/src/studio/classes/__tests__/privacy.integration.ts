/** What an export holds of the marked cases of a step, and what becomes of them with a person and with their project (FLW-6). Run by `bun run test:platform studio/classes`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { CLASS_CASES_FILE, classCasesPart } from '../privacy.ts'
import { classesWorld, type ClassesWorld } from './classes-world.ts'

setDefaultTimeout(60_000)

let w: ClassesWorld
let A: ClassesWorld['A']
let org: string
beforeAll(async () => {
  w = await classesWorld('class-privacy')
  ;({ A } = w)
  org = w.j.m.c.orgA.id
})
afterAll(async () => {
  closePackageReading()
  await w?.j.m.w.deps.studioLink.close()
  await w?.j.m.w.close()
})

async function part(run: (ctx: ExportPartContext) => Promise<void>, over: object = {}): Promise<{ files: Record<string, any>; counts: Record<string, number> }> {
  const files: Record<string, any> = {}
  const counts: Record<string, number> = {}
  const archive = {
    addRedactedJson: (name: string, value: unknown) => void (files[name] = value),
    async addStream(name: string, stream: ReadableStream<Uint8Array>) {
      files[name] = await new Response(stream).text()
    },
  }
  await run({ db: w.j.m.w.t.db, orgId: org, userId: A.owner.userId, archive, signal: new AbortController().signal, count: (name: string, n: number) => (counts[name] = n), ...over } as unknown as ExportPartContext)
  return { files, counts }
}
const casesOf = async () => {
  const { files, counts } = await part(classCasesPart((tx, ctx, value) => w.j.m.w.deps.keys.decryptForOrg(tx, ctx, value)))
  return { lines: (files[CLASS_CASES_FILE] as string).split('\n').filter(Boolean).map((line) => JSON.parse(line)), count: counts.studioClassCases }
}

test('the export of the organisation holds each case with its text, its class and what the model said', async () => {
  expect((await casesOf()).lines).toEqual([])
  const [first, second] = [await w.project(), await w.project()]
  // more than one page of the part, over two steps, and only one of them was measured
  const cases = await w.letters(first, Array.from({ length: 70 }, (_, n) => (n === 0 ? null : 'order')))
  await w.add(second, Array.from({ length: 40 }, (_, n) => ({ of: { subject: `Subject ${n}` }, class: 'other' })))
  await w.measure(first)
  await w.answer(await w.order(), (index) => (index === 0 ? null : ['order', '0.90']))
  const { lines, count } = await casesOf()
  expect([lines.length, count]).toEqual([110, 110])
  expect(new Set(lines.map(({ id }) => id)).size).toBe(110)
  const at = (id: string) => lines.find((line) => line.id === id)
  expect(at(cases[0]!.id)).toMatchObject({ projectId: first, workflow: 'mailbox', step: 'sort', of: 'Letter 1 of Jonas Weber', class: null, said: null })
  expect(at(cases[1]!.id)).toMatchObject({ class: 'order', markedBy: A.editor.userId, said: { model: 'quick-1', class: null, score: null, reason: 'The model did not answer.' } })
  expect(at(cases[69]!.id)).toMatchObject({ said: { model: 'quick-1', class: 'order', score: '0.90', reason: 'It reads like order.' } })
  expect(lines.filter((line) => line.projectId === second).every(({ said, of }) => said === null && of.subject.startsWith('Subject'))).toBe(true)
})

test('the files of the tables say that a text is there, and not which one', async () => {
  for (const table of ['studio_class_cases', 'studio_class_measurements']) {
    const seen: Array<Record<string, any>> = []
    for (let after: Record<string, unknown> | null = null; ; after = seen.at(-1)!) {
      const page = (await w.j.m.w.t.db.withOrg(org, (tx) => STUDIO_TABLE_FILES[table]!.page(tx, after, 30), { name: 'test' })) as Array<Record<string, unknown>>
      if (page.length === 0) break
      seen.push(...page)
    }
    expect(seen).toHaveLength(table === 'studio_class_cases' ? 110 : 1)
    expect(Object.keys(seen[0]!)).toEqual([...STUDIO_TABLE_FILES[table]!.columns])
    expect(JSON.stringify(seen)).not.toMatch(/Jonas|reads like/)
  }
})

test("a person's own export says for which cases they said what is right, without the cases, and without the title of a project that is shut to them", async () => {
  const project = await w.project()
  const [one] = await w.letters(project, [null])
  await w.mark(project, one!.id, 'question', null, A.admin)
  const mine = async () => (await part(studioPersonalPart, { userId: A.admin.userId, orgId: null })).files['studio-class-cases.json'] as object[]
  expect(await mine()).toEqual([{ orgId: org, projectId: project, project: expect.any(String), workflow: 'mailbox', step: 'sort', caseId: one!.id, class: 'question', at: expect.any(String) }])
  await w.j.m.w.t.admin`update studio_projects set access = 'people' where id = ${project}`
  expect(await mine()).toMatchObject([{ project: null }])
  expect((await part(studioPersonalPart, { userId: A.viewer.userId, orgId: null })).files['studio-class-cases.json']).toEqual([])
})

test('a person whose account goes leaves marks of nobody', async () => {
  const project = await w.project()
  const [one] = await w.letters(project, [null])
  await w.mark(project, one!.id, 'question', null, A.admin)
  await w.j.m.w.t.admin`delete from users where id = ${A.admin.userId}`
  expect((await w.state(project)).cases[0]).toMatchObject({ class: 'question', markedBy: null, markedAt: expect.any(String) })
})
