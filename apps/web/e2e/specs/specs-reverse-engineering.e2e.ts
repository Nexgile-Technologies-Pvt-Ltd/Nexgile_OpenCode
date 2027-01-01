/**
 * BRN-1.3: Reverse engineering end to end on the local stack, with runner containers and the scripted model (a fresh
 * organisation per test, SPC-16's `specsTeam`). The skill's text and rubric are scored by the harness
 * (`apps/platform-api/test/skill-harness/builtin-skills.test.ts`); these tests drive the real Ask the agent chat, the
 * Specs tools in the runner (code index status, workflow state, suggestions, proposals, comments, knowledge) and the
 * web app, with the fixture projects of `infra/dev/fixtures/specs-projects/` built on the stack
 * (`support/skill-projects.ts`). The model's side is scripted as the skill says it works; everything the platform does
 * with it is real.
 *
 * - Cooperative on `specs-demo` (`brownfield-demo`): in a project with no repository the run stops at once and says to
 *   connect one, with the settings link; in the demo project, a question asked before the code is indexed names the
 *   repository and stops; nothing is saved either time. Once it is indexed: the mode card (Cooperative chosen by
 *   keyboard), the scope card with its four parts and the drawn diagram (a step saved before both cards are confirmed
 *   is refused by the platform), the feature-tree card, and nothing written before both are confirmed; then agent
 *   suggestions on the product, tech and structure documents and a feature and a design proposal, which Ana creates;
 *   once Ana accepts the design's sections (the run accepts nothing), its code links are `ok` on the default branch.
 *   The run's turns have the workflow caps (5 USD and 15 minutes), a question without the skill has the usual ones, and
 *   a Viewer who chooses the skill is refused the workflow, with the usual caps. With guided workflows off for the
 *   organisation (`specs.agent_workflows`), the skill runs without the workflow tools, with the usual caps, and keeps
 *   the saved run; on again, both are back. axe on the scope card; at 320 px the card fits.
 * - Autonomous on `shop-demo` (`brownfield-shop`, three areas and the knowledge note "Old checkout spec"): no card in
 *   any answer; a question becomes a comment on the product document; after Ana creates the proposals and accepts
 *   their sections, a turn that stops at its cost limit shows the usual message and the saved step is kept; "continue"
 *   then proposes an open point about the checkout feature's rule, with the note's words (RUL-4), and the run is done.
 *
 * Needs runner containers (`NEXGILE_DEV_RUNNERS=provider`) and the fake GitHub; skips without them. Its nightly
 * real-model variant is `skills-real/reverse-engineering.ts` in specs-skills-real.nightly.e2e.ts.
 */
