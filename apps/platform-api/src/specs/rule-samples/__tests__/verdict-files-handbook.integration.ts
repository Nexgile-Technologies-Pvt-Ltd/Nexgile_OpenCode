/**
 * EAS-6 beside the old handbook (OLD-3 to OLD-5): what the table quotes of it, for whom, and after which question; what "the handbook is right" says
 * without more words; and who is named as the one who confirmed a rule in the files of the old system (OLD-7).
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { OldSystemView, OpenPointList, RuleSample, VerdictFile, VerdictFileView, type VerdictFileRow } from '@nexgile/platform-client'
import { VERDICT_FILE_WORDS } from '@nexgile/spec-model/verdict-words'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { handbook, insurance, pages, reader, refOf, SAYS } from '../../old-specs/__tests__/policies.ts'
import { A, add, answered, app, deps, org, P, scripted, useOldSpecsWorld, w, whole } from '../../old-specs/__tests__/world.ts'
import { ruleChecksEnv, startRuleChecks } from '../../rule-checks/service.ts'
import { startSuggestions, suggestionsEnv } from '../../suggestions.ts'
import { cellOf, columnOf, fillIn, open, saveExcel, type Opened } from '../verdict-files/__tests__/fill.ts'

setDefaultTimeout(240_000)
useOldSpecsWorld()

let stops: Array<() => void> = []
beforeAll(() => {
  stops = [startSuggestions(suggestionsEnv(deps)), startRuleChecks({ ...ruleChecksEnv(deps), now: () => w.clock.now })]
})
afterAll(() => {
  for (const stop of stops) stop()
})

const raw = (who: Person, method: string, path: string, body?: Uint8Array<ArrayBuffer>) =>
  app.fetch(`${BASE}${path}`, { method, headers: { ...authHeaders(who, new URL(BASE).origin), ...(body ? { 'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } : {}) }, ...(body ? { body } : {}) })

/** The insurance with its handbook compared, as an old system with a sample of all of its rules. */
async function sampled() {
  scripted.answer = reader()
  const s = await insurance()
  const file = await add(s, 'handbook-2009.pdf', handbook())
  await pages(file)
  const plan = await whole(s)
  expect([plan.state, plan.error]).toEqual(['done', null])
  const made = await app.call(P.editor, 'POST', `${org()}/spec-projects/${s.projectId}/old-system`, { name: 'Policies', repositoryIds: [s.connectionId] })
  const system = OldSystemView.parse(made.body).system!.id
  expect((await app.call(P.editor, 'PATCH', `${org()}/spec-projects/${s.projectId}/old-system/${system}`, { handbookId: plan.id })).status).toBe(200)
  const base = `${org()}/spec-projects/${s.projectId}/rule-samples`
  const drawn = await app.call(P.editor, 'POST', base, { systemId: system, goal: { share: 0.9, within: 0.05 }, personIds: [] })
  expect([drawn.status, drawn.body.error]).toEqual([201, undefined])
  return { ...s, file, base, sample: RuleSample.parse(drawn.body) }
}
const table = async (s: Awaited<ReturnType<typeof sampled>>, query = '', who = P.editor): Promise<Opened> => {
  const res = await raw(who, 'GET', `${s.base}/${s.sample.id}/workbook${query}`)
  expect(res.status).toBe(200)
  return open(new Uint8Array(await res.arrayBuffer()))
}

test('the table quotes the handbook at its rule, for those who may read it, and after they were asked', async () => {
  const s = await sampled()
  const out = await table(s)
  const at = (name: Parameters<typeof refOf>[0], o = out) => cellOf(o, o.rows.find((r) => cellOf(o, r, 'rule') === refOf(name))!, 'handbook')
  // where the handbook says otherwise the cell says so, and where it is
  expect(at('cancel')).toContain(`“${SAYS.cancel.text}”`)
  expect(at('cancel')).toContain(`(handbook-2009.pdf, ${VERDICT_FILE_WORDS.en.page} ${SAYS.cancel.page})`)
  expect(out.rows.some((r) => cellOf(out, r, 'handbook').startsWith(VERDICT_FILE_WORDS.en.handbookDiffers))).toBe(true)

  await readByOnly(w.t.admin, { orgId: A, projectId: s.projectId, fileId: s.file, people: [P.editor.userId] })
  const question = await app.call(P.editor, 'GET', `${s.base}/${s.sample.id}/workbook`)
  expect(answered(question)).toEqual([409, 'confirmation_required', 'restricted_sources'])
  const asked = await table(s, `?acceptRestricted=${encodeURIComponent(question.body.error.details.sources.mark)}`)
  expect(at('cancel', asked)).toContain(SAYS.cancel.text)
  // who may not read it gets the same rules without a word of it
  const without = await table(s, '', P.owner)
  expect([without.rows.length, columnOf(without, 'handbook')]).toEqual([out.rows.length, -1])
  expect(JSON.stringify(without)).not.toContain(SAYS.cancel.text)
  expect(JSON.stringify(without)).not.toContain('handbook-2009.pdf')
})

test('"the handbook is right" says what the handbook says, when the expert writes nothing more', async () => {
  const s = await sampled()
  const out = await table(s)
  const bytes = saveExcel(fillIn(out, ({ ref }) => (ref === refOf('cancel') ? { verdict: VERDICT_FILE_WORDS.en.verdicts.handbook } : { verdict: 'Right' })))
  const res = await raw(P.editor, 'POST', `${s.base}/${s.sample.id}/files?name=back.xlsx&expert=Kim`, bytes)
  expect(res.status).toBe(200)
  const view = VerdictFileView.parse(await res.json())
  const rows: VerdictFileRow[] = view.rows
  const cancel = rows.find((r) => r.rule?.ref === refOf('cancel'))!
  expect([cancel.answer, cancel.right, cancel.problem]).toEqual(['handbook', SAYS.cancel.text, null])
  const taken = await app.call(P.editor, 'POST', `${s.base}/${s.sample.id}/files/${view.file.id}/take`, { seen: view.file.seen })
  expect([taken.status, taken.body.error]).toEqual([200, undefined])
  expect(VerdictFile.parse(taken.body)).toMatchObject({ state: 'taken', waiting: 0 })
  const points = OpenPointList.parse((await app.call(P.editor, 'GET', `${org()}/spec-projects/${s.projectId}/open-points?state=open`)).body).items
  expect(points.filter((p) => p.kind === 'behaviour').map((p) => p.rule?.text)).toEqual([cancel.rule!.text])
})
