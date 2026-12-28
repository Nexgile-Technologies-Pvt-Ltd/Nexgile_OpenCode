/** What an export holds of the content rules, and what becomes of them with a person (SAF-1). Run by `bun run test:platform studio/content-rules/__tests__/privacy`. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readRulesFile } from '@nexgile/agent-spec/content-rules'
import { STUDIO_TABLE_FILES } from '../../../privacy/export-studio-tables.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { addMember } from '../../../../test/helpers/two-orgs.ts'
import { forgetWriter, studioPersonalPart } from '../../privacy.ts'
import { closePackageReading } from '../../reading/index.ts'
import { CONTENT_RULES_FILE, contentRulesPart, RULE_EXAMPLES_FILE, ruleExamplesPart } from '../privacy.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(60_000)

let s: RulesWorld
let org = ''
beforeAll(async () => {
  s = await rulesWorld('rules-privacy')
  org = s.r.m.c.orgA.id
  await s.r.haveKey()
})
afterAll(async () => {
  closePackageReading()
  await s?.r.m.w.close()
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
  await run({ db: s.r.m.w.t.db, orgId: org, userId: s.A.owner.userId, archive, signal: new AbortController().signal, count: (name: string, n: number) => (counts[name] = n), ...over } as unknown as ExportPartContext)
  return { files, counts }
}
const rulesFile = async () => {
  const { files, counts } = await part(contentRulesPart((tx, ctx, value) => s.r.m.w.deps.keys.decryptForOrg(tx, ctx, value)))
  return { lines: (files[CONTENT_RULES_FILE] as string).split('\n').filter(Boolean).map((line) => JSON.parse(line)), counts }
}
const list = (n: number) => ({ content: { own: [{ name: 'Names of projects', words: [`Falcon-${n}`], secret: true }] } })

test('the export of the organisation holds every version with its rules, and the tables hold nothing that is encrypted', async () => {
  expect(await rulesFile()).toEqual({ lines: [], counts: { studioContentRules: 0 } })
  // more than one page of the part
  for (let n = 1; n <= 11; n++) await s.signed(list(n))
  await s.save(list(12))
  const { lines, counts } = await rulesFile()
  expect(counts).toEqual({ studioContentRules: 12 })
  expect(lines.map(({ number, state, rules }) => [number, state, rules.content.own[0].words[0]])).toEqual(Array.from({ length: 12 }, (_, i) => [i + 1, i < 11 ? 'signed' : 'draft', `Falcon-${i + 1}`]))

  const rows: Array<Record<string, unknown>> = []
  for (let after: Record<string, unknown> | null = null; ; after = rows.at(-1)!) {
    const page = (await s.r.m.w.t.db.withOrg(org, (tx) => STUDIO_TABLE_FILES.studio_content_rules!.page(tx, after, 5), { name: 'test' })) as Array<Record<string, unknown>>
    if (page.length === 0) break
    rows.push(...page)
  }
  expect(rows).toHaveLength(12)
  expect(Object.keys(rows[0]!).filter((name) => name.includes('encrypted'))).toEqual([])
  expect(JSON.stringify(rows)).not.toContain('Falcon')
})

test("a person's own export says what they did with the rules, in their words, and never the rules", async () => {
  await s.step(s.A.admin, 'ask', { words: 'Because of the new project.' })
  await s.step(s.A.owner, 'refuse', { words: 'Not yet.' })
  const steps = async (who: { userId: string }) => (await part(studioPersonalPart, { userId: who.userId, orgId: null })).files['studio-content-rules.json'] as Array<{ version: number; step: string; words: string | null }>
  const [adam, olivia] = [await steps(s.A.admin), await steps(s.A.owner)]
  expect(adam.filter(({ version }) => version === 1).map(({ step }) => step)).toEqual(['changed', 'asked'])
  expect(olivia.filter(({ version }) => version === 1).map(({ step }) => step)).toEqual(['approved', 'signed'])
  expect(olivia.at(-1)).toMatchObject({ orgId: org, version: 12, step: 'refused', words: 'Not yet.' })
  expect(await steps(s.A.viewer)).toEqual([])
  expect(JSON.stringify([adam, olivia])).not.toContain('Falcon')
})

test('the examples stand in the export of the organisation with their texts, and in that of a person without them, with why they approved a broken one', async () => {
  const added = []
  // more than one page of the part
  for (let n = 1; n <= 101; n++) {
    s.r.m.w.clock.now += 6_000
    added.push(await s.example({ text: `Falcon-${n} is late.`, hidden: [`Falcon-${n}`] }))
  }
  await s.r.m.w.call(s.A.owner, 'PUT', `/api/v1/orgs/${org}/studio/content-rules/examples/${added[0]!.id}`, { revision: 1, example: { ...added[0]!.example!, note: 'Ours.' } })
  const { files, counts } = await part(ruleExamplesPart((tx, ctx, value) => s.r.m.w.deps.keys.decryptForOrg(tx, ctx, value)))
  const lines = (files[RULE_EXAMPLES_FILE] as string).split('\n').filter(Boolean).map((line) => JSON.parse(line))
  expect(counts).toEqual({ studioRuleExamples: 101 })
  expect(lines[0]).toEqual({ id: added[0]!.id, beginning: null, place: 'input', text: 'Falcon-1 is late.', then: 'pass', waits: false, hidden: ['Falcon-1'], note: 'Ours.' })
  expect(new Set(lines.map(({ text }) => text)).size).toBe(101)

  const rows = (await s.r.m.w.t.db.withOrg(org, (tx) => STUDIO_TABLE_FILES.studio_rule_examples!.page(tx, null, 500), { name: 'test' })) as object[]
  expect(rows).toHaveLength(101)
  expect(JSON.stringify(rows)).not.toContain('Falcon')

  await s.step(s.A.admin, 'ask')
  await s.step(await s.r.fresh(s.A.owner), 'approve', { despite: 'The examples are of last year.' })
  const steps = async (who: { userId: string }) => (await part(studioPersonalPart, { userId: who.userId, orgId: null })).files['studio-content-rules.json'] as Array<{ version: number | null; step: string; words: string | null }>
  const [adam, olivia] = [await steps(s.A.admin), await steps(s.A.owner)]
  expect(adam.filter(({ version }) => version === null).map(({ step }) => step)).toEqual(Array(101).fill('example_added'))
  expect(olivia.filter(({ version }) => version === null)).toMatchObject([{ step: 'example_changed', words: null }])
  expect(olivia.filter(({ step }) => step === 'approved_with_broken_examples')).toMatchObject([{ version: 12, words: 'The examples are of last year.' }])
  expect(JSON.stringify([adam, olivia])).not.toContain('Falcon')
  await s.empty()
  for (let n = 1; n <= 11; n++) await s.signed(list(n))
  await s.save(list(12))
})

test('when an account goes, what the person did stays without a name, and somebody who wrote in it is still not enough', async () => {
  const { w } = s.r.m
  const kim = await w.signIn(`kim-${Date.now().toString(36)}@a.test`)
  await addMember(w, org, kim, 'admin')
  await s.step(s.A.admin, 'discard')
  await s.save(list(13), kim)
  // SAF-2
  const mine = await s.example({ text: 'Falcon-13 is late.', then: 'pass' }, kim)
  await s.example({ text: 'Falcon-14 is late.' }, s.A.admin)
  await forgetWriter(w.t.db, kim.userId)
  await w.t.admin`delete from users where id = ${kim.userId}`
  expect((await s.examples()).examples).toMatchObject([{ id: mine.id, changed: { by: null }, example: { text: 'Falcon-13 is late.' } }, { changed: { by: { id: s.A.admin.userId } } }])
  await w.t.admin`delete from studio_rule_examples`
  const { draft } = await s.page()
  expect(draft!.version).toMatchObject({ number: 12, writers: [], changed: { by: null } })
  await s.step(s.A.admin, 'ask')
  const { newest } = await s.step(await s.r.fresh(s.A.owner), 'approve')
  expect(newest!.version.number).toBe(12)
  // the signed file says that somebody wrote it whose account is gone
  expect(await readRulesFile(await s.file(12))).toMatchObject({ written_by: ['person:deleted-account'], approved_by: `person:${s.A.owner.email}` })
  const rows = (await w.t.admin`select details from audit_events where org_id = ${org} and action = 'studio.rules.approved' order by occurred_at desc, id desc limit 1`) as Array<{ details: unknown }>
  expect(rows[0]!.details).toMatchObject({ number: 12, ofOneUnknown: true })
})
