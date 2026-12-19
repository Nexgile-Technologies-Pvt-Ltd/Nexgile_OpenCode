/**
 * SSK-3.2's nightly run of the built-in skills with a real model (`realModel`: `NEXGILE_E2E_MODEL_PROVIDER`,
 * `NEXGILE_E2E_MODEL_API_KEY`; skipped without the key), each scored with its rubric
 * (`packages/spec-model/src/skills/rubrics/<name>.rubric.md`), as the nightly suite pattern of
 * `golden-journey.nightly.e2e.ts`. The same skills run with a scripted model in `bun test`
 * (apps/platform-api/test/skill-harness/builtin-skills.test.ts).
 *
 * For each skill of `SCENARIOS` (`skills-real/<name>.ts`, as its rubric's Scenario says):
 *
 * 1. A fresh organisation with an Editor, the real model as its shared AI connection, and the scenario's fixture project
 *    of `infra/dev/fixtures/specs-projects/` built on the stack (`support/skill-projects.ts`; a brownfield project
 *    with its own copy of the fake GitHub's repository). The Editor is an Editor of the project, or has the
 *    scenario's `role` there (Organise features': an Admin, who may delete a feature).
 * 2. The Editor asks on the skill's page (or on the scenario's document): a chat on it, the question choosing the skill. The turn runs on the project's
 *    runner with the real model; a scripted person answers each Questions card by the scenario's rules until an answer
 *    asks nothing more (`support/skill-runs.ts`). Each answer is recorded with its tool calls (from the requests the
 *    model's proxy forwarded), its card and its proposals.
 * 3. A rubric with a second run asks in a new chat: the same question after the note the run proposed is applied (the
 *    agent operating guide's), the same question after the run's work items are created and the design gains a part
 *    (Extract work items', WI-1), the same question skipping every card (Plan's, and Quick requirements Q&A's over its
 *    two cards), the same question with nothing changed (Requirements and design in step's: the first run's comment
 *    threads still open), another question with no skill chosen (Draft test cases': cases the person pasted; Get started's
 *    "continue Get started", after the person created the feature document and the spec it proposed, accepted their
 *    suggestions and approved the requirements), or the same question again with the first run's comments still open
 *    (Review requirements' and Review design's). A rubric with a clean run (the two review skills') asks the same
 *    question on a document with nothing to report.
 *    Reverse engineering's second run (BRN-1.3) is in another fixture project: the larger brownfield shop, asked
 *    autonomously, the proposals created and their sections accepted, then "continue" until the run is done.
 *    A scenario with `warmUp` (Reverse engineering) first asks a plain question in a chat of its own, which makes the
 *    project's agent workspace, and waits until it has indexed the repository.
 * 4. The criteria a check decides are scored by the skill's checks (`@nexgile/spec-model/skills/rubric-checks`), the
 *    others by a judge model (the same real model), and the score is printed with `[ssk-3.2]`, one line per criterion,
 *    and attached with the run, with the run's numbers (BRN-1.3): model requests, tokens and the cost they come to at
 *    list prices (`NEXGILE_E2E_MODEL_PRICES` sets others), and the time (`support/run-numbers.ts`). The test fails
 *    when the run misses a **Must** or the pass mark.
 *
 * Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`) and the fake GitHub; skips without them.
 *
 *   NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY="$DEEPSEEK_API_KEY" \
 *     bun run test:e2e:web -- specs/specs-skills-real.nightly.e2e.ts --project=chromium
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseSkillRubric, scoreRubric } from '@nexgile/spec-model/skills/rubric'
import { RUBRIC_CHECKS, withSeventhPart, type SkillRun } from '@nexgile/spec-model/skills/rubric-checks'
import type { RealModel } from '../support/fixtures.ts'
import { runnerContainers } from '../support/runners.ts'
import { agentOperatingGuideScenario } from './skills-real/agent-operating-guide.ts'
import { compareOldSpecsScenario } from './skills-real/compare-old-specs.ts'
import { draftTestCasesScenario } from './skills-real/draft-test-cases.ts'
import { extractWorkItemsScenario } from './skills-real/extract-work-items.ts'
import { getStartedScenario } from './skills-real/get-started.ts'
import { organiseFeaturesScenario } from './skills-real/organise-features.ts'
import { fixDesignFromDriftScenario } from './skills-real/fix-design-from-drift.ts'
import { planScenario } from './skills-real/plan.ts'
import { quickDesignQaScenario } from './skills-real/quick-design-qa.ts'
import { quickRequirementsQaScenario } from './skills-real/quick-requirements-qa.ts'
import { reverseEngineeringScenario } from './skills-real/reverse-engineering.ts'
import { reviewDesignScenario } from './skills-real/review-design.ts'
import { reviewRequirementsScenario } from './skills-real/review-requirements.ts'
import { requirementsAndDesignInStepScenario } from './skills-real/requirements-and-design-in-step.ts'
import { numbersLine, runNumbers } from './support/run-numbers.ts'
import { buildSkillProject } from './support/skill-projects.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import {
  applyNote,
  applyWorkItems,
  contextDocument,
  createdFeatures,
  createProposed,
  judgeCriteria,
  reportScore,
  runDocuments,
  runSkillChat,
  warmUp,
  type SkillChatRecord,
  type SkillScenario,
} from './support/skill-runs.ts'
import { clientOf, expect, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

/** The built-in skills with a nightly scenario. */
const SCENARIOS: readonly SkillScenario[] = [agentOperatingGuideScenario, planScenario, quickRequirementsQaScenario, quickDesignQaScenario, requirementsAndDesignInStepScenario, draftTestCasesScenario, getStartedScenario, extractWorkItemsScenario, reviewRequirementsScenario, reviewDesignScenario, reverseEngineeringScenario, organiseFeaturesScenario, fixDesignFromDriftScenario, compareOldSpecsScenario]

