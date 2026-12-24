/**
 * `list_quality_questions` (SCP-5): the questions of the catalogue of quality targets for one kind of system, as the
 * organisation has them (specs/quality.ts: entries it hid are left out, its own and its own words are in), in one
 * language. Each comes with the criterion it becomes, its blanks, the usual values with their sources and how it is
 * tested; with `document`, also what that document already says.
 *
 * - Every client with `specs:read` has it; nothing here is a person's or a project's secret but the document, which the
 *   person must be able to read.
 * - DSI-7: with the questions for the answers of an AI come the project's test sets and their last run, so that nobody is
 *   told that one is missing: for who may open them (`tests.read`), while `specs.ai_features` and `specs.tests` are on.
 * - `feature_disabled`, and not listed, while the kill switch `specs.quality_targets` is off.
 * - Nothing of an entry or a document goes into a log line or an audit entry.
 */
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { QUALITY_SYSTEM_NAMES } from '@nexgile/spec-model/quality-catalogue'
import { exampleOfBlank, qualityEntryNamed, questionsFor, usualFor } from '@nexgile/spec-model/quality-entries'
import { qualityTargetsOf } from '@nexgile/spec-model/quality-targets'
import { aiChecksOn } from '../../testing/ai-sets/flag.ts'
import { listSets } from '../../testing/ai-sets/store.ts'
import { mayOnTests } from '../../testing/authz.ts'
import { organisationEntries, QUALITY_FLAG } from '../../specs/quality.ts'
import { projectWritingStandard } from '../../specs/templates.ts'
import { McpToolFailure } from '../errors.ts'
import { defineSpecsTool } from './define.ts'
import { authorizeAction, findOne, findVisibleDocument, findVisibleProject, inOrg, organisationsOf, requireScope } from './lookup.ts'
import { QUALITY_OFF, qualityDocument, qualityToolsOn } from './quality-documents.ts'