import type { Page } from '@playwright/test'
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { platformScript, setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { ScriptedModel } from '../support/fixtures.ts'
import type { ConsoleGuard } from '../support/guards.ts'
import { REPO_ROOT } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { buildSkillProject, untilIndexed, type BuiltSkillProject } from './support/skill-projects.ts'
import { storedMarkdown } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const TEST_MODEL_KEY = 'e2e-fake-model-key'
const PLATFORM_API_LOG = join(REPO_ROOT, 'infra', '.data', 'logs', 'platform-api.log')

const RE_COOPERATIVE = "Write this project's documents from its code."
const RE_AUTONOMOUS = 'Reverse engineer the shop autonomously: do not ask me anything.'
const RE_CONTINUE = 'Continue the reverse engineering: I created the documents.'
const RE_HOLD = 'Continue the reverse engineering (this answer runs into its cost limit).'
const WARM_UP = 'What does this shop sell?'
const RE_SWITCHED_OFF = "Write this project's documents from its code (asked while guided workflows are off)."
const STILL_ON = 'The guided workflows are on: get_workflow_state is offered.'
const TURNED_OFF = 'Guided workflows are turned off for now, so I go on without saving: a new chat cannot carry this run on.'
/** The workflow tools' refusal for a person who may not suggest (`apps/platform-api/src/mcp/tools/workflow-state.ts`). */
const NOT_SUGGESTER = 'Only people who may suggest in this project (Commenters and above) can follow a guided workflow in it.'

// ── the page ─────────────────────────────────────────────────────────────────

const chat = (page: Page) => page.locator('[data-agent-chat]')
const answer = (page: Page) => chat(page).locator('[data-chat-message="agent"]').last()
const card = (page: Page) => chat(page).locator('[data-chat-questions]').last()
const box = (page: Page) => chat(page).locator('[data-chat-question]')
const askPage = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/ask`

/** Types `text` in the question box and sends it; with `skill`, chooses Reverse engineering in the "/" menu first. */
async function ask(page: Page, text: string, options: { skill?: boolean } = {}): Promise<void> {
  const before = await chat(page).locator('[data-chat-message="agent"]').count()
  if (options.skill) {
    await box(page).click()
    await box(page).pressSequentially('/reverse')
    const menu = chat(page).locator('[data-chat-skill-menu]')
    await expect(menu.locator('[role="option"]')).toHaveCount(1)
    await box(page).press('ArrowDown')
    await box(page).press('Enter')
    await expect(chat(page).locator('[data-chat-skill="reverse-engineering"]')).toBeVisible()
  }
  await box(page).fill(text)
  await chat(page).locator('[data-chat-send]').click()
  await expect(chat(page).locator('[data-chat-message="agent"]')).toHaveCount(before + 1, { timeout: 30_000 })
}

async function answered(page: Page): Promise<void> {
  await expect(answer(page)).toHaveAttribute('data-answer-status', 'done', { timeout: 420_000 })
}

/** Chooses the card's option `option` (`a`, `b`) by keyboard and sends the answers with Enter. */
async function choose(page: Page, option: 'a' | 'b'): Promise<void> {
  await expect(card(page)).toHaveAttribute('data-questions-state', 'open')
  await card(page).locator('[data-question-option="q1:a"] input').focus()
  await page.keyboard.press(option === 'b' ? 'ArrowDown' : 'Space')
  await expect(card(page).locator(`[data-question-option="q1:${option}"] input`)).toBeChecked()
  await card(page).locator('[data-questions-submit]').focus()
  await page.keyboard.press('Enter')
}

/** Chooses the card's option `option` and waits for the next answer to finish (not the card's own answer). */
async function chooseAndWait(page: Page, option: 'a' | 'b'): Promise<void> {
  const before = await chat(page).locator('[data-chat-message="agent"]').count()
  await choose(page, option)
  await expect(chat(page).locator('[data-chat-message="agent"]')).toHaveCount(before + 1, { timeout: 30_000 })
  await answered(page)
}

// ── the stack ────────────────────────────────────────────────────────────────

/** The organisation's shared AI connection to the scripted model (as specs-agent-chat.e2e.ts). */
async function shareConnection(team: SpecsTeam, model: Pick<ScriptedModel, 'baseUrl' | 'model'>): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: TEST_MODEL_KEY, workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: { expectedVersion: policy.version, allowedModels: policy.allowedModels, allowedMcpServers: policy.allowedMcpServers, defaultPermissionMode: policy.defaultPermissionMode, allowWorkspaceConnections: policy.allowWorkspaceConnections, defaultConnectionSlug: 'scripted' },
  })
}

/** Runner containers coming and going change Docker's networks under the pages (specs-agent-chat.e2e.ts). */
function allowNetworkChanges(team: SpecsTeam, ownerGuard: ConsoleGuard): void {
  ownerGuard.allow('net::ERR_NETWORK_CHANGED')
  for (const person of Object.values(team.people)) person.consoleGuard.allow('net::ERR_NETWORK_CHANGED')
}

/** Runs SQL with the stack's own database login (`infra/.env.local`, never printed); the ids are this test's own. */
async function systemSql<T = unknown>(statements: string[]): Promise<T[][]> {
  const code = [
    'const sql = new Bun.SQL(process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL, { max: 1 })',
    'const out = []',
    `for (const q of ${JSON.stringify(statements)}) out.push(await sql.unsafe(q))`,
    'await sql.close()',
    'console.log(JSON.stringify(out))',
  ].join('\n')
  return JSON.parse((await platformScript(['-e', code])).trim().split('\n').at(-1)!) as T[][]
}

const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** The project's saved Reverse engineering run (`spec_workflow_runs`), or null. */
async function savedRun(projectId: string): Promise<Record<string, any> | null> {
  const [rows] = await systemSql<{ state: Record<string, any> }>([`select state from spec_workflow_runs where project_id = ${literal(projectId)} and workflow = 'reverse_engineering'`])
  return rows![0]?.state ?? null
}

/** The end of platform-api's log. On a stack that has run for days the whole of it is longer than a string can be. */
function endOfLog(bytes = 64 * 1024 * 1024): string {
  const file = openSync(PLATFORM_API_LOG, 'r')
  try {
    const { size } = fstatSync(file)
    const end = Buffer.alloc(Math.min(size, bytes))
    readSync(file, end, 0, end.length, size - end.length)
    return end.toString('utf8')
  } finally {
    closeSync(file)
  }
}

/** The caps platform-api gave each turn of the chat (`specs.agent_chat.turn_started`), oldest first. */
function capsOf(chatId: string): Array<{ maxCostUsd: number; workflow: string }> {
  return endOfLog()
    .split('\n')
    .filter((l) => l.includes('specs.agent_chat.turn_started') && l.includes(chatId))
    .map((l) => JSON.parse(l.slice(l.indexOf('{'))) as { max_cost_usd: number; workflow_caps: string })
    .map((e) => ({ maxCostUsd: e.max_cost_usd, workflow: e.workflow_caps }))
}

/** The id of the person's chat in the project they wrote in last (the list is newest first). */
async function chatIdOf(team: SpecsTeam, email: string, projectId: string): Promise<string> {
  return (await clientOf(team, team.people[email]!).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId }, query: {} })).items[0]!.id
}

async function suggestionsOn(team: SpecsTeam, documentId: string, status: 'pending' | 'decided') {
  return (await clientOf(team).call('specs.suggestions.list', { params: { orgId: team.orgId, documentId }, query: { status } })).items
}

async function threadsOn(team: SpecsTeam, documentId: string) {
  return (await clientOf(team).call('specs.comments.listThreads', { params: { orgId: team.orgId, documentId }, query: { status: 'all' } })).items
}

// ── the scripted model: what the skill does, step by step ────────────────────

/** RUL-1: a rule of a feature document with the line of code that decides it: a run proposes no feature in which none is named. */
interface Rule {
  id: string
  text: string
  path: string
  line: number
  quote: string
}

interface Feature {
  title: string
  name: string
  parent?: string
  paths: string[]
  requirements: Rule[]
  files: string[]
  folders?: string[]
}

interface ReProject {
  folder: string
  repository: string
  areas: Array<{ name: string; paths: string[]; files: number }>
  leftOut: Array<{ name: string; paths: string[] }>
  features: Feature[]
  steering: { product: string; tech: string; structure: string }
}

/** What the code of the two repositories (infra/dev/fixtures) says, as the run writes it. */
const RULES = {
  todo: { id: 'REQ-TOD-001', text: 'A to-do item has a number id, a title and whether it is done.', path: 'src/todo.ts', line: 3, quote: '  id: number' },
  cheapestFirst: { id: 'REQ-CAT-001', text: 'Products are listed cheapest first, out of stock ones too.', path: 'src/catalog/products.ts', line: 21, quote: '  return [...products.values()].filter((p) => !category || p.category === category).sort((a, b) => a.priceCents - b.priceCents)' },
  search: { id: 'REQ-SEA-001', text: 'A search finds the products whose name holds every word, at most 20.', path: 'src/catalog/search.ts', line: 9, quote: '    .slice(0, 20)' },
  tenOfOne: { id: 'REQ-CRT-001', text: 'A cart holds at most 10 of one product.', path: 'src/checkout/cart.ts', line: 9, quote: 'export const MAX_PER_LINE = 10' },
  signedIn: { id: 'REQ-CHK-001', text: 'Only a signed-in customer can check out.', path: 'src/checkout/checkout.ts', line: 18, quote: "  if (!account) throw new Error('sign_in_required')" },
  signUp: { id: 'REQ-ACC-001', text: 'An address signs up once; a password has at least 12 characters.', path: 'src/accounts/accounts.ts', line: 13, quote: "  if (password.length < 12) throw new Error('password_too_short')" },
  session: { id: 'REQ-SES-001', text: 'A session ends 30 minutes after it was last used.', path: 'src/accounts/sessions.ts', line: 4, quote: 'export const SESSION_IDLE_MINUTES = 30' },
} satisfies Record<string, Rule>

const DEMO: ReProject = {
  folder: 'brownfield-demo',
  repository: 'specs-demo',
  areas: [{ name: 'To-do items', paths: ['src'], files: 1 }],
  leftOut: [
    { name: "The project's own spec", paths: ['.nexgile'] },
    { name: 'Package and README', paths: ['package.json', 'README.md'] },
  ],
  features: [{ title: 'To-do items', name: 'todo-items', paths: ['src/todo.ts'], requirements: [RULES.todo], files: ['src/todo.ts'], folders: ['src'] }],
  steering: {
    product: 'A tiny to-do list library: a to-do item has an id, a title and whether it is done.',
    tech: 'TypeScript run with Bun; `bun test` runs the tests.',
    structure: "`src/` holds the library (`src/todo.ts`); `.nexgile/` holds the project's spec.",
  },
}

const SHOP: ReProject = {
  folder: 'brownfield-shop',
  repository: 'shop-demo',
  areas: [
    { name: 'Catalogue', paths: ['src/catalog'], files: 2 },
    { name: 'Cart and checkout', paths: ['src/checkout'], files: 3 },
    { name: 'Accounts', paths: ['src/accounts'], files: 3 },
  ],
  leftOut: [
    { name: 'Sample data', paths: ['scripts'] },
    { name: 'Package and README', paths: ['package.json', 'README.md'] },
  ],
  features: [
    { title: 'Catalogue', name: 'catalogue', paths: ['src/catalog/products.ts'], requirements: [RULES.cheapestFirst], files: ['src/catalog/products.ts'], folders: ['src/catalog'] },
    { title: 'Product search', name: 'product-search', parent: 'catalogue', paths: ['src/catalog/search.ts'], requirements: [RULES.search], files: ['src/catalog/search.ts'] },
    { title: 'Checkout', name: 'checkout', paths: ['src/checkout'], requirements: [RULES.tenOfOne, RULES.signedIn], files: ['src/checkout/cart.ts', 'src/checkout/checkout.ts'], folders: ['src/checkout'] },
    { title: 'Accounts', name: 'accounts', paths: ['src/accounts/accounts.ts'], requirements: [RULES.signUp], files: ['src/accounts/accounts.ts'] },
    { title: 'Sessions', name: 'sessions', parent: 'accounts', paths: ['src/accounts/sessions.ts'], requirements: [RULES.session], files: ['src/accounts/sessions.ts'] },
  ],
  steering: {
    product: 'Corner shop sells tea, coffee and cups online: a catalogue with search, a cart and checkout, and customer accounts.',
    tech: 'TypeScript run with Bun (`Bun.password` hashes passwords); `bun test` runs the tests.',
    structure: '`src/catalog/`, `src/checkout/` and `src/accounts/` are the three parts; `scripts/` holds the sample data.',
  },
}

/** The starter text's line of guidance each steering document's first section holds. */
const GUIDANCE = { product: 'What the product does, and the problem it solves.', tech: 'Languages, frameworks, services and the versions that matter.', structure: 'Each top-level folder and what it holds.' }
const USERS_GUIDANCE = 'Who uses it, and what they need from it.'
/** RUL-4: the point about the checkout feature's rule, and what the old spec says against it. */
const OLD_SPEC_TITLE = 'Can guests check out without an account?'
const OLD_SPEC_SAYS = 'Guests can check out without an account: they give an email address at checkout, and the receipt goes there.'
const SIGNED_IN = RULES.signedIn.text

/** What one test's scripted run needs to know of its project, and what the model saw. */
interface Run {
  p: ReProject
  key: string
  steering: { product: string; tech: string; structure: string }
  oldSpecFileId: string | null
  /** The feature documents Ana created, by name (set before "continue"). */
  created: Record<string, string>
  /** The tool results the model read, by tool. */
  results: Record<string, string[]>
  /** The tool calls whose results are in `results`. */
  seen: Set<string>
  /** The Specs tools offered to the last turn asked while guided workflows were off, by bare name. */
  offered?: string[]
}

const scope = (p: ReProject, confirmed: boolean) => ({ areas: p.areas, covered: [], leftOut: p.leftOut, budgetUsd: 2, confirmed })
const tree = (p: ReProject, step: 'feature_document' | 'done' = 'feature_document') =>
  p.features.map((f) => ({
    name: f.title,
    ...(f.parent ? { parent: p.features.find((g) => g.name === f.parent)!.title } : {}),
    paths: f.paths,
    step,
    ...(step === 'done' ? { featureDocument: f.name, designDocument: `${f.name}-design` } : {}),
  }))

const scopeText = (p: ReProject) =>
  [
    `I read the code of ${p.repository}.`,
    '',
    '### Areas',
    '',
    ...p.areas.map((a) => `- **${a.name}**: ${a.paths.map((x) => `\`${x}\``).join(', ')} (${a.files} files)`),
    '',
    '### Already covered',
    '',
    'Nothing yet: the product, tech and structure documents still hold their starter text.',
    '',
    '### Left out',
    '',
    ...p.leftOut.map((a) => `- ${a.name}: ${a.paths.map((x) => `\`${x}\``).join(', ')}`),
    '',
    '### Estimated cost',
    '',
    'About 2 USD (an estimate, from the file counts).',
    '',
    '```mermaid',
    'flowchart LR',
    ...p.areas.map((a, i) => `  a${i}["${a.name} (${a.files} files)"]`),
    '  subgraph out [Left out]',
    ...p.leftOut.map((a, i) => `    o${i}["${a.name}"]`),
    '  end',
    '```',
  ].join('\n')

