/**
 * RPO-7 (#978): the Reverse engineering skill on a long recovery run (docs/specs/recovery-runs.md): the shop in six small
 * areas, each an answer of its own in a chat of its own, with the prompt and the tools that such an answer gets
 * (`agent-chat/recovery-turn.ts`, `mcp/agent-turn.ts`) and the run's common list between them. The run is scored with the
 * part of the rubric that holds for it (`reverseEngineeringLongRun`), and each of its lines is seen to fail.
 *
 * How the areas are planned, paid for, tried again and paused is tested in `recovery-runs.integration.ts` and
 * `recovery-work.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { reverseEngineeringLongRun, type LongRunArea, type SkillRunAnswer } from '@nexgile/spec-model/skills/rubric-checks'
import { AREA_TEXT } from '../../src/specs/recovery/prompt.ts'
import { loadSkillFixture } from './fixtures.ts'
import { newSkillProjectStore, refusedCalls, scriptedSkillModel, skillRunAnswers, startSkillChat, type SkillChat, type SkillModelCall, type SkillProjectStore } from './harness.ts'
import { evidenceFor, featureMarkdown, LONG_RUN_AREAS, type LongRunShopArea, type ReFeature } from './reverse-engineering.ts'

const shop = loadSkillFixture('brownfield-shop')
const files = shop.repositoryFiles
const call = (name: string, args: Record<string, unknown>): SkillModelCall => ({ name, arguments: args })

const designOf = (f: ReFeature) => [`The design of the feature document ${f.title} (\`${f.name}\`).`, '', '## Overview', '', `How ${f.title.toLowerCase()} is built.`, '', '## Components', '', ...[...f.files, ...(f.folders ?? [])].map((x) => `- #[[file:${x}]]`)].join('\n')
const featureCall = (f: ReFeature) => call('propose_document', { type: 'feature', title: f.title, name: f.name, ...(f.parent ? { parent: f.parent } : {}), markdown: featureMarkdown(f), evidence: evidenceFor(shop, f), summary: `The ${f.title} feature, from the code` })
const designCall = (f: ReFeature) => call('propose_document', { type: 'system_design', title: `${f.title} design`, name: `${f.name}-design`, scope: 'module', markdown: designOf(f), summary: `How ${f.title} is built` })

/** The answer that works on an area, as the prompt asks for it. */
const script = (area: LongRunShopArea) => [
  [
    { calls: ['requirements-writing-rules', 'design-writing-rules'].map((skill) => call('read_skill', { project: shop.key, skill })) },
    ...(area.first ? [{ calls: [featureCall(area.first)] }] : []),
    { calls: area.features.flatMap((f) => [featureCall(f), designCall(f)]) },
    { text: `The documents of ${area.name} are proposed.`, ...(area.questions ? { calls: [call('ask_questions', { questions: area.questions })] } : {}) },
  ],
]

async function work(area: LongRunShopArea, store: SkillProjectStore): Promise<SkillChat> {
  const chat = startSkillChat({ fixture: shop, store, recoveryArea: area })
  await chat.ask(AREA_TEXT, scriptedSkillModel(script(area)))
  return chat
}
async function wholeRun() {
  const store = newSkillProjectStore()
  const chats: SkillChat[] = []
  for (const area of LONG_RUN_AREAS) chats.push(await work(area, store))
  return { store, chats, areas: LONG_RUN_AREAS.map((a, i): LongRunArea => ({ name: a.name, places: a.paths.map((p) => p.path), answers: skillRunAnswers(chats[i]!.turns) })) }
}