export const listQualityQuestionsTool = defineSpecsTool('list_quality_questions', async (deps, input, ctx) => {
  requireScope(ctx, 'document.read')
  const orgs = (await organisationsOf(deps, ctx, input.organisation)).filter((o) => qualityToolsOn(deps, ctx, o.id))
  if (orgs.length === 0) throw new McpToolFailure('feature_disabled', QUALITY_OFF, { flag: QUALITY_FLAG })
  const found = await findOne(deps, ctx, orgs, 'list_quality_questions', `The project ${input.project}`, (tx) => findVisibleProject(deps, tx, ctx.actor, input.project))
  const { entries, document, language, aiTestSets } = await inOrg(deps, ctx, found.org, 'list_quality_questions', async (tx) => {
    await authorizeAction(deps, tx, ctx.actor, 'document.read', { projectId: found.hit.id })
    const visible = input.document === undefined ? null : await findVisibleDocument(deps, tx, ctx.actor, input.document)
    if (input.document !== undefined && visible?.projectId !== found.hit.id) throw new McpToolFailure('not_found', `The document ${input.document} was not found in ${found.hit.key}, or you cannot open it.`)
    const read = visible ? await qualityDocument(tx, visible.id) : null
    const seesTestSets = aiChecksOn(deps.app.flags, found.org.id, ctx.actor.userId) && (await mayOnTests(tx, ctx.actor.userId, found.hit.id, 'tests.read'))
    return {
      entries: await organisationEntries(tx),
      aiTestSets: seesTestSets ? await listSets(tx, found.hit.id) : null,
      document: read && visible ? { id: visible.id, says: qualityTargetsOf(read.markdown, { language: read.language }) } : null,
      language: input.language ?? read?.language ?? (await projectWritingStandard(tx, found.hit.id)).language,
    }
  })
  const { entries: asked, leftOut } = questionsFor(entries, input.system, language)
  // a target is written with its entry's name in the document's language: the same entry, whatever language is asked for
  const of = (names: readonly { name: string }[]) => new Set(names.flatMap((n) => qualityEntryNamed(entries, n.name)?.id ?? []))
  const targets = of(document?.says.targets ?? [])
  const excluded = of(document?.says.notRelevant ?? [])
  const questions = asked.slice(0, SPECS_MCP_LIMITS.qualityQuestions).map((e) => ({
    id: e.id,
    topic: e.topic,
    name: e.name[language]!,
    question: e.question,
    sentence: e.sentence[language]!,
    blanks: e.blanks.map((b) => ({ id: b.id, label: b.label, kind: b.kind, ...(b.min !== undefined ? { min: b.min } : {}), ...(b.max !== undefined ? { max: b.max } : {}), example: exampleOfBlank(b, language) })),
    usual: usualFor(e, input.system).map((u) => ({ text: u.text, source: u.source.title, url: u.source.url })),
    proof: e.proof,
    inDocument: targets.has(e.id) ? ('target' as const) : excluded.has(e.id) ? ('not_relevant' as const) : null,
  }))
  const omitted = leftOut + asked.length - questions.length

  // without a question about the answers of an AI (the feature is off for this kind, or hidden), the test sets answer nothing
  const testSets = questions.some((q) => q.topic === 'ai_answers')
    ? aiTestSets?.map((s) => ({ name: s.name, cases: s.cases, latest: s.latest && { model: s.latest.model, ranOn: s.latest.ranOn, ...s.latest.counts } }))
    : undefined

  const text = [`${questions.length} quality questions (kind of system: ${QUALITY_SYSTEM_NAMES[input.system].name.en}, language: ${language}):`]
  for (const q of questions) {
    text.push(
      `- **${q.name}** \`${q.id}\`${q.inDocument === 'target' ? ' (the document has a target)' : q.inDocument === 'not_relevant' ? ' (the document calls it not relevant)' : ''}: ${q.question}`,
      `  - Criterion: ${q.sentence}`,
      ...(q.blanks.length > 0 ? [`  - Blanks: ${q.blanks.map((b) => `\`${b.id}\` ${b.label}, ${b.kind}, such as ${b.example}`).join('; ')}`] : []),
      `  - ${q.usual.length > 0 ? `Usual: ${q.usual.map((u) => `${u.text} [${u.source}](${u.url})`).join(' ')}` : 'No usual value.'}`,
      `  - Tested by: ${q.proof}`,
    )
  }
  if (omitted > 0) text.push(`${omitted} more questions have no sentence in this language.`)
  const says = document && {
    id: document.id,
    system: document.says.system,
    targets: document.says.targets.slice(0, SPECS_MCP_LIMITS.qualityWritten).map((t) => ({ id: t.criterionId, name: t.name, text: t.text, measuredBy: t.measuredBy })),
    notRelevant: document.says.notRelevant.slice(0, SPECS_MCP_LIMITS.qualityWritten).map((n) => ({ name: n.name, reason: n.reason })),
  }
  if (says) {
    text.push('', says.targets.length > 0 ? 'Targets the document has:' : 'The document has no quality target yet.')
    for (const t of says.targets) text.push(`- ${t.id} ${t.name}: ${t.text}${t.measuredBy ? ` (measured by ${t.measuredBy})` : ' (no measurement named)'}`)
    for (const n of says.notRelevant) text.push(`- Not relevant: ${n.name}${n.reason ? `: ${n.reason}` : ', without a reason'}`)
  }
  if (testSets) {
    text.push('', testSets.length > 0 ? 'Test sets for the answers of an AI that the project has:' : 'The project has no test set for the answers of an AI yet, or none that the person may open.')
    for (const s of testSets) {
      const run = s.latest && `last run ${s.latest.ranOn} with ${s.latest.model}: ${s.latest.right} of ${s.latest.cases} right, ${s.latest.dangerous ?? 'not said how many'} dangerous, ${s.latest.handedOver ?? 'not said how many'} handed over`
      text.push(`- test set ${s.name}: ${s.cases} cases, ${run ?? 'no run yet'}`)
    }
  }
  return {
    result: { project: { id: found.hit.id, key: found.hit.key, name: found.hit.name }, system: input.system, language, questions, omitted, ...(says ? { document: says } : {}), ...(testSets ? { aiTestSets: testSets } : {}) },
    text: text.join('\n'),
  }
})
