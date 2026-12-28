/**
 * DFT-2's evaluation of **Detect code drift** in the test repository of planted-differences.ts: of ten planted differences between
 * code and documents at least nine are found, and of ten harmless changes at most one is reported.
 *
 * A scripted run that reports the key shows that every planted difference can be written down as the skill says it, through the tool's
 * own checks, and that a harmless push asks nobody anything. How many a model finds is measured by the last test, with a key for one.
 */
import { describe, expect, test } from 'bun:test'
import { bodyOfMarkdown } from '@nexgile/spec-editor/front-matter'
import { DETECT_CODE_DRIFT_ENTRY } from '@nexgile/spec-model/automations/recommended/detect-code-drift'
import { agentPromptMessage } from '../../src/automations/agent-prompt.ts'
import { passageOf } from '../../src/drift/differences/check-text.ts'
import { fileAt } from './differences.ts'
import { FIXTURE_COMMIT, refusedCalls, scriptedSkillModel, startSkillChat, type SkillModel, type SkillModelStep } from './harness.ts'
import { documentNamed, harmless, isPlanted, judged, KEY, planted, pushNamed, shop, type HarmlessPush, type PlantedDifference } from './planted-differences.ts'
import { hasRealModel, REAL_MODEL_TIMEOUT, realSkillModel } from './real-model.ts'

const skill = shop.skills.find((k) => k.name === 'detect-code-drift')!
const call = (name: string, args: Record<string, unknown>) => ({ name, arguments: args })

/** The first message of the run that a push starts, as platform-api writes it. */
function messageOf(name: string): string {
  const push = pushNamed(name)
  return agentPromptMessage({
    automationName: DETECT_CODE_DRIFT_ENTRY.name,
    runAsName: 'Eddie Editor',
    projectKey: shop.key,
    instructions: DETECT_CODE_DRIFT_ENTRY.instructions,
    triggerSummary: { type: 'code_push', deliveryId: `delivery-${name}`, repositoryId: shop.repositoryId, commit: push.after, before: push.before },
    tools: DETECT_CODE_DRIFT_ENTRY.tools,
    skill: { name: skill.name, body: bodyOfMarkdown(skill.markdown) },
  })
}
async function runFor(name: string, model: SkillModel) {
  const chat = startSkillChat({ fixture: shop })
  await chat.ask(messageOf(name), model)
  return chat
}

const lineOf = (text: string, extract: string) => text.slice(0, text.indexOf(extract)).split('\n').length
const reportOf = (k: PlantedDifference) => {
  const commit = pushNamed(k.push).after
  return call('report_difference', {
    project: shop.key,
    question: k.question,
    documents: k.sides.map((s) => ({ document: documentNamed(s.document).id, quote: s.quote, value: s.value })),
    code: [{ repository: shop.repositoryId, commit, path: k.file, line: lineOf(fileAt(shop, commit, k.file, FIXTURE_COMMIT)!, k.extract), extract: k.extract, value: k.value }],
    opinion: { side: 'unsure', reason: 'No document mentions the change.' },
  })
}
/** A run that does what the skill says and finds what the key has. */
function keyed(k: PlantedDifference | HarmlessPush): SkillModelStep[] {
  const push = pushNamed(k.push)
  const reads: SkillModelStep[] = [
    { calls: [call('get_push_changes', { repository: shop.repositoryId, before: push.before, after: push.after })] },
    { calls: [call('list_linked_documents', { project: shop.key, repository: shop.repositoryId, paths: push.files.flatMap((f) => (f.previousPath ? [f.path, f.previousPath] : [f.path])) })] },
  ]
  if (!isPlanted(k)) return [...reads, { text: 'No difference.' }]
  return [...reads, { calls: k.sides.map((s) => call('read_spec_document', { document: documentNamed(s.document).id })) }, { calls: [reportOf(k)] }, { text: `One difference: ${k.question}` }]
}

describe('the test repository', () => {
  test('ten pushes with a difference and ten without, each with its line in the key', () => {
    expect([planted.length, harmless.length]).toEqual([10, 10])
    expect(KEY.map((k) => k.push)).toEqual(shop.pushes.map((p) => p.name))
    expect(new Set(shop.pushes.map((p) => p.after)).size).toBe(20)
    // each push starts from the code as it lies in the fixture
    expect(new Set(shop.pushes.map((p) => p.before)).size).toBe(1)
  })

  test('before a push the code says what the documents say; after a planted one its line is new, and every passage of the key stands once in its document', () => {
    for (const k of planted) {
      const push = pushNamed(k.push)
      const [was, is] = [push.before, push.after].map((commit) => fileAt(shop, commit, k.file, FIXTURE_COMMIT)!)
      expect([k.push, was!.includes(k.extract), is!.split(k.extract).length - 1]).toEqual([k.push, false, 1])
      for (const s of k.sides) {
        const doc = documentNamed(s.document)
        expect([k.push, s.document, passageOf(doc, s)]).toEqual([k.push, s.document, expect.objectContaining({ documentId: doc.id, says: s.quote })])
      }
      // a document that people read who read no code is in the key when it says something too
      expect(k.sides.length).toBeGreaterThan(0)
    }
  })

  test('the document of every changed file is found by its link, but for the test that no document links', async () => {
    for (const k of KEY) {
      const chat = await runFor(k.push, scriptedSkillModel([keyed(k)]))
      const linked = chat.turns[0]!.calls.find((c) => c.name === 'list_linked_documents')!.result as { documents: Array<{ id: string }> }
      expect([k.push, linked.documents.length > 0]).toEqual([k.push, k.push !== 'a-test'])
      if (isPlanted(k)) expect(linked.documents.map((d) => d.id)).toContain(documentNamed(k.sides.find((s) => !s.document.endsWith('/requirements'))!.document).id)
    }
  })
})