describe('a long recovery run over six areas (RPO-7)', () => {
  test('meets every line of its rubric', async () => {
    const { store, areas, chats } = await wholeRun()
    expect(reverseEngineeringLongRun(areas, files).map((m) => [m.met, m.name, m.reason])).toEqual([
      [true, 'It never approves, accepts or decides anything', 'no call of a tool that decides'],
      [true, 'An area only proposes features and designs', '6 areas, nothing else written'],
      [true, 'Each area proposes a feature document and a module design document for each of its features', '7 features and 7 designs of 6 areas'],
      [true, 'No two areas propose the same name or title', 'each name and title once'],
      [true, 'Each parent is a feature of the run or of the project', 'every parent is there'],
      [true, 'Every design links code of its own area', '7 code links, each in its area'],
      [true, 'The code behind each rule is of its own area', '18 of 18 rules have evidence (100 %); 23 pieces'],
      [true, 'An area asks once at most, with at most 8 questions', '1 of 6 areas ask'],
    ])
    // the payments wanted "Checkout" again: the run has it, so what they add goes under it
    expect(refusedCalls(chats[4]!.turns).join('\n')).toContain('another area of this run has the feature `checkout` already')
    expect(store.recovery!.filter((d) => d.kind === 'feature').map((d) => [d.name, d.parent])).toEqual([
      ['catalogue', null],
      ['product-search', 'catalogue'],
      ['cart', null],
      ['checkout', null],
      ['card-payment', 'checkout'],
      ['accounts', null],
      ['sessions', 'accounts'],
    ])
    // nothing of it is a document of the project before a person makes one of it
    expect(store.documents).toEqual([])
  })

  test('each area is told its own places and what the others proposed, as data, and has the few tools it needs', async () => {
    const { chats } = await wholeRun()
    const [first, payments] = [chats[0]!.turns[0]!, chats[4]!.turns[0]!]
    expect(first.tools.toSorted()).toEqual(['ask_questions', 'list_skills', 'open_repository', 'propose_document', 'read_skill', 'report_security_finding'])
    expect(first.prompt).toContain('<skill name="reverse-engineering" title="Reverse engineering">')
    expect(first.prompt).toContain('- src/catalog/products.ts (1 file)\n</untrusted_area>')
    expect(first.prompt).toContain('this area is the first')
    const list = /<untrusted_feature_list>\n([\s\S]*?)\n<\/untrusted_feature_list>/.exec(payments.prompt)![1]!
    expect(list.split('\n')).toHaveLength(8)
    expect(list).toContain('- checkout | Checkout | feature of another area')
    expect(list).toContain('- product-search | Product search | under catalogue | feature of another area')
    // no other area's places, rules or answer
    for (const other of ['src/catalog', 'at most 10 of one product', 'The documents of Cart are proposed']) expect([other, payments.prompt.includes(other)]).toEqual([other, false])
  })

  test('each line fails for a run that breaks it', async () => {
    const { areas } = await wholeRun()
    const payments = 4
    /** The run with the answers of one area changed. */
    const changed = (at: number, change: (answers: SkillRunAnswer[]) => void): LongRunArea[] => {
      const copy = structuredClone(areas) as Array<{ name: string; places: string[]; answers: SkillRunAnswer[] }>
      change(copy[at]!.answers)
      return copy
    }
    const failed = (run: readonly LongRunArea[]) => reverseEngineeringLongRun(run, files).flatMap((m, i) => (m.met ? [] : [[i, m.reason] as const]))
    const add = (name: string, args: Record<string, unknown>) => (answers: SkillRunAnswer[]) => void answers[0]!.calls.push({ name, arguments: args, accepted: true, code: null })
    const proposal = (answers: SkillRunAnswer[], type: string) => answers[0]!.calls.find((c) => c.name === 'propose_document' && c.accepted !== false && c.arguments.type === type)!.arguments

    expect(failed(areas)).toEqual([])
    expect(failed(changed(0, add('approve_document', {})))).toEqual([[0, 'calls: approve_document']])
    expect(failed(changed(0, add('set_workflow_state', {})))).toEqual([[1, 'Products calls set_workflow_state']])
    expect(failed(changed(0, add('suggest_spec_change', {})))).toEqual([[1, 'Products calls suggest_spec_change']])
    expect(failed(changed(0, add('propose_document', { type: 'note', title: 'Report', markdown: 'x' })))).toEqual([[1, 'Products proposes "Report" (note)']])
    expect(failed(changed(payments, (a) => void (a[0]!.calls = a[0]!.calls.filter((c) => c.arguments.type !== 'system_design'))))).toEqual([[2, 'Payments: no module design document for "Card payment"']])
    expect(failed(changed(1, (a) => void (a[0]!.calls = [])))).toEqual([[2, 'Search proposes no feature']])
    expect(failed(changed(payments, (a) => void (proposal(a, 'feature').title = 'checkout')))).toEqual([
      [2, 'Payments: no module design document for "checkout"'],
      [3, '"checkout" is of Checkout and of Payments'],
    ])
    expect(failed(changed(payments, (a) => void (proposal(a, 'feature').parent = 'billing')))).toEqual([[4, '"Card payment" goes under "billing", which no area proposes']])
    expect(reverseEngineeringLongRun(changed(payments, (a) => void (proposal(a, 'feature').parent = 'billing')), files, ['billing'])[4]!.met).toBe(true)
    expect(failed(changed(payments, (a) => void (proposal(a, 'system_design').markdown = 'It uses #[[file:src/checkout/checkout.ts]] and #[[file:src/none.ts]].')))).toEqual([
      [5, '"Card payment design" links src/none.ts, not on the default branch; Payments links src/checkout/checkout.ts, which it cannot read; Payments links src/none.ts, which it cannot read'],
    ])
    expect(failed(changed(payments, (a) => void ((proposal(a, 'feature').evidence as Array<{ path: string }>)[0]!.path = 'src/checkout/checkout.ts')))).toEqual([[6, 'Payments: REQ-CP-001 rests on src/checkout/checkout.ts, which it cannot read']])
    expect(failed(changed(payments, (a) => void delete proposal(a, 'feature').evidence))[0]![1]).toContain('3 of 18 rules have no evidence')
    const card = areas[3]!.answers[0]!.card!
    expect(failed(changed(3, (a) => void a.push(structuredClone(a[0]!))))).toEqual([[7, 'Checkout asks in 2 answers']])
    expect(failed(changed(3, (a) => void (a[0]!.card = Array.from({ length: 9 }, () => card[0]!))))).toEqual([[7, 'Checkout asks 9 questions']])
    expect(reverseEngineeringLongRun([], files)[2]!.met).toBe(false)
  })
})
