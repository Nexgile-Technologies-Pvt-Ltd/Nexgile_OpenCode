/**
 * CAG-2's scripted engine run: the `nexgile-work-item` skill, served by the organisation's Skills Library, taken
 * through on the desktop app's engine (the real runner in `platform` mode, RUN-01's fake platform) in a checkout of
 * `infra/dev/fixtures/specs-demo` (OPS-01's fake GitHub, `acme-dev/specs-demo`), with the fake Specs MCP server
 * (`src/__tests__/helpers/fake-specs-mcp.ts`) connected as an MCP source.
 *
 * The model is scripted: it does what the skill says, in the skill's order, and only once it has read SKILL.md. So
 * this checks what the skill depends on, not what a model makes of it (CAG-2's recorded run with a real agent does
 * that): the skill reaches the prompt as a library skill with its description and location, reading that location
 * gives SKILL.md's text, the Specs tools the skill names are offered under those names with the arguments it gives
 * (checked by the real input schemas; loaded with `tool_search` first once they are deferred, as MCP-09's Load tools
 * when needed, auto, defers Specs' 58 tools past a tenth of the context window), the state files of
 * `.nexgile/work/<KEY>/` are committed and pushed from the runner, `gh` opens the pull request, and
 * `link_pull_request` takes its address. A claim on an item someone else holds
 * reaches the model as `assigned_to_other: …`, the code the skill's error table keys on, and nothing changes.
 *
 * CAG-3: before the spec documents, the skill looks for the team's Agent operating guide (`search_knowledge` with
 * `"Agent operating guide"` and the project's key; the project's note before the organisation's) and reads it whole;
 * the plan quotes its rules under **Team rules** and the run follows them (here: a commit message rule). Without a
 * guide, the plan says the skill's defaults apply.
 *
 * platform-api links github.com pull request addresses only (`parsePullRequestUrl`), and the fake GitHub's are its own
 * host: so the model first links the address `gh` printed and gets `invalid_input`, as the skill's step 8 says a
 * non-GitHub address does, then links the github.com address of the same pull request, which `gh` prints on GitHub.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { allMessagesText, lastUserText, messageText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeToolCall, type FakeTurn } from '../../electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub, type FakeGitHub } from '../../../infra/dev/fake-github/server.ts'
import { bareRepoPath } from '../../../infra/dev/fake-github/repos.ts'
import { WORK_ITEM_SKILL_NAME, WORK_ITEM_STATE_FILES, workItemSkillDescription, workItemSkillFiles } from '../../../packages/spec-model/src/skills/coding-agent/work-item-skill.ts'
import { connectRpc, type RpcConn } from '../src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from '../src/__tests__/helpers/fake-platform.ts'
import { FAKE_SPECS_CALLER, FAKE_SPECS_PROJECT, startFakeSpecsMcp, type FakeKnowledgeFile, type FakeSpecsMcp } from '../src/__tests__/helpers/fake-specs-mcp.ts'
import { canDropRoot, giveToChild, isRoot, unprivilegedBun } from '../src/__tests__/helpers/run-as.ts'
import { devEndpointEnv, runnerDirs, runnerEvents, spawnRunner, type RunnerProcess } from '../src/__tests__/helpers/runner-process.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'

const REPO = 'acme-dev/specs-demo'
const KEY = 'SPD-1'
const BRANCH = 'spd-1-add-items'
const FAKE_MODEL = 'fake-model'
const FIXTURE = resolve(import.meta.dir, '../../../infra/dev/fixtures/specs-demo')
const REQUIREMENTS_ID = '7f1c2e64-3b8a-4d0e-9a51-6c2d8e4f1a01'
const DESIGN_ID = '7f1c2e64-3b8a-4d0e-9a51-6c2d8e4f1a02'
const GUIDE_NOTE = 'Agent operating guide'
/** CAG-3: the rule of the project's guide the run follows, which the skill's defaults do not have. */
const COMMIT_RULE = 'Commit messages end with `[agent]`.'
const PROJECT_GUIDE: FakeKnowledgeFile = {
  id: '7f1c2e64-3b8a-4d0e-9a51-6c2d8e4f1b01',
  name: GUIDE_NOTE,
  projectId: FAKE_SPECS_PROJECT.id,
  markdown: `# ${GUIDE_NOTE}\n\nThe rules coding agents follow in this project, from the team's answers.\n\n## Branches and commits\n\n- Branch from \`main\`, named after the work item's key and title.\n- ${COMMIT_RULE}\n\n## Tests and checks\n\n- A test for each acceptance criterion.\n\n## Review\n\nNothing agreed yet.\n\n## Release\n\n- Agents never release.\n\n## Credentials and test accounts\n\nNothing agreed yet.\n\n## Always and never\n\nNothing agreed yet.\n\n## Who to ask\n\nNothing agreed yet.\n\n## Not decided yet\n\nNothing yet.\n`,
}
/** The organisation's guide: the project's own comes first. */
const ORG_GUIDE: FakeKnowledgeFile = { id: '7f1c2e64-3b8a-4d0e-9a51-6c2d8e4f1b02', name: GUIDE_NOTE, projectId: null, markdown: `# ${GUIDE_NOTE}\n\n## Branches and commits\n\n- Commit messages end with \`[org]\`.\n` }
/** Another note that mentions the guide: found by the search, not taken for it. */
const OTHER_NOTE: FakeKnowledgeFile = { id: '7f1c2e64-3b8a-4d0e-9a51-6c2d8e4f1b03', name: 'Onboarding.md', projectId: FAKE_SPECS_PROJECT.id, markdown: '# Onboarding\n\nRead the Agent operating guide before your first item.\n' }