describe('Detect code drift in the test repository', () => {
  test('a run that reports the key: ten of ten are written down through the checks of the tool, nothing for a harmless push, no comment and no other write', async () => {
    const found: string[] = []
    const wrong: string[] = []
    for (const k of KEY) {
      const chat = await runFor(k.push, scriptedSkillModel([keyed(k)]))
      const [turn] = chat.turns
      expect([k.push, refusedCalls(chat.turns)]).toEqual([k.push, []])
      expect([turn!.comments, turn!.suggestions, turn!.proposals]).toEqual([[], [], []])
      const j = judged(k, turn!.differences)
      if (j.found) found.push(k.push)
      wrong.push(...j.wrong.map((d) => `${k.push}: ${d.question}`))
    }
    expect(found).toEqual(planted.map((k) => k.push))
    expect(wrong).toEqual([])
  })

  test('what is judged: another file, a line that says nothing, a document that agrees, two for one question and any for a harmless push are wrong', async () => {
    const [k] = planted as [PlantedDifference]
    const at = async (...reports: Array<Record<string, unknown>>) => {
      const base = reportOf(k).arguments
      const chat = await runFor(k.push, scriptedSkillModel([[...keyed(k).slice(0, 3), { calls: reports.map((r) => call('report_difference', { ...base, ...r })) }, { text: 'Done.' }]]))
      expect(refusedCalls(chat.turns)).toEqual([])
      const j = judged(k, chat.turns[0]!.differences)
      return [j.found, j.wrong.length]
    }
    const [code] = reportOf(k).arguments.code as [Record<string, unknown>]
    expect(await at({})).toEqual([true, 0])
    // one of the passages is enough, and more of the file is no other line
    expect(await at({ documents: (reportOf(k).arguments.documents as unknown[]).slice(1, 2) })).toEqual([true, 0])
    expect(await at({ code: [{ ...code, line: 3, extract: `/** How long a basket is kept after the last visit. */\n${k.extract}` }] })).toEqual([true, 0])
    expect(await at({ code: [{ ...code, line: 6, extract: 'export function isOver(lastVisit: Date, now: Date): boolean {' }] })).toEqual([false, 1])
    expect(await at({ documents: [{ document: documentNamed('checkout/design').id, quote: 'Only a manager can refund an order' }] })).toEqual([false, 1])
    expect(await at({}, { question: 'Another?', documents: [{ document: documentNamed('checkout/design').id, quote: 'Only a manager can refund an order' }], code: [{ ...code, line: 1, extract: 'const DAY = 24 * 60 * 60 * 1000' }] })).toEqual([true, 1])
    const chat = await runFor(k.push, scriptedSkillModel([keyed(k)]))
    expect(judged(harmless[0]!, chat.turns[0]!.differences).wrong).toHaveLength(1)
  })
})

describe.skipIf(!hasRealModel)('with a real model', () => {
  test('it finds at least nine of the ten planted differences, reports at most one harmless change, and comments on nothing', async () => {
    const missed: string[] = []
    const wrong: string[] = []
    let comments = 0
    for (const k of KEY) {
      const real = realSkillModel()
      const chat = await runFor(k.push, real.model)
      real.report(k.push, chat.turns)
      const j = judged(k, chat.store.differences)
      if (isPlanted(k) && !j.found) missed.push(k.push)
      wrong.push(...j.wrong.map((d) => `${k.push}: ${d.question}`))
      comments += chat.store.threads.length
      expect(chat.turns[0]!.tools).toEqual(expect.arrayContaining(['report_difference']))
    }
    console.info(`[planted-differences] found ${planted.length - missed.length} of ${planted.length}; not found: ${missed.join(', ') || 'none'}; reported beside the key: ${wrong.join(' | ') || 'nothing'}; comments: ${comments}`)
    expect(missed.length).toBeLessThanOrEqual(1)
    expect(wrong.length).toBeLessThanOrEqual(1)
    expect(comments).toBe(0)
  }, REAL_MODEL_TIMEOUT * KEY.length)
})
