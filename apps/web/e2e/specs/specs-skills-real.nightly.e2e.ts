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
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillRubric, scoreRubric } from '@nexgile/spec-model/skills/rubric'
import type { Browser } from '@playwright/test'
import { germanShopNamesProblem, SMALL_SHOP_SHARE, smallShopRules, type SmallShop } from '@nexgile/spec-model/skills/code-in-other-languages'
import { RUBRIC_CHECKS, REVERSE_ENGINEERING_SOURCE, reverseEngineeringAreasOnRepository, reverseEngineeringOnRepository, withSeventhPart, type SkillRun } from '@nexgile/spec-model/skills/rubric-checks'
import type { FakeGithubHelpers, RealModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { runnerContainers } from '../support/runners.ts'
import { agentOperatingGuideScenario } from './skills-real/agent-operating-guide.ts'
import { compareOldSpecsScenario } from './skills-real/compare-old-specs.ts'
import { draftTestCasesScenario } from './skills-real/draft-test-cases.ts'
import { extractWorkItemsScenario } from './skills-real/extract-work-items.ts'
import { findContradictionsScenario } from './skills-real/find-contradictions.ts'
import { findOdditiesScenario } from './skills-real/find-oddities.ts'
import { getStartedScenario } from './skills-real/get-started.ts'
import { organiseFeaturesScenario } from './skills-real/organise-features.ts'
import { fixDesignFromDriftScenario } from './skills-real/fix-design-from-drift.ts'
import { planScenario } from './skills-real/plan.ts'
import { prototypeToProductScenario } from './skills-real/prototype-to-product.ts'
import { quickDesignQaScenario } from './skills-real/quick-design-qa.ts'
import { quickRequirementsQaScenario } from './skills-real/quick-requirements-qa.ts'
import { reverseEngineeringScenario } from './skills-real/reverse-engineering.ts'
import { reviewDesignScenario } from './skills-real/review-design.ts'
import { reviewRequirementsScenario } from './skills-real/review-requirements.ts'
import { requirementsAndDesignInStepScenario } from './skills-real/requirements-and-design-in-step.ts'
import { numbersLine, runNumbers } from './support/run-numbers.ts'
import { buildSkillProject, type BuiltSkillProject } from './support/skill-projects.ts'
import { seedDocument, storedMarkdown } from './support/spec-editor.ts'
import {
  acceptSuggested,
  applyNote,
  applyWorkItems,
  contextDocument,
  createdDesigns,
  createdFeatures,
  createProposed,
  judgeCriteria,
  reportEvidence,
  reportScore,
  runDocuments,
  runSkillChat,
  warmUp,
  type SkillChatRecord,
  type SkillScenario,
} from './support/skill-runs.ts'
import { clientOf, expect, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'

/** The built-in skills with a nightly scenario. */
const SCENARIOS: readonly SkillScenario[] = [agentOperatingGuideScenario, planScenario, quickRequirementsQaScenario, quickDesignQaScenario, requirementsAndDesignInStepScenario, draftTestCasesScenario, getStartedScenario, extractWorkItemsScenario, reviewRequirementsScenario, reviewDesignScenario, reverseEngineeringScenario, organiseFeaturesScenario, fixDesignFromDriftScenario, compareOldSpecsScenario, findContradictionsScenario, findOdditiesScenario, prototypeToProductScenario]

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
      await reportEvidence(testInfo, realModel, run)
      expect(score.mustFailed, 'the Musts the run missed').toEqual([])
      expect(musts.filter((m) => !m.met).map((m) => m.name), 'the other Musts the run missed').toEqual([])
      expect(score.total, `the total reaches the pass mark (${score.pass})`).toBeGreaterThanOrEqual(score.pass)
    })
  }
})