const treeText = (p: ReProject) => ['The features, as a tree:', '', ...p.features.map((f) => `${f.parent ? '  ' : ''}- **${f.title}**: ${f.paths.map((x) => `\`${x}\``).join(', ')}`)].join('\n')

const featureMarkdown = (f: Feature) =>
  ['## Overview', '', `${f.title}, as the code does it today.`, '', '## Requirements', '', ...f.requirements.map((r) => `- ${r.id}: ${r.text}`), '', '## Out of scope', '', 'Anything the code above does not do.'].join('\n')

const evidenceOf = (f: Feature) => f.requirements.map((r) => ({ rule: r.id, path: r.path, lineFrom: r.line, quote: r.quote }))

const designMarkdown = (f: Feature) =>
  [`The design of the feature document ${f.title} (\`${f.name}\`).`, '', '## Overview', '', `How ${f.title.toLowerCase()} is built.`, '', '## Components', '', ...f.files.map((x) => `- #[[file:${x}]]`), ...(f.folders ?? []).map((x) => `- #[[folder:${x}]]`)].join('\n')

/** The rules for the pages that it proposes: a design's, and those for requirements, which the page of a feature has too where Specs is in full depth (DPH-4). */
const writingRules = <T>(read: (skill: string) => T): T[] => ['design-writing-rules', 'requirements-writing-rules'].map(read)

/** The messages after the person's last one: this answer's steps so far. */
function sinceUser(body: any): any[] {
  const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
  let i = messages.length - 1
  while (i >= 0 && messages[i]?.role !== 'user') i--
  return messages.slice(i + 1)
}
const stepOf = (body: any) => sinceUser(body).filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0).length
const textOf = (m: any): string => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((c: any) => (typeof c?.text === 'string' ? c.text : '')).join('\n') : '')
const resultsOf = (body: any) => sinceUser(body).filter((m) => m?.role === 'tool').map(textOf)
const toolOf = (body: any, name: string) => offeredToolName(body, new RegExp(`__${name}$`))

/**
 * The scripted model for the runs of `runs` (by project key): each answer of the skill, in steps, as the harness's
 * `reCooperative` and `reAutonomous` script it. Anything else gets the default reply.
 */
function reResponder(runs: Map<string, Run>) {
  return (body: any) => {
    const all = JSON.stringify(body?.messages ?? [])
    const run = [...runs.values()].find((r) => all.includes(`(key ${r.key},`))
    if (!run) return undefined
    const said = lastUserText(body)
    const step = stepOf(body)
    const t = (name: string) => toolOf(body, name)
    const call = (name: string, args: Record<string, unknown>) => ({ name: t(name)!, arguments: args })
    const { p, key } = run
    const state = (s: Record<string, unknown>) => call('set_workflow_state', { project: key, workflow: 'reverse_engineering', state: s })
    // each tool result the model read once, by the bare name of its tool (`mcp__specs-chat-…__name`)
    const record = () => {
      const names = new Map<string, string>()
      for (const m of sinceUser(body)) for (const c of Array.isArray(m?.tool_calls) ? m.tool_calls : []) names.set(String(c?.id), String(c?.function?.name ?? c?.name ?? ''))
      for (const m of sinceUser(body)) {
        if (m?.role !== 'tool' || run.seen.has(String(m.tool_call_id))) continue
        run.seen.add(String(m.tool_call_id))
        ;(run.results[(names.get(String(m.tool_call_id)) ?? 'tool').replace(/^.*__/, '')] ??= []).push(textOf(m))
      }
    }
    const confirmed = { mode: 'cooperative', scope: scope(p, true), features: tree(p), featureTreeConfirmed: true }
    const suggestions = () => [
      call('suggest_spec_change', { document: run.steering.product, kind: 'replace', quote: { exact: GUIDANCE.product }, text: p.steering.product, note: 'From the code: what the product does.' }),
      call('suggest_spec_change', { document: run.steering.tech, kind: 'replace', quote: { exact: GUIDANCE.tech }, text: p.steering.tech, note: 'From the code: its stack and commands.' }),
      call('suggest_spec_change', { document: run.steering.structure, kind: 'replace', quote: { exact: GUIDANCE.structure }, text: p.steering.structure, note: 'From the code: its folders.' }),
    ]
    const proposals = () =>
      p.features.flatMap((f) => [
        call('propose_document', { type: 'feature', title: f.title, name: f.name, ...(f.parent ? { parent: f.parent } : {}), markdown: featureMarkdown(f), evidence: evidenceOf(f), summary: `The ${f.title} feature, from the code` }),
        call('propose_document', { type: 'system_design', title: `${f.title} design`, name: `${f.name}-design`, scope: 'module', markdown: designMarkdown(f), summary: `How ${f.title} is built, linked to its code` }),
      ])

    // guided workflows off for the organisation: no workflow tool is offered; the run goes on without saving
    if (said.includes(RE_SWITCHED_OFF)) {
      if (t('get_workflow_state')) return { content: STILL_ON }
      if (step === 0) {
        run.offered = (Array.isArray(body?.tools) ? body.tools : []).map((x: any) => String(x?.function?.name ?? x?.name ?? '').replace(/^.*__/, '')).sort()
        return { toolCalls: [call('get_code_index_status', { project: key })] }
      }
      record()
      return { content: TURNED_OFF, toolCalls: [call('ask_questions', { questions: [{ question: 'How should I work?', options: ['Cooperative', 'Autonomous'], recommended: 0 }] })] }
    }

    // the start (both modes): the saved run, then the code index; it stops when the code cannot be read
    if (said.includes(RE_COOPERATIVE) || said.includes(RE_AUTONOMOUS)) {
      const autonomous = said.includes(RE_AUTONOMOUS)
      if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' }), call('get_code_index_status', { project: key })] }
      if (step === 1) {
        record()
        // a Viewer: the platform refuses the workflow's tools; the answer says so and saves nothing
        if (resultsOf(body).some((r) => r.includes(NOT_SUGGESTER))) return { content: `You cannot run Reverse engineering in ${key}: ${NOT_SUGGESTER} Nothing was saved.` }
        const index = resultsOf(body).find((r) => r.includes('Code index of the repositories') || r.includes('no connected repository')) ?? ''
        if (index.includes('no connected repository')) {
          const url = /\((https?:\/\/[^)\s]+\/settings\/repositories)\)/.exec(index)?.[1] ?? ''
          return { content: `I cannot start: no repository is connected to this project, so there is no code to read. A project admin connects one under [Settings, Repositories](${url}). Nothing was saved.` }
        }
        if (!index.includes('Every connected repository is indexed')) {
          const waiting = /Not ready: (.+?)\. Work/.exec(index)?.[1] ?? ''
          return { content: `I cannot start yet: ${waiting} is not indexed yet. Ask again once it is indexed. Nothing was saved.` }
        }
        if (!autonomous) return { content: `The code of ${p.repository} is indexed. How should I work?`, toolCalls: [call('ask_questions', { questions: [{ question: 'How should I work?', options: ['Cooperative', 'Autonomous'], recommended: 0 }] })] }
        return { toolCalls: [state({ step: 'scope', mode: 'autonomous', scope: scope(p, true) })] }
      }
      // autonomous: the scope and the tree settled, the steering documents, a question as a comment, the old spec,
      // then the proposals; the point about the checkout feature's rule waits for the document to be created
      const settled = { mode: 'autonomous', scope: scope(p, true), features: tree(p), featureTreeConfirmed: true }
      if (step === 2) return { toolCalls: [state({ step: 'steering', ...settled })] }
      if (step === 3) return { toolCalls: [...suggestions(), call('comment_on_document', { document: run.steering.product, quote: { exact: USERS_GUIDANCE }, body: 'Who uses the shop: customers only, or staff who manage the products too? The code has no staff roles.' })] }
      if (step === 4) return { toolCalls: [call('search_knowledge', { project: key, query: 'checkout' }), call('read_knowledge_file', { fileId: run.oldSpecFileId })] }
      if (step === 5) {
        record()
        return { toolCalls: [state({ step: 'features', ...settled, steering: ['product', 'tech', 'structure'] }), ...writingRules((skill) => call('read_skill', { project: key, skill }))] }
      }
      if (step === 6) return { toolCalls: proposals() }
      if (step === 7) {
        record()
        return { toolCalls: [state({ step: 'features', ...settled, steering: ['product', 'tech', 'structure'], features: tree(p, 'done'), note: 'Propose a point on the checkout feature: the Old checkout spec lets guests check out; the code refuses them.' })] }
      }
      // the answer's text is its last message: what it saved and wrote, and what the person does next
      record()
      return { content: `${scopeText(p)}\n\n${treeText(p)}\n\nI proposed a feature and a design document for each feature. Press Create on them, parents first, review their suggestions, and say "continue".` }
    }

    // cooperative: Cooperative chosen; a step saved too early is refused; the scope with its diagram and its card
    if (said.includes('How should I work?')) {
      if (step === 0) return { toolCalls: [state({ step: 'steering', ...confirmed, scope: scope(p, false), featureTreeConfirmed: false })] }
      if (step === 1) {
        record()
        return { toolCalls: [state({ step: 'mode', mode: 'cooperative' })] }
      }
      if (step === 2) return { content: scopeText(p), toolCalls: [state({ step: 'scope', mode: 'cooperative', scope: scope(p, false) }), call('ask_questions', { questions: [{ question: 'Is this the scope to analyse?', options: ['Yes, go on', 'Change it'], recommended: 0, other: true }] })] }
      return { content: '' }
    }
    if (said.includes('Is this the scope to analyse?')) {
      if (step === 0) return { content: treeText(p), toolCalls: [state({ step: 'feature_tree', mode: 'cooperative', scope: scope(p, true), features: tree(p), featureTreeConfirmed: false }), call('ask_questions', { questions: [{ question: 'Is this the feature tree to write?', options: ['Yes, write the documents', 'Change it'], recommended: 0, other: true }] })] }
      return { content: '' }
    }
    if (said.includes('Is this the feature tree to write?')) {
      if (step === 0) return { toolCalls: [state({ step: 'steering', ...confirmed })] }
      if (step === 1) return { toolCalls: suggestions() }
      if (step === 2) return { toolCalls: [state({ ...confirmed, step: 'features', steering: ['product', 'tech', 'structure'] }), ...writingRules((skill) => call('read_skill', { project: key, skill }))] }
      if (step === 3) return { toolCalls: proposals() }
      if (step === 4) {
        record()
        return { toolCalls: [state({ ...confirmed, step: 'done', steering: ['product', 'tech', 'structure'], features: tree(p, 'done') })] }
      }
      record()
      return { content: 'The run is done: I suggested in the product, tech and structure documents and proposed a feature document and a design document for each feature. Press Create on the proposals, parents first, and review the suggestions in each document.' }
    }

    // a turn that runs into its cost limit: held until the test ends it as the runner would
    if (said.includes(RE_HOLD)) return step === 0 ? { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' })] } : { content: 'Reading the saved run…', delayMs: 240_000 }

    // autonomous, after Ana created the documents: the point and the comment, then done
    if (said.includes(RE_CONTINUE)) {
      const settled = { mode: 'autonomous', scope: scope(p, true), features: tree(p, 'done'), featureTreeConfirmed: true, steering: ['product', 'tech', 'structure'] }
      if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' })] }
      if (step === 1) {
        record()
        return {
          toolCalls: [
            call('propose_open_point', { kind: 'behaviour', title: OLD_SPEC_TITLE, rule: { documentId: run.created.checkout, rule: SIGNED_IN }, sides: [{ fileId: run.oldSpecFileId, section: 'Who can check out', quote: OLD_SPEC_SAYS }] }),
            call('comment_on_document', { document: run.created.sessions, body: 'Is 30 minutes the idle time you want for a session? The code ends a session 30 minutes after it was last used (`src/accounts/sessions.ts`).' }),
          ],
        }
      }
      if (step === 2) {
        record()
        return { toolCalls: [state({ step: 'done', ...settled })] }
      }
      return { content: 'I proposed an open point about the checkout feature (the old spec against the code) and asked about the session time on the sessions feature. The run is done.' }
    }
    return undefined
  }
}