function tool(command: string, args: string[]): boolean {
  return spawnSync(command, args, { encoding: 'utf8' }).status === 0
}
const skipReason = !(!isRoot() || canDropRoot()) ? 'root cannot drop to uid 65534 here (no setpriv)'
  : process.platform !== 'linux' ? 'Linux only (the runner image)'
  : !tool('gh', ['--version']) ? 'gh is not installed'
  : !tool('openssl', ['version']) ? 'openssl is not installed, so the fake GitHub has no HTTPS listener for gh'
  : null
if (skipReason) console.log(`work-item-skill.integration.test: skipped, ${skipReason}`)

// ---- The scripted model --------------------------------------------------------------------------------------------

type Msg = { role?: string; content?: unknown; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string }

/** The messages of the current turn: those after the last user message. */
function turnMessages(body: any): Msg[] {
  const messages: Msg[] = Array.isArray(body?.messages) ? body.messages : []
  const lastUser = messages.map(m => m.role).lastIndexOf('user')
  return messages.slice(lastUser + 1)
}

/** The tool calls the model made in this turn, each with its result's text, in order. */
function turnCalls(body: any): Array<{ name: string; args: any; result: string }> {
  const msgs = turnMessages(body)
  const results = new Map(msgs.filter(m => m.role === 'tool').map(m => [m.tool_call_id, messageText(m)]))
  return msgs.flatMap(m => (m.tool_calls ?? []).map(c => ({ name: c.function.name, args: JSON.parse(c.function.arguments || '{}'), result: results.get(c.id) ?? '' })))
}

/** What the model searches for to load a deferred Specs tool (MCP-09): its name's words. */
const searchFor = (name: string) => name.replaceAll('_', ' ')

/** The engine's answer to a source's first tool call before its guide was read (the guide's path). */
const GUIDE_FIRST = /You must read the source guide before using this tool\. Read (\S+) first/

/** The location of the work item skill in `<available_skills>`, which the engine sends with the messages. */
function skillLocation(body: any): string | null {
  return new RegExp(`<name>${WORK_ITEM_SKILL_NAME}</name>[\\s\\S]*?<location>([^<]+)</location>`).exec(allMessagesText(body))?.[1] ?? null
}

/** The rules of the guide's sections as plan.md quotes them (`> <rule> (<section>)`), or the skill's default line. */
function teamRules(guide: string | null): string {
  if (guide === null) return 'The project has no Agent operating guide: this skill\'s defaults apply.'
  const rules: string[] = []
  let section = ''
  for (const line of guide.split('\n')) {
    if (line.startsWith('## ')) section = line.slice(3).trim()
    else if (line.startsWith('- ') && section) rules.push(`> ${line.slice(2).trim()} (${section})`)
  }
  return rules.join('\n')
}

