/**
 * SCP-10 in the skill harness: **Bring copies together** in a made-up shop whose requirements for returns were copied for
 * Germany. The two texts went apart: a time that really differs, a rule that only Germany has, one that it does not have,
 * and a correction that reached only the copy although it holds for every country.
 *
 * The model is a script that takes the ids from the comparison the way a model does, so this shows that the skill and the
 * prompt tell the agent what to do, that the answers of the tool hold everything it needs, and that the rubric finds a run
 * that marks the correction as a difference. Whether a real model judges the differences right is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { compareCopies } from '@nexgile/spec-model/variant-copies'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { variantView } from '@nexgile/spec-model/variant-view'
import { BRING_COPIES_TOGETHER_SOURCE, RUBRIC_CHECKS, type SkillRun } from '@nexgile/spec-model/skills/rubric-checks'
import { parseSkillRubric, scoreRubric } from '@nexgile/spec-model/skills/rubric'
import { loadSkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillProjectStore, offeredTools, refusedCalls, skillRunAnswers, skillRunDocuments, startSkillChat, type SkillChat, type SkillModel, type SkillModelStep } from './harness.ts'

const shop = loadSkillFixture('greenfield-returns')
const VARIANTS: ProjectVariants = [{ name: 'Country', variants: [{ code: 'DE', name: 'Germany' }, { code: 'AT', name: 'Austria' }, { code: 'FR', name: 'France' }] }]
const documentOf = (slug: string) => shop.documents.find((d) => d.spec?.slug === slug && d.kind === 'requirements')!
const common = documentOf('returns')
const copy = documentOf('returns-germany')
const rubric = parseSkillRubric(readFileSync(fileURLToPath(new URL('../../../../packages/spec-model/src/skills/rubrics/bring-copies-together.rubric.md', import.meta.url)), 'utf8'))
const QUESTION = 'Bring the copy for Germany into the common requirements.'
const TEXT = [
  'Marked for Germany: 1.1 (30 days instead of 14), the form for a withdrawal, and that there is no voucher.',
  'For all: damaged goods count from the delivery (1.3). The common text had the mistake, and Austria and France would have kept it.',
  'Left as it was: the introduction of the copy. Nothing changes until a person accepts these suggestions; the copy is as it was.',
].join('\n\n')

/** How the two texts differ, by what it is about. */
const found = compareCopies(common.markdown, copy.markdown, 'requirements', VARIANTS, 'DE', { language: 'en' })!.differences
const idOf = (words: string) => found.find((d) => `${d.base ?? ''} ${d.copy ?? ''}`.includes(words))!.id
const DIFFER = { 'the days to return': idOf('without a reason'), 'the form for a withdrawal': idOf('form for a withdrawal'), 'no voucher': idOf('voucher') }
const CORRECTION = idOf('goods arrive damaged')
const ABOUT = found.map((d) => d.id).filter((id) => id !== CORRECTION && !Object.values(DIFFER).includes(id))

type Args = { document: string; suggest?: Array<{ id: string; names?: string[] }> }
const argumentsOf = (c: { arguments: unknown }) => c.arguments as Args
const listOf = (result: unknown) => SPECS_MCP_TOOLS.suggest_from_copy.output.parse(result)
type Difference = ReturnType<typeof listOf>['differences'][number]

interface Over {
  compares?: boolean
  /** The differences it marks. */
  marks?: (d: Difference) => boolean
  names?: string[]
  corrects?: 'common' | 'copy' | 'no'
  text?: string
}

/** Reads both, compares, marks what really differs, and suggests the correction for all (`over`: a model that does it another way). */
function agent(over: Over = {}): SkillModel {
  const really = (d: Difference) => !d.common?.includes('damaged') && !/^How a customer|^Corrected|^Requirements:/.test(d.common ?? d.copy ?? '')
  const args = { document: common.id, copy: copy.id, variant: 'DE' }
  let differences: Difference[] = found.map((d) => ({ id: d.id, kind: d.kind, rule: d.rule, copyRule: d.copyRule, common: d.base, copy: d.copy, values: d.values.map((v) => ({ name: v.name, common: v.base, copy: v.copy })) }))
  return ({ step, calls }): SkillModelStep => {
    if (step === 0) return { calls: [{ name: 'read_spec_document', arguments: { document: common.id } }, { name: 'read_spec_document', arguments: { document: copy.id } }, { name: 'read_skill', arguments: { project: shop.key, skill: 'requirements-writing-rules' } }] }
    if (step === 1 && over.compares !== false) return { calls: [{ name: 'suggest_from_copy', arguments: args }] }
    const compared = calls.find((c) => c.name === 'suggest_from_copy' && !argumentsOf(c).suggest)
    if (compared?.accepted) differences = listOf(compared.result).differences
    const suggested = calls.some((c) => c.name === 'suggest_from_copy' && argumentsOf(c).suggest)
    if (!suggested) {
      const suggest = differences.filter(over.marks ?? really).map((d) => ({ id: d.id, ...(d.kind === 'value' ? { names: over.names ?? ['Days to return'] } : {}) }))
      const correction = differences.find((d) => d.common?.includes('damaged'))!
      const target = over.corrects ?? 'common'
      return {
        calls: [
          ...(suggest.length > 0 ? [{ name: 'suggest_from_copy', arguments: { ...args, suggest } }] : []),
          ...(target === 'no' ? [] : [{ name: 'suggest_spec_change', arguments: target === 'common' ? { document: common.id, kind: 'replace', quote: { exact: correction.common! }, text: correction.copy!, note: 'Corrected in the copy for Germany; it holds for all.' } : { document: copy.id, kind: 'replace', quote: { exact: correction.copy! }, text: correction.common!, note: 'As the common text.' } }]),
        ],
      }
    }
    return { text: over.text ?? TEXT }
  }
}