function newRun(p: ReProject, built: BuiltSkillProject): Run {
  const doc = (name: string) => built.documentIds[built.fixture.documents.find((d) => d.kind === 'steering' && d.name === name)!.id]!
  return {
    p,
    key: built.key,
    steering: { product: doc('product'), tech: doc('tech'), structure: doc('structure') },
    oldSpecFileId: built.noteIds['Old checkout spec'] ?? null,
    created: {},
    results: {},
    seen: new Set(),
  }
}

/** Presses Create on each proposal of the answer, as they are shown: a child that is created before its parent goes under it later. */
async function createAll(page: Page, count: number): Promise<void> {
  const proposals = answer(page).locator('[data-proposal-kind="document"]')
  await expect(proposals).toHaveCount(count, { timeout: 30_000 })
  for (let i = 0; i < count; i++) {
    await proposals.nth(i).locator('[data-proposal-apply]').click()
    await expect(proposals.nth(i).locator('[data-proposal-applied]')).toBeVisible({ timeout: 30_000 })
  }
}

/** The project's design documents by name. */
async function designDocs(team: SpecsTeam, projectId: string): Promise<Map<string, string>> {
  const { items } = await clientOf(team).call('specs.designDocs.list', { params: { orgId: team.orgId, projectId }, query: {} })
  return new Map(items.map((d) => [d.name, d.id]))
}

/**
 * The person reviews the documents the run proposed: they accept each suggestion on them (a created document holds its
 * title, and its sections as the agent's suggestions, or its whole text in full depth; the run itself accepts none).
 */