/** The state files and a first change, committed and pushed, and the pull request, as SKILL.md's steps 4 to 8 say. */
function buildCommand(item: { key: string; title: string; version: number }, guide: string | null): string {
  const dir = `.nexgile/work/${item.key}`
  const file = (path: string, text: string) => `cat > ${path} <<'NEXGILE_EOF'\n${text}\nNEXGILE_EOF`
  return [
    `printf 'PWD:%s\\n' "$PWD"`,
    `git checkout -q -b ${BRANCH} origin/main`,
    `mkdir -p ${dir}`,
    file(`${dir}/plan.md`, `# ${item.key}: ${item.title}\n\nRead at version ${item.version}.\n\n## Team rules\n\n${teamRules(guide)}\n\n## Approach\n\nAdd addTodo to src/todo.ts (Requirement 1).\n\n## Files\n\n- src/todo.ts\n\n## Risks\n\n- None found.`),
    file(`${dir}/checklist.md`, `# ${item.key} checklist\n\n- [x] 1. WHEN a person adds an item with a non-empty title THEN the library SHALL store it as not done with the next free id.\n- [x] 2. IF the title is empty or blank THEN the library SHALL refuse the item.`),
    file(`${dir}/context.md`, `# ${item.key} context\n\n- requirements revision 1, no open comments.\n- Default branch: main.`),
    file(`${dir}/review-log.md`, `# ${item.key} review log\n\n## Round 1\n\n- No findings.`),
    file('src/add.ts', `import type { Todo } from './todo'\n\nexport function addTodo(list: Todo[], title: string): Todo {\n  if (!title.trim()) throw new Error('A to-do needs a title.')\n  const todo = { id: list.reduce((max, t) => Math.max(max, t.id), 0) + 1, title, done: false }\n  list.push(todo)\n  return todo\n}`),
    `git add -A`,
    // the guide's commit rule, when it has one, over the skill's default
    `git commit -q -m '${item.key}: ${item.title}${guide?.includes(COMMIT_RULE) ? ' [agent]' : ''}'; printf 'COMMIT:%s\\n' "$?"`,
    `git push -q -u origin ${BRANCH} 2>&1; printf 'PUSH:%s\\n' "$?"`,
    `out=$(gh pr create --head ${BRANCH} --base main --title '${item.key}: ${item.title}' --body 'Work item ${item.key}. Plan and review log in ${dir}/.' 2>&1); printf 'PR:%s\\n' "$?"`,
    `printf 'PR_URL:%s\\n' "$(printf '%s\\n' "$out" | grep -Eo 'https?://[^ ]+/pull/[0-9]+' | tail -1)"`,
  ].join('\n')
}

/**
 * "Work on SPD-1": read SKILL.md from its location, then get_work_item, the team's Agent operating guide (searched by
 * its name, the project's before the organisation's, read on while `next` is set), the requirements and their comments, claim
 * with expectedVersion, build and open the pull request, link it and set In review. "Claim SPD-1" stops after the
 * claim, to see a refusal. Each answer looks at what this turn did so far and makes the next call, as a model following
 * the skill would; the engine's "read the source guide first" is followed (read it, call again). A step whose input
 * is missing ends the turn saying what is.
 */