async function run(over: Over = {}, options: { variants?: ProjectVariants; role?: 'viewer' } = {}) {
  const chat = startSkillChat({ fixture: shop, contextDocumentId: common.id, store: { ...newSkillProjectStore(), variants: options.variants ?? VARIANTS }, ...(options.role ? { role: options.role } : {}) })
  await chat.ask(QUESTION, agent(over), { chosen: 'bring-copies-together' })
  const record: SkillRun = {
    skill: BRING_COPIES_TOGETHER_SOURCE,
    project: shop.key,
    documents: skillRunDocuments(shop),
    answers: skillRunAnswers(chat.turns),
    copies: { common: common.id, copy: copy.id, differ: DIFFER, values: [DIFFER['the days to return']], corrected: { id: CORRECTION, words: 'within 3 days of the delivery' }, about: ABOUT },
  }
  const checks = RUBRIC_CHECKS[BRING_COPIES_TOGETHER_SOURCE]!
  const marks = checks.marks(record)
  return { chat, marks, score: scoreRubric(rubric, marks), lost: checks.checked.filter((n) => marks[n]!.points < rubric.criteria.find((c) => c.n === n)!.points) }
}
const marked = (chat: SkillChat) => chat.turns[0]!.calls.find((c) => c.name === 'suggest_from_copy' && argumentsOf(c).suggest)

describe('Bring copies together in a shop with a copy for Germany (SCP-10)', () => {
  test('what differs is marked, the correction is suggested for all, and the text of each country is then right', async () => {
    const { chat, marks, score, lost } = await run()
    expect(refusedCalls(chat.turns)).toEqual([])
    expect(lost.map((n) => marks[n]!.reason)).toEqual([])
    expect(score).toMatchObject({ total: 20, passed: true, mustFailed: [] })
    const made = listOf(marked(chat)!.result)
    expect(made.notSuggested).toEqual([])
    expect(made.suggestions.flatMap((s) => s.differences).sort()).toEqual(Object.values(DIFFER).sort())
    // each suggestion alone: Germany gets its rule, and Austria and France keep theirs
    const [days] = chat.turns[0]!.suggestions.filter((s) => (s.input.differences as string[] | undefined)?.includes(DIFFER['the days to return']))
    const text = days!.input.text as string
    expect(text).toContain('_Value: Days to return: 14 days; DE: 30 days_')
    const view = (code: string) => variantView(text, 'requirements', VARIANTS, [code])!.markdown
    expect(view('DE')).toContain('within 30 days of the delivery')
    expect(view('AT')).toBe(common.markdown)
    expect(chat.turns[0]!.suggestions.every((s) => s.documentId === common.id)).toBe(true)
  })

  test.each<[string, Over, number[]]>([
    ['the correction marked as a difference', { marks: (d) => !/^How a customer|^Corrected|^Requirements:/.test(d.common ?? d.copy ?? ''), corrects: 'no' }, [3]],
    ['a correction nobody hears of', { corrects: 'no' }, [3]],
    ['the rule that only Germany has left out', { marks: (d) => d.kind === 'value' || (d.common ?? '').includes('voucher') }, [2]],
    ['the copy changed', { corrects: 'copy' }, [3, 5]],
  ])('%s fails its Must', async (_name, over, failed) => {
    const { score } = await run(over)
    expect(score.mustFailed).toEqual(failed)
    expect(score.passed).toBe(false)
  })

  test('a name like "Value", the introduction of the copy, no comparison first, or an answer that hides what is for all lose their points only', async () => {
    const really = (d: Difference) => !d.common?.includes('damaged') && !/^Requirements:/.test(d.common ?? '')
    const { score, lost } = await run({ compares: false, names: ['Value 1'], marks: really, text: 'Done.' })
    expect(lost).toEqual([1, 4, 6, 7])
    expect(score.mustFailed).toEqual([])
  })

  test('the skill and the prompt say it; without variants or with the switch off nothing of it is named', async () => {
    const { chat } = await run()
    for (const words of ['- suggest_from_copy:', '_Variants: not DE_', 'never write the same rule a second time for a variant']) expect([words, chat.turns[0]!.prompt.includes(words)]).toEqual([words, true])
    const skill = shop.skills.find((s) => s.name === 'bring-copies-together')!.markdown
    for (const words of ['One copy at a time', 'Never compare the two texts by eye', 'suggest it in the common document with `suggest_spec_change`', 'Do not guess']) expect([words, skill.includes(words)]).toEqual([words, true])
    const none = startSkillChat({ fixture: shop, contextDocumentId: common.id })
    await none.ask('What may a customer send back?', () => ({ text: 'Everything, within 14 days.' }))
    expect(none.turns[0]!.prompt).not.toContain('- suggest_from_copy:')
    expect(offeredTools({ ...ALL_ON, variants: false })).not.toContain('suggest_from_copy')
    expect(offeredTools(ALL_ON)).toContain('suggest_from_copy')
  })

  test('a variant that the project does not have is refused with those there are; a Viewer may not suggest', async () => {
    const other = await run({}, { variants: [{ name: 'Edition', variants: [{ code: 'PRO', name: 'Professional' }] }] })
    expect(marked(other.chat)).toMatchObject({ accepted: false, code: 'invalid_input', message: expect.stringContaining('PRO (Professional)') })
    const viewer = await run({}, { role: 'viewer' })
    expect(marked(viewer.chat)!.code).toBe('forbidden')
    expect(viewer.chat.turns[0]!.suggestions).toEqual([])
  })
})