async function acceptAll(team: SpecsTeam, email: string, documentIds: string[]): Promise<void> {
  const client = clientOf(team, team.people[email]!)
  for (const id of documentIds) {
    const pending = await suggestionsOn(team, id, 'pending')
    // in full depth Create makes the page with its text (BIG-2), and nothing of it waits
    if (pending.length === 0 && (await isInDepth(team))) {
      expect(await storedMarkdown(team, id), 'the page has its sections').toMatch(/^## \S/m)
      continue
    }
    expect(pending.length, "the document's sections are suggestions").toBeGreaterThan(0)
    expect(pending.every((x) => x.source === 'agent'), 'by the agent').toBe(true)
    for (const x of pending) await client.call('specs.suggestions.accept', { params: { orgId: team.orgId, suggestionId: x.id } })
  }
}

/** Each design document's code links as `path: status`, as the run's design text links them, all `ok`. */
const linksOf = (p: ReProject) => Object.fromEntries(p.features.map((f) => [`${f.name}-design`, [...f.files, ...(f.folders ?? [])].map((x) => `${x}: ok`)]))

/** Waits until each design document of the project has its code links stored and checked against the default branch. */
async function expectDesignLinks(team: SpecsTeam, projectId: string, expected: Record<string, string[]>): Promise<void> {
  const client = clientOf(team)
  await expect
    .poll(
      async () => {
        const out: Record<string, string[]> = {}
        for (const [name, id] of await designDocs(team, projectId)) {
          const links = await client.call('specs.designDocs.links', { params: { orgId: team.orgId, documentId: id } })
          out[name] = links.items.filter((l) => l.kind === 'code').map((l) => `${l.targetPath}: ${l.status}`)
        }
        return out
      },
      { message: "the design documents' code links are checked", timeout: 180_000, intervals: [2_000] },
    )
    .toEqual(expected)
}

test.describe('BRN-1.3: Reverse engineering with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('cooperative on specs-demo: it stops without code, asks the mode, the scope and the tree, writes nothing before both are confirmed, then suggests and proposes; the design links are ok; the caps; a Viewer', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(1_200_000)
    const runs = new Map<string, Run>()
    const model = await scriptedModel(reResponder(runs), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const ana = team.people[ANA]!.page

    // a project with no repository: it stops at once and says to connect one; nothing is saved
    const bare = await createProject(team, { name: 'No code yet', key: 'NOC', description: 'A project with no repository', visibility: 'organisation' })
    await addProjectMember(team, bare.id, ANA, 'editor')
    runs.set('NOC', { p: DEMO, key: 'NOC', steering: { product: '', tech: '', structure: '' }, oldSpecFileId: null, created: {}, results: {}, seen: new Set() })
    await ana.goto(askPage(team, 'NOC'))
    await ask(ana, RE_COOPERATIVE, { skill: true })
    await answered(ana)
    await expect(answer(ana)).toContainText('no repository is connected to this project')
    await expect(answer(ana).locator('a[href$="/specs/NOC/settings/repositories"]')).toBeVisible()
    await expect(card(ana)).toHaveCount(0)
    expect(runs.get('NOC')!.results.get_code_index_status?.join('\n')).toContain('NOC has no connected repository')
    expect(await savedRun(bare.id)).toBeNull()

    // the demo project, its repository connected: asked at once, the code is not indexed yet; it names it and stops
    const built = await buildSkillProject(team, DEMO.folder, { editor: ANA, fakeGithub })
    await addProjectMember(team, built.projectId, VIC, 'viewer')
    const run = newRun(DEMO, built)
    runs.set(run.key, run)
    await ana.goto(askPage(team, run.key))
    await ask(ana, RE_COOPERATIVE, { skill: true })
    await answered(ana)
    const chatId = await chatIdOf(team, ANA, built.projectId)
    const firstIndex = run.results.get_code_index_status!.at(-1)!
    if (firstIndex.includes('Every connected repository is indexed')) {
      // the workspace indexed the small repository before the agent asked: the stop is not shown this time
      test.info().annotations.push({ type: 'note', description: 'specs-demo was indexed before the first question read the index' })
      await expect(card(ana)).toHaveAttribute('data-questions-state', 'open')
    } else {
      expect(firstIndex).toMatch(new RegExp(`\`${built.repository!.replace('/', '\\/')}\`: (not indexed yet|still indexing)`))
      await expect(answer(ana)).toContainText(`${built.repository} is not indexed yet`)
      await expect(card(ana)).toHaveCount(0)
      expect(await savedRun(built.projectId)).toBeNull()
      await untilIndexed(team, built.projectId)
      await ask(ana, RE_COOPERATIVE, { skill: true })
      await answered(ana)
    }

    // the mode card: Cooperative (recommended), chosen by keyboard
    await expect(answer(ana)).toContainText(`The code of ${DEMO.repository} is indexed.`)
    await expect(card(ana).locator('[data-question-option="q1:a"]')).toContainText(new RegExp(`Cooperative\\s*${en('specs.agent.chat.questions.recommended')}`))
    await chooseAndWait(ana, 'a')

    // the scope: its four parts and the drawn diagram, then its card; the step saved too early was refused
    for (const heading of ['Areas', 'Already covered', 'Left out', 'Estimated cost']) await expect(answer(ana).getByRole('heading', { name: heading })).toBeVisible()
    await expect(answer(ana).locator('[data-diagram="drawn"] [data-diagram-drawing] svg')).toContainText('To-do items (1 files)', { timeout: 15_000 })
    await expect(card(ana)).toContainText('Is this the scope to analyse?')
    expect(run.results.set_workflow_state?.[0], 'the platform refused the steering step before the scope and the tree were confirmed').toMatch(/confirm/i)
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'scope', mode: 'cooperative', scope: { confirmed: false } })
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })
    const wide = ana.viewportSize()!
    await ana.setViewportSize({ width: 320, height: 720 })
    const cardBox = await card(ana).boundingBox()
    expect(cardBox!.x + cardBox!.width, 'the card fits 320 px').toBeLessThanOrEqual(320)
    await ana.setViewportSize(wide)
    await chooseAndWait(ana, 'a')

    // the feature tree and its card; still nothing written
    await expect(answer(ana)).toContainText('The features, as a tree:')
    await expect(card(ana)).toContainText('Is this the feature tree to write?')
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'feature_tree', scope: { confirmed: true }, featureTreeConfirmed: false })
    for (const id of Object.values(run.steering)) {
      expect(await suggestionsOn(team, id, 'pending'), 'no suggestion before both cards are confirmed').toEqual([])
      expect(await threadsOn(team, id)).toEqual([])
    }
    expect(await chat(ana).locator('[data-proposal-kind]').count(), 'no proposal before both cards are confirmed').toBe(0)
    await chooseAndWait(ana, 'a')

    // the writes: a suggestion of the agent on each steering document, a feature and a design proposal
    await expect(answer(ana)).toContainText('The run is done')
    for (const [name, id] of Object.entries(run.steering)) {
      const pending = await suggestionsOn(team, id, 'pending')
      expect(pending.map((s) => s.source), `${name}: one suggestion of the agent`).toEqual(['agent'])
    }
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'done', featureTreeConfirmed: true, steering: ['product', 'tech', 'structure'] })
    await createAll(ana, 2)
    const features = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId: built.projectId } })).items
    expect(features.map((f) => f.name)).toEqual(['todo-items'])
    // nothing accepted or approved by the run: every suggestion is pending until Ana accepts the design's
    for (const id of Object.values(run.steering)) expect(await suggestionsOn(team, id, 'decided')).toEqual([])
    await acceptAll(team, ANA, [...(await designDocs(team, built.projectId)).values()])
    await expectDesignLinks(team, built.projectId, linksOf(DEMO))
    expect(linksOf(DEMO)).toEqual({ 'todo-items-design': ['src/todo.ts: ok', 'src: ok'] })

    // the run's turns had the workflow caps; a question without the skill in a new chat has the usual ones
    const caps = capsOf(chatId)
    expect(caps.length).toBeGreaterThanOrEqual(4)
    expect(caps.every((c) => c.workflow === 'reverse_engineering' && c.maxCostUsd === 5), JSON.stringify(caps)).toBe(true)
    await ana.goto(askPage(team, run.key))
    await chat(ana).locator('[data-chat-new]').click()
    await ask(ana, 'Which files hold the to-do items?')
    const plainChat = await chatIdOf(team, ANA, built.projectId)
    await answered(ana)
    expect(capsOf(plainChat)).toEqual([{ maxCostUsd: 0.5, workflow: 'none' }])

    // a Viewer may choose the skill, but the platform refuses the workflow to them: the answer says so, nothing is
    // saved over Ana's run, no card, and the turn had the usual caps
    const vic = team.people[VIC]!.page
    await vic.goto(askPage(team, run.key))
    await ask(vic, RE_COOPERATIVE, { skill: true })
    const viewerChat = await chatIdOf(team, VIC, built.projectId)
    await answered(vic)
    expect(run.results.get_workflow_state!.at(-1)).toContain(NOT_SUGGESTER)
    await expect(answer(vic)).toContainText(`You cannot run Reverse engineering in ${run.key}`)
    await expect(card(vic)).toHaveCount(0)
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'done', mode: 'cooperative' })
    expect(capsOf(viewerChat)).toEqual([{ maxCostUsd: 0.5, workflow: 'none' }])

    // guided workflows off for the organisation (the kill switch): the skill still runs, without the workflow tools
    // and with the usual caps, and Ana's saved run is kept; on again, the tools and the workflow caps are back
    const askSwitched = async (expected: string): Promise<string> => {
      let id = ''
      await expect(async () => {
        await ana.goto(askPage(team, run.key))
        await chat(ana).locator('[data-chat-new]').click()
        await ask(ana, RE_SWITCHED_OFF, { skill: true })
        id = await chatIdOf(team, ANA, built.projectId)
        await answered(ana)
        await expect(answer(ana)).toContainText(expected, { timeout: 1_000 })
      }).toPass({ timeout: 180_000 })
      return id
    }
    await setFlag('specs.agent_workflows', '--deny-org', team.orgSlug)
    try {
      const offChat = await askSwitched(TURNED_OFF)
      expect(run.offered).toContain('get_code_index_status')
      expect(run.offered).toContain('ask_questions')
      expect(run.offered).not.toContain('get_workflow_state')
      expect(run.offered).not.toContain('set_workflow_state')
      await expect(card(ana)).toContainText('How should I work?')
      // in full depth a chat that is asked to write has the room of a long answer without a guided workflow too
      expect(capsOf(offChat)).toEqual([(await isInDepth(team)) ? { maxCostUsd: 5, workflow: 'writing' } : { maxCostUsd: 0.5, workflow: 'none' }])
      expect(await savedRun(built.projectId)).toMatchObject({ step: 'done', mode: 'cooperative', featureTreeConfirmed: true })
    } finally {
      await setFlag('specs.agent_workflows', '--remove-deny-org', team.orgSlug)
    }
    const onChat = await askSwitched(STILL_ON)
    expect(capsOf(onChat)).toEqual([{ maxCostUsd: 5, workflow: 'reverse_engineering' }])
  })

  test('autonomous on shop-demo: no card; a question becomes a comment; a turn stopped at its cost limit keeps the saved step; "continue" proposes an open point about the checkout feature\'s rule, with the old spec\'s words', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(1_200_000)
    const runs = new Map<string, Run>()
    const model = await scriptedModel(reResponder(runs), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const ana = team.people[ANA]!.page
    const built = await buildSkillProject(team, SHOP.folder, { editor: ANA, fakeGithub })
    const run = newRun(SHOP, built)
    runs.set(run.key, run)
    expect(run.oldSpecFileId).toBeTruthy()

    // a first question makes the project's agent workspace, which indexes the repository
    await ana.goto(askPage(team, run.key))
    await ask(ana, WARM_UP)
    await answered(ana)
    await untilIndexed(team, built.projectId)

    // the run, autonomous: no card, the steering suggestions, a question as a comment, ten proposals
    await ask(ana, RE_AUTONOMOUS, { skill: true })
    const chatId = await chatIdOf(team, ANA, built.projectId)
    await answered(ana)
    await expect(answer(ana)).toContainText('Press Create on them, parents first')
    await expect(chat(ana).locator('[data-chat-questions]')).toHaveCount(0)
    expect(run.results.read_knowledge_file?.join('\n')).toContain('Guests can check out without an account')
    for (const [name, id] of Object.entries(run.steering)) expect((await suggestionsOn(team, id, 'pending')).map((s) => s.source), name).toEqual(['agent'])
    const asked = await threadsOn(team, run.steering.product)
    expect(asked).toHaveLength(1)
    expect(JSON.stringify(asked[0])).toContain('Who uses the shop')
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'features', mode: 'autonomous', featureTreeConfirmed: true, scope: { confirmed: true } })
    await createAll(ana, 10)
    const nodes = (await clientOf(team).call('specs.features.tree', { params: { orgId: team.orgId, projectId: built.projectId } })).items
    const byName = new Map(nodes.map((n) => [n.name, n]))
    expect([...byName.keys()].sort()).toEqual(['accounts', 'catalogue', 'checkout', 'product-search', 'sessions'])
    expect(byName.get('product-search')!.parentId).toBe(byName.get('catalogue')!.id)
    expect(byName.get('sessions')!.parentId).toBe(byName.get('accounts')!.id)
    run.created = { checkout: byName.get('checkout')!.id, sessions: byName.get('sessions')!.id }
    // Ana reviews the new documents as the answer says (she accepts their sections), and their code links are ok
    await acceptAll(team, ANA, [...nodes.map((n) => n.id), ...(await designDocs(team, built.projectId)).values()])
    await expectDesignLinks(team, built.projectId, linksOf(SHOP))

    // a turn that runs into its cost limit ends with the usual message; the saved step is kept
    await ask(ana, RE_HOLD)
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'streaming', { timeout: 120_000 })
    await expect(answer(ana)).toContainText('Reading the saved run', { timeout: 120_000 })
    await systemSql([
      `with m as (update spec_agent_chat_messages set status = 'failed', error_code = 'cost_limit', seq = seq + 1, finished_at = now()
         where chat_id = ${literal(chatId)} and role = 'agent' and status = 'streaming' returning id, chat_id, seq)
       select pg_notify('agent_chat', chat_id::text || ':' || id::text || ':' || seq::text) from m`,
    ])
    await expect(answer(ana)).toContainText(en('specs.agent.chat.errors.costLimit'), { timeout: 30_000 })
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'features', note: expect.stringContaining('Old checkout spec') })

    // "continue": the point and the comment on the created feature documents, then done
    await ask(ana, RE_CONTINUE)
    await answered(ana)
    await expect(answer(ana)).toContainText('The run is done.')
    // RUL-4: one point, the rule beside the old spec's words; no comment, and the document says what the code does
    expect(await threadsOn(team, run.created.checkout!)).toEqual([])
    const points = await clientOf(team).call('specs.openPoints.list', { params: { orgId: team.orgId, projectId: built.projectId }, query: { state: 'proposed' } as never })
    expect(points.items).toMatchObject([{ kind: 'behaviour', state: 'proposed', title: OLD_SPEC_TITLE }])
    const { point } = await clientOf(team).call('specs.openPoints.get', { params: { orgId: team.orgId, projectId: built.projectId, number: String(points.items[0]!.number) } as never })
    expect(point.rule).toMatchObject({ text: SIGNED_IN, document: { id: run.created.checkout } })
    expect(point.sides).toMatchObject([{ name: 'Old checkout spec', says: OLD_SPEC_SAYS }])
    expect(await storedMarkdown(team, run.created.checkout!)).toContain(SIGNED_IN)
    expect(await threadsOn(team, run.created.sessions!)).toHaveLength(1)
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'done' })
    await expect(chat(ana).locator('[data-chat-questions]')).toHaveCount(0)
    for (const id of Object.values(run.steering)) expect(await suggestionsOn(team, id, 'decided')).toEqual([])
    const caps = capsOf(chatId)
    expect(caps[0], 'the warm-up question had the usual caps').toEqual({ maxCostUsd: 0.5, workflow: 'none' })
    expect(caps.slice(1).every((c) => c.workflow === 'reverse_engineering'), JSON.stringify(caps)).toBe(true)
  })
})