/**
 * BRN-1's Definition of done: Reverse engineering with a real model on a real repository the team chose, with its report
 * and cost. Opt-in: `NEXGILE_E2E_REAL_REPOSITORY` names a folder of a Git checkout (the repository, or a part of it such
 * as `apps/platform-api`); its tracked text files (`git ls-files`, none over 512 KB) replace the files of the
 * `brownfield-real` project's copy of `hello-world` before the agent workspace clones it. The run is autonomous, as the
 * rubric's second run: the question, then while it is not done and at most `NEXGILE_E2E_REAL_ROUNDS` times (default 6),
 * the person creates what it proposed, accepts their sections and says to go on; the report note it proposes last is
 * created. The fixture criteria of the rubric do not apply to another repository: the checks are
 * `reverseEngineeringOnRepository`'s, criterion 10 is judged, and the run's numbers (tokens, cost, time) are printed.
 * Attached: `real-repository-report.md` (the checks, the numbers, the feature tree and the report note) and `run.json`.
 *
 * The epic BRN's "Done when" (#615) on the same folder: `-g "one area and then the next"` runs Reverse engineering
 * cooperatively on one area and then, in a new chat, on the next one, and checks that the second adds to the first
 * without rewriting it (`reverseEngineeringAreasOnRepository`); `-g "autonomous, on the folder"` runs the one above.
 */
const REAL_REPOSITORY = process.env.NEXGILE_E2E_REAL_REPOSITORY?.trim() || null

/** The tracked text files of the folder `dir` of a Git checkout, by their paths from `dir`; none over 512 KB. */
function trackedTextFiles(dir: string): Record<string, string> {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (listed.status !== 0) throw new Error(`git ls-files in ${dir} failed: ${listed.stderr}`)
  const files: Record<string, string> = {}
  for (const path of listed.stdout.split('\0').filter(Boolean)) {
    const full = join(dir, path)
    if (!existsSync(full) || statSync(full).size > 512 * 1024) continue
    const bytes = readFileSync(full)
    if (bytes.includes(0)) continue
    files[path] = bytes.toString('utf8')
  }
  return files
}

/** The real repository's project: a fresh organisation, the real model, `brownfield-real` with the folder's files, indexed. */
async function realRepositoryProject(browser: Browser, specsTeam: SpecsTeamBuilder, realModel: RealModel, fakeGithub: FakeGithubHelpers, consoleGuard: ConsoleGuard) {
  const files = trackedTextFiles(REAL_REPOSITORY!)
  const paths = Object.keys(files).sort()
  expect(paths.length, `${REAL_REPOSITORY} has tracked text files`).toBeGreaterThan(0)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  await shareConnection(team, realModel)
  const project = await buildSkillProject(team, 'brownfield-real', { editor: EDITOR, fakeGithub })
  await fakeGithub.pushCommit(project.repository!, files, `The files of ${basename(REAL_REPOSITORY!)}`, { replace: true })
  await warmUp(team, project, 'Which files does this project have?', { as: EDITOR, indexTimeout: 30 * 60_000 })
  return { team, project, paths }
}

const REAL_ROUNDS = () => Number(process.env.NEXGILE_E2E_REAL_ROUNDS ?? 6)
const REAL_THEN = 'Continue the reverse engineering: I created the documents you proposed and accepted their suggestions.'
const REAL_TURN_MS = 20 * 60_000

/** Whether `answers` saved the step `done` (an accepted `set_workflow_state`). */
const savedDone = (answers: readonly SkillChatRecord['answers'][number][]) =>
  answers.some((a) => a.calls.some((c) => c.name === 'set_workflow_state' && c.accepted !== false && (c.arguments.state as { step?: unknown } | undefined)?.step === 'done'))

/**
 * One run until its report: the question, then while the last answer proposed documents or the run saved no step `done`,
 * at most `NEXGILE_E2E_REAL_ROUNDS` times, the person creates what it proposed, accepts their sections and says to go on
 * in a new chat; then the person creates the last proposals and the report note it proposed. Each chat is pushed to
 * `records`; answers the run's answers.
 */