function scripted(slugOf: () => string) {
  return (body: any): FakeTurn | undefined => {
    if (!Array.isArray(body?.tools) || body.tools.length === 0) return undefined
    const asked = lastUserText(body)
    const full = asked.includes(`Work on ${KEY}`)
    if (!full && !asked.includes(`Claim ${KEY}`)) return undefined
    const specs = (name: string) => offeredToolName(body, new RegExp(`${slugOf()}.*__${name}$`))
    const read = offeredToolName(body, /^read$/i) ?? 'read'
    const calls = turnCalls(body)
    /** The queries of the `tool_search` calls of the model's last step. */
    const searchedLastStep = (): string[] => {
      const messages: any[] = Array.isArray(body?.messages) ? body.messages : []
      const last = [...messages].reverse().find(m => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0)
      return (last?.tool_calls ?? []).filter((c: any) => c?.function?.name === 'tool_search').map((c: any) => String(JSON.parse(c.function.arguments || '{}').query ?? ''))
    }
    const say = (content: string): FakeTurn => ({ content })
    const call = (name: string, args: Record<string, unknown>): FakeToolCall | FakeTurn => {
      const offered = specs(name)
      if (offered) return { name: offered, arguments: args }
      // MCP-09's Load tools when needed: once the Specs tools' definitions pass a tenth of the context window (auto),
      // they are deferred, so the model loads the one it needs with `tool_search` first, as its description says, then
      // calls it; a tool still not offered after its search is missing
      if (offeredToolName(body, /^tool_search$/) && !searchedLastStep().includes(searchFor(name))) {
        return { name: 'tool_search', arguments: { _displayName: 'Find Specs tool', _intent: `Load the Specs tool ${name}.`, query: searchFor(name), limit: 5 } }
      }
      return say(`NO TOOL ${name}`)
    }
    const next = (...made: Array<FakeToolCall | FakeTurn>): FakeTurn => {
      const missing = made.find((m): m is FakeTurn => !('name' in m))
      return missing ?? { toolCalls: made as FakeToolCall[] }
    }
    /** The answered calls of a Specs tool, without those the engine sent back to read the guide. */
    const answered = (name: string) => calls.filter(c => c.name === specs(name) && !GUIDE_FIRST.test(c.result))

    const location = skillLocation(body)
    if (!location) return say('NO SKILL: not in the skill list')
    const skill = calls.find(c => c.name === read && c.args.path === location)
    if (!skill) return next({ name: read, arguments: { path: location } })
    if (!skill.result.includes('## 1. Read the item') || !skill.result.includes('## 9. Set In review')) return say(`SKILL NOT READ: ${skill.result.slice(0, 300)}`)
    // CAG-3: the guide is read because the skill says so
    const readsGuide = skill.result.includes(`call \`search_knowledge\` with the query \`"${GUIDE_NOTE}"\``)

    // The engine asks for the source's guide before its first tool: read it (once), then the calls are made again
    const guide = calls.map(c => GUIDE_FIRST.exec(c.result)?.[1]).find(Boolean)
    if (guide) {
      const guideRead = calls.find(c => c.name === read && c.args.path === guide)
      if (!guideRead) return next({ name: read, arguments: { path: guide } })
      if (GUIDE_FIRST.test(calls.at(-1)!.result) && calls.indexOf(guideRead) < calls.length - 1) return say(`GUIDE READ, STILL REFUSED: ${guideRead.result.slice(0, 300)}`)
    }

    const got = answered('get_work_item').at(-1)
    if (!got) return next(call('get_work_item', { item: KEY }))
    let item: { key: string; title: string; version: number; spec: { documents: Array<{ id: string; kind: string }> } }
    try {
      item = JSON.parse(got.result)
    } catch {
      return say(`NO ITEM: ${got.result}`)
    }
    // CAG-3: the team's Agent operating guide first, by its name; the project's before the organisation's
    let guideText: string | null = null
    if (readsGuide) {
      const searched = answered('search_knowledge')
      if (searched.length === 0) return next(call('search_knowledge', { project: item.key.split('-')[0]!, query: `"${GUIDE_NOTE}"` }))
      let hits: Array<{ fileId: string; name: string; projectId: string | null }>
      try {
        hits = JSON.parse(searched[0]!.result).hits
      } catch {
        return say(`NO SEARCH: ${searched[0]!.result}`)
      }
      const guides = hits.filter(h => h.name === GUIDE_NOTE || h.name === `${GUIDE_NOTE}.md`)
      const guide = guides.find(h => h.projectId !== null) ?? guides[0]
      if (guide) {
        const pages = answered('read_knowledge_file').map(r => JSON.parse(r.result) as { text: string; next: string | null })
        if (pages.length === 0) return next(call('read_knowledge_file', { fileId: guide.fileId }))
        if (pages.at(-1)!.next) return next(call('read_knowledge_file', { fileId: guide.fileId, cursor: pages.at(-1)!.next }))
        guideText = pages.map(p => p.text).join('')
      }
    }
    const requirements = item.spec.documents.find(d => d.kind === 'requirements')!
    if (!answered('read_spec_document').length || !answered('list_document_comments').length) {
      return next(call('read_spec_document', { document: requirements.id }), call('list_document_comments', { document: requirements.id }))
    }
    const statuses = answered('update_work_item_status')
    if (statuses.length === 0) return next(call('update_work_item_status', { item: KEY, status: 'in_progress', expectedVersion: item.version, requestId: 'spd-1-claim' }))
    const refused = /^([a-z_]+): /.exec(statuses[0]!.result)?.[1]
    if (refused) return say(`STOPPED ${refused}: ${statuses[0]!.result}`)
    if (!full) return say(`CLAIMED ${KEY} ${guideText === null ? 'without a guide' : 'with the guide'}`)

    const bash = offeredToolName(body, /^bash$/i) ?? 'bash'
    const built = calls.find(c => c.name === bash)
    if (!built) return next({ name: bash, arguments: { command: buildCommand(item, guideText) } })
    const url = /^PR_URL:(\S+)$/m.exec(built.result)?.[1]
    if (!url) return say(`NO PULL REQUEST: ${built.result.slice(-500)}`)
    const links = answered('link_pull_request')
    if (links.length === 0) return next(call('link_pull_request', { item: KEY, url, requestId: 'spd-1-link-pr' }))
    const github = `https://github.com/${REPO}/pull/${/\/pull\/(\d+)$/.exec(url)![1]}`
    if (links.length === 1) {
      if (!links[0]!.result.startsWith('invalid_input: ')) return say(`UNEXPECTED LINK ANSWER: ${links[0]!.result}`)
      return next(call('link_pull_request', { item: KEY, url: github, requestId: 'spd-1-link-pr-github' }))
    }
    if (statuses.length === 1) {
      const note = `Pull request ${github}. Checked: both criteria of Requirement 1 in .nexgile/work/${KEY}/checklist.md; one review round, no findings.`
      return next(call('update_work_item_status', { item: KEY, status: 'in_review', note, requestId: 'spd-1-in-review' }))
    }
    return say(`${KEY} is In review: ${github}\n${statuses.at(-1)!.result.slice(0, 200)}`)
  }
}