// ── BRN-2.2: one area at a time, the report, and a stopped run resumed ─────────

const RE_AREA_1 = 'Reverse engineer the catalogue, step by step with me.'
const RE_AREA_2 = 'Reverse engineer the cart and checkout, step by step with me.'
const RE_NEXT = 'continue with the checkout'
const RE_RESUME = 'continue reverse engineering'
const WRITING_CHECKOUT = "Writing the checkout's documents…"

/** The two areas the test runs, as the scripted model splits the shop: the catalogue, then the cart and the checkout. */
const AREAS: Array<{ area: ReProject['areas'][number]; features: Feature[]; covered: string[] }> = [
  { area: SHOP.areas[0]!, features: SHOP.features.filter((f) => f.paths.every((x) => x.startsWith('src/catalog/'))), covered: [] },
  {
    area: SHOP.areas[1]!,
    features: [
      { title: 'Cart', name: 'cart', paths: ['src/checkout/cart.ts'], requirements: [RULES.tenOfOne], files: ['src/checkout/cart.ts'] },
      { title: 'Checkout', name: 'checkout', paths: ['src/checkout/checkout.ts'], requirements: [RULES.signedIn], files: ['src/checkout/checkout.ts'], folders: ['src/checkout'] },
    ],
    covered: ['Catalogue'],
  },
]

interface AreaRun extends Run {
  /** The area the run is on (0: the catalogue, 1: the cart and checkout). */
  at: 0 | 1
  /** What "continue reverse engineering" does next: the first run's report, or the second run's resume. */
  next: 'report' | 'resume'
  /** The report's Markdown, once proposed. */
  report?: string
}

const areaScope = (at: 0 | 1, confirmed: boolean) => {
  const { area, covered } = AREAS[at]!
  const later = SHOP.areas.filter((a) => a !== area && !covered.includes(a.name))
  return { areas: [area], covered, leftOut: [...later.map((a) => ({ ...a, later: true })), ...SHOP.leftOut], budgetUsd: 2, confirmed }
}
const areaTree = (at: 0 | 1, done: string[] = []) =>
  AREAS[at]!.features.map((f) => ({
    name: f.title,
    ...(f.parent ? { parent: AREAS[at]!.features.find((g) => g.name === f.parent)!.title } : {}),
    paths: f.paths,
    ...(done.includes(f.title) ? { step: 'done', featureDocument: f.name, designDocument: `${f.name}-design` } : { step: 'feature_document' }),
  }))

/** The covered folders `get_code_coverage`'s text lists (`- \`src/catalog\`: 2 of 2`), by the area they belong to. */
function coveredAreas(coverage: string): string[] {
  const full = [...coverage.matchAll(/- `([^`]+)`: (\d+) of (\d+)/g)].filter((m) => Number(m[3]) > 0 && m[2] === m[3]).map((m) => m[1]!)
  return SHOP.areas.filter((a) => a.paths.every((x) => full.includes(x))).map((a) => a.name)
}

function areaScopeText(at: 0 | 1, coverage: string): string {
  const scope = areaScope(at, false)
  const covered = coveredAreas(coverage)
  return [
    `I read the code of ${SHOP.repository} and its code coverage.`,
    '',
    '### Areas',
    '',
    ...scope.areas.map((a) => `- **${a.name}**: ${a.paths.map((x) => `\`${x}\``).join(', ')} (${a.files} files)`),
    '',
    '### Already covered',
    '',
    ...(covered.length > 0 ? covered.map((c) => `- **${c}**: every file of its folder is linked from a design document of an earlier run.`) : ['Nothing yet: no document links the code.']),
    '',
    '### Left out',
    '',
    ...scope.leftOut.map((a) => `- ${a.name}: ${a.paths.map((x) => `\`${x}\``).join(', ')}${'later' in a ? ', left for a later run' : ''}`),
    '',
    '### Estimated cost',
    '',
    'About 2 USD (an estimate, from the file counts).',
    '',
    '```mermaid',
    'flowchart LR',
    ...scope.areas.map((a, i) => `  a${i}["${a.name} (${a.files} files)"]`),
    '  subgraph out [Left out]',
    ...scope.leftOut.map((a, i) => `    o${i}["${a.name}"]`),
    '  end',
    '```',
  ].join('\n')
}