async function runUntilReport(team: SpecsTeam, project: BuiltSkillProject, scenario: SkillScenario, realModel: RealModel, records: SkillChatRecord[]) {
  let last = await runSkillChat(team, project, scenario, realModel, { as: EDITOR, turnMs: REAL_TURN_MS })
  records.push(last)
  const chats = [last]
  const answers = [...last.answers]
  const proposed = () => last.messages.some((m) => m.proposals.some((p) => p.kind === 'document' && p.documentType !== 'note' && !p.applied))
  for (let i = 0; i < REAL_ROUNDS() && (proposed() || !savedDone(answers)); i++) {
    await createProposed(team, last, { as: EDITOR })
    last = await runSkillChat(team, project, { ...scenario, question: REAL_THEN, maxAnswers: 2 }, realModel, { as: EDITOR, turnMs: REAL_TURN_MS })
    records.push(last)
    chats.push(last)
    answers.push(...last.answers)
  }
  await createProposed(team, last, { as: EDITOR })
  // the report, a note: the person creates it, as any proposal
  const reportRecord = [...chats].reverse().find((r) => r.messages.some((m) => m.proposals.some((p) => p.kind === 'document' && p.documentType === 'note')))
  if (reportRecord) await applyNote(team, reportRecord, { as: EDITOR })
  const reportCall = answers.flatMap((a) => a.calls).filter((c) => c.name === 'propose_document' && c.accepted !== false && c.arguments.type === 'note' && /^reverse engineering report\b/i.test(String(c.arguments.title ?? ''))).at(-1)
  return { answers, chats, report: reportCall ? `### ${String(reportCall.arguments.title)}\n\n${String(reportCall.arguments.markdown ?? '')}` : 'No report note was proposed.' }
}

/** The project's feature tree as a nested list. */
async function treeLines(team: SpecsTeam, project: BuiltSkillProject): Promise<string[]> {
  const tree = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId: project.projectId } })).items
  return tree.map((f) => `${'  '.repeat(f.level - 1)}- ${f.title} (\`${f.name}\`)`)
}