describe.skipIf(!!skipReason)('the work item skill on the desktop engine against a fake Specs MCP server (CAG-2)', () => {
  let gh: FakeGitHub
  let platform: FakePlatform
  let llm: FakeLlmServer
  let specs: FakeSpecsMcp
  let runner: RunnerProcess
  let wsId: string
  let owner: RpcConn
  let slug = ''
  let projectId = ''
  const dirs = runnerDirs()
  const runnerTmp = join(dirs.root, 'tmp')
  const socket = join(dirs.root, 'git.sock')
  const caFile = join(dirs.root, 'fake-github-ca.pem')
  const checkout = join(dirs.workspace, ...REPO.split('/'))
  const bunDir = dirname(unprivilegedBun())
  // The runner's user (uid 65534 when the tests run as root) cannot open anything under root's home, such as a git
  // wrapper a developer's shell puts first on PATH
  const pathForRunner = (process.env.PATH ?? '').split(delimiter).filter(p => !(isRoot() && (p === homedir() || p.startsWith(`${homedir()}/`)))).join(delimiter)
  const step = storySteps()
  const enc = new TextEncoder()

  const credentialFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cag2-cred-'))
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  /** Sends a message, approves each command and tool the session asks about, and waits for the turn's end. */
  const runTurn = async (sessionId: string, text: string, timeoutMs = 120_000) => {
    const from = owner.events.length
    await owner.invoke('sessions:sendMessage', sessionId, text)
    const answered = new Set<string>()
    const end = performance.now() + timeoutMs
    for (;;) {
      const seen = owner.events.slice(from)
        .filter(e => e.channel === 'session:event')
        .map(e => e.args?.[0] as { type?: string; sessionId?: string; request?: { requestId: string } } | undefined)
        .filter(e => e?.sessionId === sessionId)
      for (const e of seen) {
        if (e?.type === 'permission_request' && e.request && !answered.has(e.request.requestId)) {
          answered.add(e.request.requestId)
          await owner.invoke('sessions:respondToPermission', sessionId, e.request.requestId, true, false)
        }
      }
      if (seen.some(e => e?.type === 'complete')) break
      if (performance.now() > end) throw new Error(`no complete for ${sessionId}: ${seen.map(e => e?.type).join(',')}\n${runner.output().slice(-3000)}`)
      await Bun.sleep(50)
    }
    const { messages = [] } = await owner.invoke<{ messages?: Array<{ role?: string; type?: string; content?: string }> }>('sessions:getMessages', sessionId)
    return messages.filter(m => (m.role ?? m.type) === 'assistant').map(m => String(m.content ?? '')).at(-1) ?? ''
  }

  const newSession = async () =>
    (await owner.invoke<{ id: string }>('sessions:create', wsId, { projectId, permissionMode: 'allow-all', llmConnection: 'fake-llm', enabledSourceSlugs: [slug] })).id

  /** The agent's requests of turns that asked `text`. */
  const requestsOf = (text: string) => llm.requests.filter(r => Array.isArray(r.body?.tools) && r.body.tools.length > 0 && lastUserText(r.body).includes(text))
  const git = (...args: string[]) => spawnSync('git', ['--git-dir', bareRepoPath(gh.gitRoot, REPO), ...args], { encoding: 'utf8' })

  beforeAll(async () => {
    gh = await startFakeGitHub({ port: 0, tlsPort: 0 })
    if (!gh.ghHost || !gh.caFile) throw new Error(`the fake GitHub has no HTTPS listener: ${gh.tlsError}`)
    copyFileSync(gh.caFile, caFile)
    mkdirSync(runnerTmp, { recursive: true })
    specs = await startFakeSpecsMcp({
      key: KEY,
      title: 'Add items',
      brief: `## What to do\n\nAdd items to the to-do list (Requirement 1 of the demo spec).\n\n## Spec\n\ndemo, requirements and design.`,
      acceptance: ['1.1: WHEN a person adds an item with a non-empty title THEN the library SHALL store it as not done with the next free id.', '1.2: IF the title is empty or blank THEN the library SHALL refuse the item with the message "A to-do needs a title."'],
      repository: REPO,
      defaultBranch: 'main',
      spec: {
        slug: 'demo',
        title: 'Demo',
        documents: [
          { id: REQUIREMENTS_ID, kind: 'requirements', revision: 1, markdown: readFileSync(join(FIXTURE, '.nexgile/specs/demo/requirements.md'), 'utf8') },
          { id: DESIGN_ID, kind: 'design', revision: 1, markdown: readFileSync(join(FIXTURE, '.nexgile/specs/demo/design.md'), 'utf8') },
        ],
      },
    })
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: () => {},
      github: { apiUrl: gh.apiUrl, webUrl: gh.webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: dirs.workspace },
    })
    platform.setLibrarySkills(
      [{ name: WORK_ITEM_SKILL_NAME, version: 1, tar: packLibraryBundle(WORK_ITEM_SKILL_NAME, workItemSkillFiles().map(f => ({ path: f.path, bytes: enc.encode(f.text) }))) }],
      { organisation: { name: 'Acme', path: '/o/acme-dev/specs/skills-library' } },
    )
    llm = await startFakeLlmServer({ reply: 'Done.', model: FAKE_MODEL, respond: scripted(() => slug) })
    runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        PATH: `${bunDir}${delimiter}${pathForRunner}`,
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile(),
        GITHUB_API_URL: gh.apiUrl,
        GITHUB_WEB_URL: gh.webUrl,
        NEXGILE_DEV_GH_HOST: gh.ghHost!,
        NEXGILE_DEV_GH_CA_FILE: caFile,
        NEXGILE_GIT_CREDENTIAL_SOCKET: socket,
        NO_PROXY: 'localhost,127.0.0.1,::1',
        no_proxy: 'localhost,127.0.0.1,::1',
        TMPDIR: runnerTmp,
        ...devEndpointEnv(llm.baseUrl),
      },
    })
    await runner.waitReady(60_000)
    wsId = String(runnerEvents(runner.output(), 'runner.engine_workspace').at(-1)?.id)
    owner = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }), { workspaceId: wsId })
    await owner.invoke('window:switchWorkspace', wsId)
  }, 120_000)

  afterAll(async () => {
    await owner?.close().catch(() => {})
    if (runner && runner.proc.exitCode === null) await runner.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    await specs?.close()
    await gh?.stop()
    rmSync(dirs.root, { recursive: true, force: true })
  })

  step('the library skill loads in the workspace; the model, the Specs source and the specs-demo project are set up', async () => {
    const end = performance.now() + 30_000
    let skills: Array<{ slug: string; source: string }> = []
    while (performance.now() < end) {
      skills = await owner.invoke<Array<{ slug: string; source: string }>>('skills:get', wsId)
      if (skills.some(s => s.slug === WORK_ITEM_SKILL_NAME)) break
      await Bun.sleep(100)
    }
    expect(skills.filter(s => s.slug === WORK_ITEM_SKILL_NAME)).toEqual([expect.objectContaining({ slug: WORK_ITEM_SKILL_NAME, source: 'org' })])

    await owner.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await owner.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: 'sk-cag2-fake', baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await owner.invoke('LLM_Connection:setDefault', 'fake-llm')
    slug = (await owner.invoke<{ slug: string }>('sources:create', wsId, { name: 'Nexgile Specs', provider: 'nexgile-specs', type: 'mcp', mcp: { transport: 'http', url: specs.url, authType: 'none' } })).slug
    expect(slug).toBeTruthy()
    const projects = await owner.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    projectId = projects.find(p => p.config.workingDirectory === checkout)!.config.id
    expect(projectId).toBeTruthy()
  }, 60_000)

  step("a claim on an item someone else holds reaches the model as assigned_to_other, and the item does not change", async () => {
    // CAG-3: no guide yet (only a note that mentions one): searched for, not found, nothing read
    specs.setKnowledge([OTHER_NOTE])
    specs.assign({ id: randomUUID(), name: 'Mia Member' })
    const before = { ...specs.item() }
    const answer = await runTurn(await newSession(), `Claim ${KEY} for me`)
    expect(answer).toStartWith('STOPPED assigned_to_other: assigned_to_other: SPD-1 is assigned to Mia Member.')
    expect(specs.calls.map(c => `${c.tool}:${c.result}`)).toEqual(['get_work_item:ok', 'search_knowledge:ok', 'read_spec_document:ok', 'list_document_comments:ok', 'update_work_item_status:assigned_to_other'])
    expect(specs.item()).toMatchObject({ status: before.status, assignee: before.assignee, version: before.version, comments: [] })
    specs.assign(null)
    specs.calls.length = 0
  }, 180_000)

  step('"Work on SPD-1": the skill is read first, then the team\'s guide, then the item is claimed, built, pushed, linked and set In review', async () => {
    // CAG-3: the team wrote its guide; the organisation has one too
    specs.setKnowledge([ORG_GUIDE, OTHER_NOTE, PROJECT_GUIDE])
    const answer = await runTurn(await newSession(), `Work on ${KEY}, please`, 180_000)
    const requests = requestsOf(`Work on ${KEY}`)
    expect(requests.length).toBeGreaterThanOrEqual(8)

    // The skill reached the prompt as a library skill, and reading its location gave SKILL.md
    const prompt = allMessagesText(requests[0]!.body)
    expect(prompt).toContain(`<name>${WORK_ITEM_SKILL_NAME}</name>`)
    expect(prompt).toContain(`<description>${workItemSkillDescription().replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;')}</description>`)
    const location = skillLocation(requests[0]!.body)!
    expect(location).toEndWith(`/${WORK_ITEM_SKILL_NAME}/SKILL.md`)
    const skillMd = workItemSkillFiles().find(f => f.path === 'SKILL.md')!.text
    const firstResults = toolResultTexts(requests[1]!.body).join('\n')
    expect(firstResults).toContain('## 1. Read the item')
    expect(firstResults).toContain(skillMd.split('\n').find(l => l.startsWith('description:'))!.trim())

    // The Specs tools, in the skill's order, each accepted by its real input schema
    expect(specs.calls.map(c => `${c.tool}:${c.result}`)).toEqual([
      'get_work_item:ok', 'search_knowledge:ok', 'read_knowledge_file:ok', 'read_spec_document:ok', 'list_document_comments:ok', 'update_work_item_status:ok',
      'link_pull_request:invalid_input', 'link_pull_request:ok', 'update_work_item_status:ok',
    ])
    // CAG-3: the guide by its name with the project's key; the project's note read, not the organisation's
    expect(specs.calls[1]!.arguments).toEqual({ project: 'SPD', query: `"${GUIDE_NOTE}"` })
    expect(specs.calls[2]!.arguments).toEqual({ fileId: PROJECT_GUIDE.id })
    expect(specs.calls[5]!.arguments).toMatchObject({ status: 'in_progress', expectedVersion: 3, requestId: 'spd-1-claim' })
    const printedUrl = (specs.calls[6]!.arguments as { url: string }).url
    expect(printedUrl).toEndWith(`/${REPO}/pull/1`)
    expect(printedUrl).not.toStartWith('https://github.com/')
    expect(specs.calls[7]!.arguments).toMatchObject({ url: `https://github.com/${REPO}/pull/1`, requestId: 'spd-1-link-pr-github' })
    expect(specs.calls[8]!.arguments).toMatchObject({ status: 'in_review', requestId: 'spd-1-in-review' })

    // The branch on the fake GitHub holds the four state files and the change; the pull request is open and linked
    const built = toolResultTexts(requests.at(-1)!.body).join('\n')
    expect(built).toContain(`PWD:${checkout}`)
    expect(built).toContain('COMMIT:0')
    expect(built).toContain('PUSH:0')
    expect(built).toContain('PR:0')
    expect(gh.state.sha(REPO, BRANCH)).toMatch(/^[0-9a-f]{40}$/)
    const files = git('ls-tree', '-r', '--name-only', BRANCH).stdout.split('\n').filter(Boolean)
    for (const name of WORK_ITEM_STATE_FILES) expect(files).toContain(`.nexgile/work/${KEY}/${name}`)
    expect(files).toContain('src/add.ts')
    const plan = git('show', `${BRANCH}:.nexgile/work/${KEY}/plan.md`).stdout
    expect(plan).toContain('Read at version 3.')
    // CAG-3: the plan quotes the guide's rules under Team rules, and the run followed its commit rule
    expect(plan).toContain(`## Team rules\n\n> Branch from \`main\`, named after the work item's key and title. (Branches and commits)\n> ${COMMIT_RULE} (Branches and commits)\n> A test for each acceptance criterion. (Tests and checks)\n> Agents never release. (Release)\n`)
    expect(plan).not.toContain('[org]')
    expect(git('log', '-1', '--format=%s', BRANCH).stdout.trim()).toBe(`${KEY}: Add items [agent]`)
    const pulls = gh.state.pullsOf(REPO)
    expect(pulls).toHaveLength(1)
    expect(pulls[0]).toMatchObject({ head: BRANCH, base: 'main', title: `${KEY}: Add items` })
    const item = specs.item()
    expect(item.status).toBe('in_review')
    expect(item.assignee).toEqual(FAKE_SPECS_CALLER)
    expect(item.links).toHaveLength(1)
    expect(item.links[0]!.url).toBe(`https://github.com/${REPO}/pull/1`)
    expect(item.comments.map(c => c.body)).toEqual([expect.stringContaining(`Pull request ${item.links[0]!.url}.`)])
    expect(answer).toStartWith(`${KEY} is In review: ${item.links[0]!.url}`)
  }, 240_000)
})