/** The report note from `get_code_coverage`'s text: its counts and the folders it names as not covered, as given. */
function reportOf(at: 0 | 1, coverage: string): { title: string; markdown: string } {
  const { area, features } = AREAS[at]!
  const scope = areaScope(at, true)
  const counts = coverage.split('\n').filter((l) => /^- .+: \d+ of \d+ files? covered/.test(l) || l.startsWith('In all:') || l.startsWith('The Code coverage page'))
  const uncovered = [...(/Not covered: (.+)\.$/m.exec(coverage)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1]!)
  const markdown = [
    '## Documents',
    '',
    ...features.flatMap((f) => [`- ${f.title}`, `- ${f.title} design`]),
    '',
    '## Conflicts and questions',
    '',
    'None.',
    '',
    '## Coverage',
    '',
    ...counts,
    '',
    '## Not covered',
    '',
    ...uncovered.map((u) => `- \`${u}\``),
    ...scope.leftOut.filter((a) => 'later' in a).map((a) => `- ${a.name} (${a.paths.map((x) => `\`${x}\``).join(', ')}), left for a later run`),
  ].join('\n')
  return { title: `Reverse engineering report ${new Date().toISOString().slice(0, 10)}, ${area.name}`, markdown }
}

/** The scripted model of the area-by-area runs (one project): each answer of the skill at version 4, in steps. */
function areaResponder(runs: Map<string, AreaRun>) {
  return (body: any) => {
    const all = JSON.stringify(body?.messages ?? [])
    const run = [...runs.values()].find((r) => all.includes(`(key ${r.key},`))
    if (!run) return undefined
    const said = lastUserText(body)
    const step = stepOf(body)
    const t = (name: string) => toolOf(body, name)
    const call = (name: string, args: Record<string, unknown>) => ({ name: t(name)!, arguments: args })
    const { key, at } = run
    const state = (s: Record<string, unknown>) => call('set_workflow_state', { project: key, workflow: 'reverse_engineering', state: s })
    const record = () => {
      const names = new Map<string, string>()
      for (const m of sinceUser(body)) for (const c of Array.isArray(m?.tool_calls) ? m.tool_calls : []) names.set(String(c?.id), String(c?.function?.name ?? c?.name ?? ''))
      for (const m of sinceUser(body)) {
        if (m?.role !== 'tool' || run.seen.has(String(m.tool_call_id))) continue
        run.seen.add(String(m.tool_call_id))
        ;(run.results[(names.get(String(m.tool_call_id)) ?? 'tool').replace(/^.*__/, '')] ??= []).push(textOf(m))
      }
    }
    const last = (tool: string) => run.results[tool]?.at(-1) ?? ''
    const proposalsOf = (features: Feature[]) =>
      features.flatMap((f) => [
        call('propose_document', { type: 'feature', title: f.title, name: f.name, ...(f.parent ? { parent: f.parent } : {}), markdown: featureMarkdown(f), evidence: evidenceOf(f), summary: `The ${f.title} feature, from the code` }),
        call('propose_document', { type: 'system_design', title: `${f.title} design`, name: `${f.name}-design`, scope: 'module', markdown: designMarkdown(f), summary: `How ${f.title} is built, linked to its code` }),
      ])
    const confirmed = { mode: 'cooperative', scope: areaScope(at, true), features: areaTree(at), featureTreeConfirmed: true }

    // a new run on an area: the saved run and the index, then the coverage, then the scope card
    if (said.includes(RE_AREA_1) || said.includes(RE_AREA_2)) {
      if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' }), call('get_code_index_status', { project: key })] }
      if (step === 1) {
        record()
        return { toolCalls: [state({ step: 'mode', mode: 'cooperative' }), call('get_code_coverage', { project: key })] }
      }
      record()
      return { content: areaScopeText(at, last('get_code_coverage')), toolCalls: [state({ step: 'scope', mode: 'cooperative', scope: areaScope(at, false) }), call('ask_questions', { questions: [{ question: 'Is this the scope to analyse?', options: ['Yes, go on', 'Change it'], recommended: 0, other: true }] })] }
    }
    if (said.includes('Is this the scope to analyse?')) {
      const text = ['The features, as a tree:', '', ...AREAS[at]!.features.map((f) => `${f.parent ? '  ' : ''}- **${f.title}**: ${f.paths.map((x) => `\`${x}\``).join(', ')}`)].join('\n')
      return { content: text, toolCalls: [state({ step: 'feature_tree', mode: 'cooperative', scope: areaScope(at, true), features: areaTree(at), featureTreeConfirmed: false }), call('ask_questions', { questions: [{ question: 'Is this the feature tree to write?', options: ['Yes, write the documents', 'Change it'], recommended: 0, other: true }] })] }
    }
    // the writes: the first run all of its features (and the steering documents); the second its first feature
    if (said.includes('Is this the feature tree to write?')) {
      const steering = at === 0 ? ['product', 'tech', 'structure'] : []
      const plan = [
        () => ({ toolCalls: [state({ step: 'steering', ...confirmed })] }),
        ...(at === 0 ? [() => ({ toolCalls: [call('suggest_spec_change', { document: run.steering.product, kind: 'replace', quote: { exact: GUIDANCE.product }, text: SHOP.steering.product, note: 'From the code: what the product does.' })] })] : []),
        () => ({ toolCalls: [state({ ...confirmed, step: 'features', ...(at === 0 ? { steering } : {}) }), ...writingRules((skill) => call('read_skill', { project: key, skill }))] }),
        () => ({ toolCalls: proposalsOf(at === 0 ? AREAS[0]!.features : [AREAS[1]!.features[0]!]) }),
        () => {
          record()
          return at === 0
            ? { toolCalls: [state({ ...confirmed, step: 'report', steering: ['product'], features: areaTree(0, AREAS[0]!.features.map((f) => f.title)) })] }
            : { toolCalls: [state({ ...confirmed, step: 'features', features: areaTree(1, ['Cart']) })] }
        },
        () => ({
          content:
            at === 0
              ? 'Every feature is written. Press Create on the proposals, parents first, accept the sections of the design documents, and say "continue reverse engineering" for the run\'s report.'
              : `One feature is left, Checkout. Press Create on these, and say "${RE_NEXT}".`,
        }),
      ]
      return plan[Math.min(step, plan.length - 1)]!()
    }
    // the second run's next feature: saved as done, then the person stops the answer
    if (said.includes(RE_NEXT)) {
      if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' }), ...writingRules((skill) => call('read_skill', { project: key, skill }))] }
      if (step === 1) return { toolCalls: proposalsOf([AREAS[1]!.features[1]!]) }
      if (step === 2) return { toolCalls: [state({ ...confirmed, step: 'features', features: areaTree(1, ['Cart', 'Checkout']) })] }
      return { content: WRITING_CHECKOUT, delayMs: 240_000 }
    }
    if (said.includes(RE_RESUME)) {
      // the first run's report: the coverage of the code links written, as a note
      if (run.next === 'report') {
        const done = { ...confirmed, steering: ['product'], features: areaTree(0, AREAS[0]!.features.map((f) => f.title)) }
        if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' })] }
        if (step === 1) {
          record()
          return { toolCalls: [call('get_code_coverage', { project: key })] }
        }
        if (step === 2) {
          record()
          const report = reportOf(0, last('get_code_coverage'))
          run.report = report.markdown
          return { toolCalls: [call('propose_document', { type: 'note', title: report.title, markdown: report.markdown, summary: 'What this run of Reverse engineering wrote, and what it did not cover' })] }
        }
        if (step === 3) {
          record()
          return { toolCalls: [state({ ...done, step: 'done', report: reportOf(0, '').title })] }
        }
        return { content: `I proposed the run's report: press Create on it to add it to the project's knowledge. ${/^- .+ files? covered.*$/m.exec(run.report ?? '')?.[0] ?? ''} The run is done.` }
      }
      // a new chat on the stopped run: the documents the stopped answer proposed are missing, so they are proposed again
      if (step === 0) return { toolCalls: [call('get_workflow_state', { project: key, workflow: 'reverse_engineering' }), ...writingRules((skill) => call('read_skill', { project: key, skill }))] }
      if (step === 1) {
        record()
        const again = [...(/Features to propose again \(their documents are missing\): (.+)\.$/m.exec(last('get_workflow_state'))?.[1] ?? '').matchAll(/"([^"]+)"/g)].map((m) => m[1]!)
        const features = AREAS[1]!.features.filter((f) => again.includes(f.title))
        return features.length > 0 ? { toolCalls: proposalsOf(features) } : { content: 'Nothing to propose again.' }
      }
      if (step === 2) {
        record()
        return { toolCalls: [state({ ...confirmed, step: 'report', features: areaTree(1, ['Cart', 'Checkout']) })] }
      }
      return { content: 'I proposed the checkout\'s documents again (the answer that proposed them was stopped). Press Create on them, accept the design\'s sections, and say "continue reverse engineering" for the report.' }
    }
    return undefined
  }
}

test.describe('BRN-2.2: Reverse engineering one area at a time, with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('the first run takes the catalogue and its report names the other areas as not covered, with the Code coverage panel\'s numbers; a second run shows the catalogue covered; stopped in its features, "continue reverse engineering" in a new chat resumes at the next unfinished feature', async ({ browser, specsTeam, scriptedModel, fakeGithub, consoleGuard }) => {
    test.setTimeout(1_500_000)
    const runs = new Map<string, AreaRun>()
    const model = await scriptedModel(areaResponder(runs), { reply: 'ok' })
    const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
    allowNetworkChanges(team, consoleGuard)
    await shareConnection(team, model)
    const ana = team.people[ANA]!.page
    const built = await buildSkillProject(team, SHOP.folder, { editor: ANA, fakeGithub })
    const run: AreaRun = { ...newRun(SHOP, built), at: 0, next: 'report' }
    runs.set(run.key, run)
    await ana.goto(askPage(team, run.key))
    await ask(ana, WARM_UP)
    await answered(ana)
    await untilIndexed(team, built.projectId)

    // the first run, on the catalogue: nothing covered yet; the two other areas left for a later run
    await ask(ana, RE_AREA_1, { skill: true })
    await answered(ana)
    expect(run.results.get_code_coverage!.at(-1)).toContain(': 0 of 11 files covered (0%) by 0 documents.')
    await expect(answer(ana).getByRole('heading', { name: 'Already covered' })).toBeVisible()
    await expect(answer(ana)).toContainText('Nothing yet: no document links the code.')
    await expect(answer(ana)).toContainText('Cart and checkout: src/checkout, left for a later run')
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'scope', scope: { areas: [{ name: 'Catalogue' }], leftOut: [{ name: 'Cart and checkout', later: true }, { name: 'Accounts', later: true }, { name: 'Sample data' }, { name: 'Package and README' }] } })
    await chooseAndWait(ana, 'a')
    await chooseAndWait(ana, 'a')
    await expect(answer(ana)).toContainText('say "continue reverse engineering" for the run\'s report')
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'report' })
    await createAll(ana, 4)
    await acceptAll(team, ANA, [...(await designDocs(team, built.projectId)).values()])
    await expectDesignLinks(team, built.projectId, { 'catalogue-design': ['src/catalog/products.ts: ok', 'src/catalog: ok'], 'product-search-design': ['src/catalog/search.ts: ok'] })

    // "continue reverse engineering": the report, from the coverage of the links written
    await ask(ana, RE_RESUME)
    await answered(ana)
    expect(run.results.get_workflow_state!.at(-1)).toContain('feature document "catalogue" (created), design document "catalogue-design" (created)')
    const coverage = run.results.get_code_coverage!.at(-1)!
    expect(coverage).toContain(': 2 of 11 files covered (18%) by 2 documents.')
    expect(coverage).toContain('Not covered: `scripts`, `src/accounts`, `src/checkout`.')
    // the page's address ends the counts, so the report gives it as the tool did
    const page = /^The Code coverage page \(on the project's Design page\): (\S+)$/m.exec(coverage)?.[1]
    expect(page, 'the coverage page address').toMatch(new RegExp(`/o/${team.orgSlug}/specs/${run.key}/design\\?view=text$`))
    const report = run.report!
    expect(report).toContain(page!)
    for (const named of ['`src/checkout`', '`src/accounts`', 'Cart and checkout (`src/checkout`), left for a later run', 'Accounts (`src/accounts`), left for a later run']) expect(report).toContain(named)
    const title = reportOf(0, '').title
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'done', report: title })
    await createAll(ana, 1)
    const [notes] = await systemSql<{ name: string }>([`select name from knowledge_files where project_id = ${literal(built.projectId)} and kind = 'note' and status <> 'deleted'`])
    // the fixture's own note, and the report
    expect(notes!.map((n) => n.name).sort()).toEqual(['Old checkout spec', title])
    // the Code coverage panel shows the report's numbers
    const [, covered, files, documents] = /: (\d+) of (\d+) files covered \(\d+%\) by (\d+) documents\./.exec(report)!
    // the report's address opens the Design page with the panel
    const { pathname, search } = new URL(page!)
    await ana.goto(`${pathname}${search}`)
    const panel = ana.locator('[data-code-coverage] [data-coverage-repo$="/shop-demo"]')
    await expect(panel.locator('[data-coverage-summary]')).toHaveAttribute('data-coverage-summary', `${covered}/${files}/${documents}`, { timeout: 60_000 })
    await expect(panel.locator('[data-coverage-uncovered]')).toHaveAttribute('data-coverage-uncovered', 'scripts src/accounts src/checkout')

    // the second run, in a new chat, on the cart and checkout: the catalogue is covered, nothing is proposed for it
    run.at = 1
    run.next = 'resume'
    await ana.goto(askPage(team, run.key))
    await chat(ana).locator('[data-chat-new]').click()
    await ask(ana, RE_AREA_2, { skill: true })
    await answered(ana)
    expect(run.results.get_workflow_state!.at(-1)).toContain(`Report: ${JSON.stringify(title)} (created as a knowledge note).`)
    expect(run.results.get_code_coverage!.at(-1)).toMatch(/- `src\/catalog`: 2 of 2/)
    await expect(answer(ana)).toContainText('Catalogue: every file of its folder is linked from a design document of an earlier run.')
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'scope', scope: { areas: [{ name: 'Cart and checkout' }], covered: ['Catalogue'], leftOut: [{ name: 'Accounts', later: true }, { name: 'Sample data' }, { name: 'Package and README' }] } })
    await chooseAndWait(ana, 'a')
    await chooseAndWait(ana, 'a')
    const proposed = answer(ana).locator('[data-proposal-kind="document"]')
    await expect(proposed).toHaveCount(2)
    // in the order in which they were checked: the design has no evidence to compare, so it may come first
    await expect(proposed.filter({ hasText: 'New feature document: Cart' })).toHaveCount(1)
    await expect(proposed.filter({ hasText: 'New system design document: Cart design' })).toHaveCount(1)
    await createAll(ana, 2)

    // the next feature, stopped by the person while it is written: what was proposed stays with the answer, its step stays saved
    await ask(ana, RE_NEXT)
    await expect(answer(ana)).toContainText(WRITING_CHECKOUT, { timeout: 120_000 })
    await expect.poll(async () => (await savedRun(built.projectId))?.features?.map((f: { name: string; step: string }) => `${f.name}:${f.step}`), { timeout: 60_000 }).toEqual(['Cart:done', 'Checkout:done'])
    await chat(ana).locator('[data-chat-cancel]').click()
    await expect(answer(ana)).toHaveAttribute('data-answer-status', 'canceled', { timeout: 60_000 })
    const stopped = answer(ana).locator('[data-proposal-kind="document"]')
    await expect(stopped).toHaveCount(2)
    await expect(stopped.locator('[data-proposal-apply]')).toHaveCount(2)
    await expect(stopped.locator('[data-proposal-applied]')).toHaveCount(0)

    // a new chat, nobody created them: "continue reverse engineering" resumes at the checkout, proposing its documents again, and not the cart's
    await chat(ana).locator('[data-chat-new]').click()
    await ask(ana, RE_RESUME)
    await answered(ana)
    const resumedAt = run.results.get_workflow_state!.at(-1)!
    expect(resumedAt).toContain('feature document "cart" (created), design document "cart-design" (created)')
    expect(resumedAt).toContain('Features to propose again (their documents are missing): "Checkout".')
    const again = answer(ana).locator('[data-proposal-kind="document"]')
    await expect(again).toHaveCount(2)
    // the two are proposed by one step, so either can be shown first
    await expect(again.filter({ hasText: 'Checkout design' })).toHaveCount(1)
    await expect(again.filter({ hasText: 'Checkout' })).toHaveCount(2)
    expect(await savedRun(built.projectId)).toMatchObject({ step: 'report', scope: { covered: ['Catalogue'] } })
    await expectNoSeriousViolations(ana, { include: '[data-agent-chat]' })
  })
})