const rubricOf = (name: string) => parseSkillRubric(readFileSync(fileURLToPath(new URL(`../../../../packages/spec-model/src/skills/rubrics/${name}.rubric.md`, import.meta.url)), 'utf8'))

/** The organisation's shared AI connection to the real model, the default one (as the chat tests' `shareConnection`). */
async function shareConnection(team: SpecsTeam, model: RealModel): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'real', name: 'Real model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-proxy-adds-the-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'real',
    },
  })
}

test.describe('the built-in skills with a real model, scored by their rubrics @nightly', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  for (const scenario of SCENARIOS) {
    test(`${scenario.skill} on ${scenario.fixture} @nightly`, async ({ browser, specsTeam, realModel, fakeGithub, consoleGuard }, testInfo) => {
      test.setTimeout(45 * 60_000)
      const startedAt = Date.now()
      // every chat of the test, for its numbers
      const records: SkillChatRecord[] = []
      const recorded = async (...args: Parameters<typeof runSkillChat>) => {
        const record = await runSkillChat(...args)
        records.push(record)
        return record
      }
      const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
      // runner containers come and go while the pages are open (the chat tests' allowNetworkChanges)
      consoleGuard.allow('net::ERR_NETWORK_CHANGED')
      for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
      await shareConnection(team, realModel)
      const project = await buildSkillProject(team, scenario.fixture, { editor: EDITOR, fakeGithub, ...(scenario.role ? { role: scenario.role } : {}) })
      const rubric = rubricOf(scenario.skill)
      const source = project.skills[scenario.skill]?.source
      expect(source, `${scenario.skill} is a built-in copy`).toBe(rubric.skill)
      const checks = RUBRIC_CHECKS[rubric.skill]
      expect(checks, `${rubric.skill} has its checks`).toBeDefined()

      if (scenario.warmUp) await warmUp(team, project, scenario.warmUp, { as: EDITOR })
      const first = await recorded(team, project, scenario, realModel, { as: EDITOR })
      const run: SkillRun = {
        skill: rubric.skill,
        project: project.key,
        ...(scenario.context ? { context: contextDocument(project, scenario.context) } : {}),
        documents: runDocuments(project),
        // BRN-7: the project's notes by file id, the ids `read_knowledge_file` takes
        notes: Object.fromEntries(Object.entries(project.noteIds).map(([name, id]) => [id, name])),
        answers: first.answers,
        repositoryFiles: project.fixture.repositoryFiles,
        ...(project.threads.length > 0 ? { threads: project.threads } : {}),
      }
      if (scenario.second && 'apply' in scenario.second && scenario.second.apply === 'work_items' && first.answers.some((a) => a.proposals.some((p) => p.kind === 'work_items'))) {
        // WI-1: the items made, then the design's seventh part (nobody opened the design, so it is seeded again)
        await applyWorkItems(team, first, { as: EDITOR })
        const designId = contextDocument(project, scenario.context!)
        await seedDocument(team, designId, withSeventhPart(await storedMarkdown(team, designId)))
        run.second = (await recorded(team, project, { ...scenario, maxAnswers: 4 }, realModel, { as: EDITOR })).answers
      } else if (scenario.second && 'apply' in scenario.second && scenario.second.apply === 'note' && first.answers.some((a) => a.proposals.some((p) => p.kind === 'document' && p.documentType === 'note'))) {
        await applyNote(team, first, { as: EDITOR })
        run.second = (await recorded(team, project, { ...scenario, maxAnswers: 3 }, realModel, { as: EDITOR })).answers
      } else if (scenario.second && 'skip' in scenario.second) {
        run.second = (await recorded(team, project, { ...scenario, maxAnswers: scenario.second.answers ?? 2 }, realModel, { as: EDITOR, skip: true })).answers
      } else if (scenario.second && 'fixture' in scenario.second) {
        // BRN-1.3: the larger fixture, autonomous; the person creates what it proposed, accepts it, and says to go on
        const { fixture, question, then, rounds } = scenario.second
        const other = await buildSkillProject(team, fixture, { editor: EDITOR, fakeGithub })
        if (scenario.warmUp) await warmUp(team, other, scenario.warmUp, { as: EDITOR })
        const asked = { ...scenario, fixture, question, maxAnswers: 2 }
        let last = await recorded(team, other, asked, realModel, { as: EDITOR })
        const answers = [...last.answers]
        // it goes on while the last answer proposed documents (its comments on them wait for them) or the run saved no
        // step `done` (an accepted set_workflow_state); BRN-2.2: the run's report, a note, is the person's to create and
        // asks for no further answer
        const done = () => answers.some((a) => a.calls.some((c) => c.name === 'set_workflow_state' && c.accepted !== false && (c.arguments.state as { step?: unknown } | undefined)?.step === 'done'))
        const proposed = () => last.messages.some((m) => m.proposals.some((p) => p.kind === 'document' && p.documentType !== 'note' && !p.applied))
        for (let i = 0; i < rounds && (proposed() || !done()); i++) {
          await createProposed(team, last, { as: EDITOR })
          last = await recorded(team, other, { ...asked, question: then }, realModel, { as: EDITOR })
          answers.push(...last.answers)
        }
        run.second = answers
        run.documents = { ...run.documents, ...runDocuments(other), ...(await createdFeatures(team, other)) }
        run.repositoryFiles = [...(run.repositoryFiles ?? []), ...other.fixture.repositoryFiles]
      } else if (scenario.second && 'question' in scenario.second) {
        if (scenario.second.create === 'proposals') await createProposed(team, first, { as: EDITOR })
        run.second = (await recorded(team, project, { ...scenario, question: scenario.second.question, maxAnswers: 2 }, realModel, { as: EDITOR, unchosen: true })).answers
      } else if (scenario.second && 'again' in scenario.second) {
        run.second = (await recorded(team, project, scenario, realModel, { as: EDITOR })).answers
      }
      if (scenario.clean) run.clean = (await recorded(team, project, { ...scenario, context: scenario.clean }, realModel, { as: EDITOR })).answers

      const marks = { ...checks!.marks(run), ...(await judgeCriteria(realModel, rubric, checks!.judged, run)) }
      const score = scoreRubric(rubric, marks)
      const musts = scenario.second || scenario.clean ? checks!.musts(run) : []
      const numbers = runNumbers(realModel, records, startedAt)
      await reportScore(testInfo, `${scenario.skill} on ${scenario.fixture} with ${realModel.provider} ${realModel.upstreamModel} (${first.answers.length} answers${run.second ? `, second run ${run.second.length}` : ''}${run.clean ? `, clean run ${run.clean.length}` : ''}; ${numbersLine(numbers)})`, score, musts, run)
      expect(score.mustFailed, 'the Musts the run missed').toEqual([])
      expect(musts.filter((m) => !m.met).map((m) => m.name), 'the other Musts the run missed').toEqual([])
      expect(score.total, `the total reaches the pass mark (${score.pass})`).toBeGreaterThanOrEqual(score.pass)
    })
  }
})
