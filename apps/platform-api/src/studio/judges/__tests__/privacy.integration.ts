/** What an export holds of the judges, and what becomes of them with a person and an organisation (QUA-1). Run by `bun run test:platform studio/judges/__tests__/privacy`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { studioPersonalPart } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { REAL_AREA, TEST_AREA, type MadeUpRuntime } from '../../runtimes/__tests__/made-up-runtime.ts'
import { JUDGE_ANSWERS_FILE, judgeAnswersPart } from '../privacy.ts'
import { COMPLETE, judgesWorld, type JudgesWorld } from './judges-world.ts'

setDefaultTimeout(60_000)

let j: JudgesWorld
let A: JudgesWorld['A']
let org: string
let runtime: MadeUpRuntime
beforeAll(async () => {
  j = await judgesWorld('judge-privacy')
  ;({ A } = j)
  org = j.m.c.orgA.id
  runtime = await j.runtime('Test machine', { areas: [REAL_AREA, { ...TEST_AREA, models: [{ role: 'judge', model: 'careful-1' }] }] })
})
afterAll(async () => {
  closePackageReading()
  await j?.m.w.deps.studioLink.close()
  await j?.m.w.close()
})

async function part(run: (ctx: ExportPartContext) => Promise<void>, over: object = {}): Promise<{ files: Record<string, any>; counts: Record<string, number> }> {
  const files: Record<string, any> = {}
  const counts: Record<string, number> = {}
  const archive = {
    addRedactedJson: (name: string, value: unknown) => {
      files[name] = value
    },
    async addStream(name: string, stream: ReadableStream<Uint8Array>) {
      files[name] = await new Response(stream).text()
    },
  }
  await run({ db: j.m.w.t.db, orgId: org, userId: A.owner.userId, archive, signal: new AbortController().signal, count: (name: string, n: number) => (counts[name] = n), ...over } as unknown as ExportPartContext)
  return { files, counts }
}
const answersOf = async () => {
  const { files, counts } = await part(judgeAnswersPart((tx, ctx, value) => j.m.w.deps.keys.decryptForOrg(tx, ctx, value)))
  return { lines: (files[JUDGE_ANSWERS_FILE] as string).split('\n').filter(Boolean).map((line) => JSON.parse(line)), counts }
}
const rowsOf = async (table: string) => {
  const seen: Array<Record<string, any>> = []
  for (let after: Record<string, unknown> | null = null; ; after = seen.at(-1)!) {
    const page = (await j.m.w.t.db.withOrg(org, (tx) => STUDIO_TABLE_FILES[table]!.page(tx, after, 1), { name: 'test' })) as Array<Record<string, unknown>>
    if (page.length === 0) return seen
    seen.push(...page)
  }
}

test('the export of the organisation holds each answer with its texts, its mark and what the judge said', async () => {
  expect((await answersOf()).lines).toEqual([])
  const { judge } = await j.judge(COMPLETE, { note: 'The first one.' }, A.admin)
  await j.write(judge.id, { ...COMPLETE, good_from: 3 }, 1)
  // more than one page of the part
  const { answers } = await j.add(judge.id, Array.from({ length: 41 }, (_, n) => ({ name: `Letter ${n}`, text: `Text ${n}`, input: 'Where is it?' })))
  await j.mark(judge.id, answers[0]!.id, 3, {}, A.admin)
  await j.add('tone', [{ name: 'For a ready one', text: 'Hello.' }])
  const project = await j.project()
  await j.measure(project, judge.id, runtime)
  const order = await j.taken(runtime)
  await runtime.answer(order.id, { result: { model: 'careful-1', cost_usd: '0.01', answers: [{ id: answers[0]!.id, said: [{ result: 2, reason: 'No date.' }] }] } })

  const { lines, counts } = await answersOf()
  expect([lines.length, counts]).toEqual([42, { studioJudgeAnswers: 42 }])
  expect(lines[0]).toMatchObject({ id: answers[0]!.id, of: judge.id, name: 'Letter 0', text: 'Text 0', input: 'Where is it?', mark: 3, markedOn: 'points:3', markedBy: A.admin.userId, judge: { version: 2, results: [2], reasons: ['No date.'] } })
  expect(lines[1]).toMatchObject({ name: 'Letter 1', mark: null, judge: null })
  expect(lines.at(-1)).toMatchObject({ of: 'tone', name: 'For a ready one' })

  expect((await rowsOf('studio_judges')).map(({ name, version }) => [name, version])).toEqual([[judge.name, 2]])
  expect((await rowsOf('studio_judge_versions')).map(({ version, title, file }) => [version, title, (file as string).includes('question:')])).toEqual([[1, COMPLETE.title, true], [2, COMPLETE.title, true]])
  expect(await rowsOf('studio_judge_answers')).toHaveLength(42)
  // what is encrypted is not in the tables, in whatever form
  expect(Object.keys((await rowsOf('studio_judge_answers'))[0]!).filter((name) => name.includes('encrypted'))).toEqual([])
  expect(await rowsOf('studio_judge_measurements')).toMatchObject([{ version: 2, project_id: project, state: 'done', model: 'careful-1' }])
  expect(Object.keys((await rowsOf('studio_judge_measurements'))[0]!).filter((name) => name.includes('encrypted'))).toEqual([])
})

test("a person's own export says which judges they wrote and which answers they marked", async () => {
  const { files } = await part(studioPersonalPart, { userId: A.admin.userId, orgId: null })
  expect(files['studio-judges.json']).toMatchObject([{ orgId: org, title: COMPLETE.title, version: 1, words: 'The first one.' }, { orgId: org, title: COMPLETE.title, mark: 3 }])
  expect(JSON.stringify(files['studio-judges.json'])).not.toContain('Text 0')
  expect((await part(studioPersonalPart, { userId: A.viewer.userId, orgId: null })).files['studio-judges.json']).toEqual([])
})

test('a person whose account goes leaves judges and marks of nobody', async () => {
  const { judge } = await j.judge({ ...COMPLETE, title: 'Of somebody who left' }, {}, A.admin)
  const { answers: [one] } = await j.add(judge.id, [{ name: 'One', text: 'One' }], A.admin)
  await j.mark(judge.id, one!.id, 3, {}, A.admin)
  await j.m.w.t.admin`delete from users where id = ${A.admin.userId}`
  expect(await j.inList(judge.id)).toMatchObject({ title: 'Of somebody who left', writtenBy: null, marked: 1 })
  expect((await j.answers(judge.id)).answers[0]).toMatchObject({ mark: 3, markedBy: null, markedAt: expect.any(String) })
})