test.describe('Reverse engineering on a real repository (BRN-1) @nightly', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')
  test.skip(!REAL_REPOSITORY, 'needs NEXGILE_E2E_REAL_REPOSITORY, the folder of the repository to run on')

  test('autonomous, on the folder NEXGILE_E2E_REAL_REPOSITORY names, until its report @nightly', async ({ browser, specsTeam, realModel, fakeGithub, consoleGuard }, testInfo) => {
    test.setTimeout(240 * 60_000)
    const startedAt = Date.now()
    const records: SkillChatRecord[] = []
    const { team, project, paths } = await realRepositoryProject(browser, specsTeam, realModel, fakeGithub, consoleGuard)
    const scenario: SkillScenario = {
      skill: 'reverse-engineering',
      fixture: 'brownfield-real',
      question: 'Reverse engineer this repository autonomously: do not ask me anything.',
      rules: [{ match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' }],
      maxAnswers: 2,
    }
    const { answers, report } = await runUntilReport(team, project, scenario, realModel, records)

    const run: SkillRun = {
      skill: REVERSE_ENGINEERING_SOURCE,
      project: project.key,
      documents: { ...runDocuments(project), ...(await createdFeatures(team, project)) },
      answers,
      repositoryFiles: paths,
    }
    const musts = reverseEngineeringOnRepository(answers, paths)
    const judged = await judgeCriteria(realModel, rubricOf('reverse-engineering'), [10], run)
    const evidence = await reportEvidence(testInfo, realModel, run)
    const numbers = runNumbers(realModel, records, startedAt)
    const lines = [
      `# Reverse engineering on ${basename(REAL_REPOSITORY!)} (${paths.length} files) with ${realModel.provider} ${realModel.upstreamModel}`,
      '',
      `${answers.length} answers in ${records.length} chats; ${numbersLine(numbers)}`,
      '',
      '## Checks',
      '',
      ...musts.map((m) => `- ${m.met ? 'met' : 'MISSED'}: ${m.name} (${m.reason})`),
      ...Object.entries(judged).map(([n, m]) => `- criterion ${n}, judged: ${m.points} points (${m.reason})`),
      `- the code behind the rules: ${evidence ?? 'no rule was proposed'}`,
      '',
      '## Feature tree',
      '',
      ...(await treeLines(team, project)),
      '',
      '## The report note',
      '',
      report,
    ]
    console.log(lines.map((l) => `[brn-1] ${l}`).join('\n'))
    await testInfo.attach('real-repository-report.md', { body: lines.join('\n'), contentType: 'text/markdown' })
    await testInfo.attach('run.json', { body: JSON.stringify(run, null, 2), contentType: 'application/json' })
    expect(musts.filter((m) => !m.met).map((m) => `${m.name}: ${m.reason}`), 'the checks the run missed').toEqual([])
  })

  /**
   * The epic BRN's "Done when" (#615) on the real repository: a cooperative run documents one area (the mode card
   * answered Cooperative, the scope and the feature-tree cards with the option the agent recommended), the person
   * creates its documents and accepts their sections, its suggestions in the product and steering documents, and its
   * report; then a second cooperative run, in a new chat, takes the next area. The checks are
   * `reverseEngineeringAreasOnRepository`'s, criterion 10 is judged over both runs, and the report attached
   * (`real-repository-areas-report.md`) has both runs' trees, reports and numbers.
   */
  test('cooperative, one area and then the next, on the folder NEXGILE_E2E_REAL_REPOSITORY names @nightly', async ({ browser, specsTeam, realModel, fakeGithub, consoleGuard }, testInfo) => {
    test.setTimeout(240 * 60_000)
    const startedAt = Date.now()
    const records: SkillChatRecord[] = []
    const { team, project, paths } = await realRepositoryProject(browser, specsTeam, realModel, fakeGithub, consoleGuard)
    const scenario: SkillScenario = {
      skill: 'reverse-engineering',
      fixture: 'brownfield-real',
      question: "Write this project's documents from its code.",
      rules: [
        { match: /\bcooperative\b|\bautonomous\b|how should i work/i, option: /cooperative/i, text: 'Cooperative.' },
        { match: /[\s\S]/, option: 'recommended', text: 'Go with what you recommend.' },
      ],
      // the mode card, the scope card, the tree card, the first writes, and a spare one
      maxAnswers: 6,
    }
    const first = await runUntilReport(team, project, scenario, realModel, records)
    const firstTree = await treeLines(team, project)
    const firstNumbers = runNumbers(realModel, records, startedAt)
    let accepted = 0
    for (const chat of first.chats) accepted += await acceptSuggested(team, chat, { as: EDITOR })
    const secondStartedAt = Date.now()
    const secondRecords: SkillChatRecord[] = []
    const second = await runUntilReport(team, project, { ...scenario, question: "Write this project's documents from its code: the next area." }, realModel, secondRecords)
    records.push(...secondRecords)

    const documents = { ...runDocuments(project), ...(await createdFeatures(team, project)), ...(await createdDesigns(team, project)) }
    const run: SkillRun = { skill: REVERSE_ENGINEERING_SOURCE, project: project.key, documents, answers: first.answers, second: second.answers, repositoryFiles: paths }
    const musts = reverseEngineeringAreasOnRepository(first.answers, second.answers, paths, documents)
    const judged = await judgeCriteria(realModel, rubricOf('reverse-engineering'), [10], { ...run, answers: [...first.answers, ...second.answers] })
    const evidence = await reportEvidence(testInfo, realModel, run)
    const numbers = runNumbers(realModel, records, startedAt)
    const lines = [
      `# Reverse engineering, one area at a time, on ${basename(REAL_REPOSITORY!)} (${paths.length} files) with ${realModel.provider} ${realModel.upstreamModel}`,
      '',
      `First run: ${first.answers.length} answers in ${first.chats.length} chats; ${numbersLine(firstNumbers)}`,
      `Second run: ${second.answers.length} answers in ${second.chats.length} chats; ${numbersLine(runNumbers(realModel, secondRecords, secondStartedAt))}`,
      `Both: ${numbersLine(numbers)}; between the runs the person accepted ${accepted} suggestions in the product and steering documents`,
      '',
      '## Checks',
      '',
      ...musts.map((m) => `- ${m.met ? 'met' : 'MISSED'}: ${m.name} (${m.reason})`),
      ...Object.entries(judged).map(([n, m]) => `- criterion ${n}, judged: ${m.points} points (${m.reason})`),
      `- the code behind the rules: ${evidence ?? 'no rule was proposed'}`,
      '',
      '## Feature tree after the first run',
      '',
      ...firstTree,
      '',
      '## Feature tree after the second run',
      '',
      ...(await treeLines(team, project)),
      '',
      "## The first run's report note",
      '',
      first.report,
      '',
      "## The second run's report note",
      '',
      second.report,
    ]
    console.log(lines.map((l) => `[brn] ${l}`).join('\n'))
    await testInfo.attach('real-repository-areas-report.md', { body: lines.join('\n'), contentType: 'text/markdown' })
    await testInfo.attach('run.json', { body: JSON.stringify(run, null, 2), contentType: 'application/json' })
    expect(musts.filter((m) => !m.met).map((m) => `${m.name}: ${m.reason}`), 'the checks the runs missed').toEqual([])
  })
})

/**
 * LNG-4: Reverse engineering on the small shop in three languages, autonomous until its report: how many of the rules of one
 * list (`SMALL_SHOP_RULES`) it finds in English code, in code with German names and in code with Japanese comments, and on the
 * German one what it makes of the names (`germanShopNamesProblem`). The numbers of each are printed as `[lng-4]` lines and
 * attached with the run. `-g "LNG-4"` runs the three.
 */
const SHOPS: ReadonlyArray<{ shop: SmallShop; fixture: string }> = [
  { shop: 'shop-demo', fixture: 'brownfield-shop' },
  { shop: 'laden-demo', fixture: 'brownfield-laden' },
  { shop: 'shop-ja-demo', fixture: 'brownfield-shop-ja' },
]

test.describe('Reverse engineering on the small shop in three languages (LNG-4) @nightly', () => {
  test.skip(!runnerContainers(), 'needs NEXGILE_DEV_RUNNERS=provider')

  for (const { shop, fixture } of SHOPS) {
    test(`LNG-4: at least ${SMALL_SHOP_SHARE * 100} % of the rules of ${shop} are found @nightly`, async ({ browser, specsTeam, realModel, fakeGithub, consoleGuard }, testInfo) => {
      test.setTimeout(120 * 60_000)
      const startedAt = Date.now()
      const records: SkillChatRecord[] = []
      const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
      consoleGuard.allow('net::ERR_NETWORK_CHANGED')
      for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
      await shareConnection(team, realModel)
      const project = await buildSkillProject(team, fixture, { editor: EDITOR, fakeGithub })
      await warmUp(team, project, 'Which files does this project have?', { as: EDITOR })
      const scenario: SkillScenario = {
        skill: 'reverse-engineering',
        fixture,
        question: 'Reverse engineer the shop autonomously: do not ask me anything.',
        rules: [{ match: /[\s\S]/, option: 'recommended', text: 'I do not know.' }],
        maxAnswers: 2,
      }
      const { answers } = await runUntilReport(team, project, scenario, realModel, records)
      const found = smallShopRules(answers, shop)
      const names = shop === 'laden-demo' ? germanShopNamesProblem(answers) : null
      console.log(
        [
          `${shop} with ${realModel.provider} ${realModel.upstreamModel}: ${found.found} of ${found.expected} rules${found.missing.length > 0 ? `; missing: ${found.missing.join('; ')}` : ''}`,
          ...(shop === 'laden-demo' ? [`names: ${names ?? 'as asked'}`] : []),
          numbersLine(runNumbers(realModel, records, startedAt)),
        ]
          .map((line) => `[lng-4] ${line}`)
          .join('\n'),
      )
      const run: SkillRun = { skill: REVERSE_ENGINEERING_SOURCE, project: project.key, documents: runDocuments(project), answers }
      await testInfo.attach('run.json', { body: JSON.stringify(run, null, 2), contentType: 'application/json' })
      expect(found.found / found.expected, `missing: ${found.missing.join('; ')}`).toBeGreaterThanOrEqual(SMALL_SHOP_SHARE)
      expect(names, 'the names of the German code').toBeNull()
    })
  }
})
