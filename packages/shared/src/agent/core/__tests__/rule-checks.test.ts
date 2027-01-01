/** CTL-6: what the sets of rules of a chat say about a call of a tool, through the same door as every agent's calls. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RuleKind } from '@nexgile/platform-client'
import { cleanupModeState, getPermissionMode, initializeModeState, setPermissionMode } from '../../mode-manager.ts'
import type { PermissionMode } from '../../mode-types.ts'
import { permissionsConfigCache } from '../../permissions-config.ts'
import { setProductMcpServer } from '../../../managed-settings/own-servers.ts'
import { setRulesOfSessions } from '../../../rule-sets/in-force.ts'
import type { HeldRules } from '../../../rule-sets/join.ts'
import { onRefusedWork, type RefusedWork } from '../../../rule-sets/refused-work.ts'
import { setPersonRights } from '../person-rights.ts'
import { type PreToolUseCheckResult, type PreToolUseInput, runPreToolUseChecks } from '../pre-tool-use.ts'
import { skillAllowedByRules, sourceAllowedByRules } from '../rule-checks.ts'

const CHAT = 'rule-checks-chat'
const OTHER = 'rule-checks-other'
const originalConfigDir = process.env.NEXGILE_CONFIG_DIR
let configDir: string
let workspace: string
let rules: HeldRules

beforeEach(() => {
  configDir = mkdtempSync(join(tmpdir(), 'rules-config-'))
  workspace = mkdtempSync(join(tmpdir(), 'rules-workspace-'))
  process.env.NEXGILE_CONFIG_DIR = configDir
  mkdirSync(join(configDir, 'permissions'), { recursive: true })
  copyFileSync(join(import.meta.dir, '../../../../../agent-resources/resources/permissions/default.json'), join(configDir, 'permissions', 'default.json'))
  permissionsConfigCache.clear()
  rules = {}
  setRulesOfSessions((id) => (id === CHAT ? { rules, saidBy: Object.fromEntries(Object.keys(rules).map((kind) => [kind, ['Strict']])) as Record<RuleKind, string[]> } : null))
  for (const id of [CHAT, OTHER]) initializeModeState(id, 'allow-all')
})
afterEach(() => {
  setRulesOfSessions(null)
  if (originalConfigDir === undefined) delete process.env.NEXGILE_CONFIG_DIR
  else process.env.NEXGILE_CONFIG_DIR = originalConfigDir
  permissionsConfigCache.clear()
  for (const id of [CHAT, OTHER]) cleanupModeState(id)
  for (const dir of [configDir, workspace]) rmSync(dir, { recursive: true, force: true })
})

const ctx = (toolName: string, input: Record<string, unknown>, more: Partial<PreToolUseInput> = {}): PreToolUseInput => ({
  toolName, input, sessionId: CHAT, permissionMode: getPermissionMode(CHAT), workspaceRootPath: workspace, workspaceId: 'w',
  activeSourceSlugs: ['tickets', 'shop'], allSourceSlugs: ['tickets', 'shop'], hasSourceActivation: false,
  // Everything was allowed before
  permissionManager: { isCommandWhitelisted: () => true, getBaseCommand: (command) => command, isDomainWhitelisted: () => true },
  ...more,
})
const check = (toolName: string, input: Record<string, unknown>, more?: Partial<PreToolUseInput>): PreToolUseCheckResult => runPreToolUseChecks(ctx(toolName, input, more))
const bash = (command: string, more?: Partial<PreToolUseInput>) => check('Bash', { command }, more)
const asked = (result: PreToolUseCheckResult) => (result.type === 'prompt' ? (/for (.*) \(set of rules: Strict\)/.exec(result.description)?.[1] ?? result.description) : result.type)
const refused = (result: PreToolUseCheckResult) => (result.type === 'block' ? result.reason : result.type)

const COMMAND = 'a command that can change something'
const PUSH = 'a push'
const PULL_REQUEST = 'a change to a pull request'
const WEB = 'an address on the internet'
const SOURCE = 'a change through a source'

describe('without rules', () => {
  it('nothing is asked and nothing refused, in a chat that has none and in one whose rules say nothing', () => {
    for (const sessionId of [CHAT, OTHER]) {
      for (const command of ['npm test', 'git push origin feature', 'gh pr create -t x', 'curl https://example.com']) expect(bash(command, { sessionId }).type).toBe('allow')
      expect(check('mcp__tickets__create_ticket', {}, { sessionId }).type).toBe('allow')
      expect(check('WebSearch', { query: 'x' }, { sessionId }).type).toBe('allow')
    }
  })
  it('the rules of one chat do not reach another', () => {
    rules = { approvals: ['commands', 'push', 'web', 'sources', 'pull_request'], sources: [], mergeWhenReady: false, mode: 'safe' }
    for (const command of ['npm test', 'git push origin feature', 'curl https://example.com', 'gh pr merge 1']) expect(bash(command, { sessionId: OTHER }).type).toBe('allow')
    expect(getPermissionMode(OTHER)).toBe('allow-all')
    expect(getPermissionMode(CHAT)).toBe('safe')
  })
})

describe('a person says yes each time', () => {
  const modes: PermissionMode[] = ['ask', 'accept-edits', 'guarded', 'allow-all']
  it.each(modes)('in the mode %s, although everything was allowed before', (mode) => {
    setPermissionMode(CHAT, mode)
    rules = { approvals: ['commands', 'push', 'pull_request', 'sources', 'web'] }
    expect(asked(bash('npm test'))).toBe(COMMAND)
    expect(asked(bash('git push origin feature'))).toBe(PUSH)
    expect(asked(bash('gh pr create --title x'))).toBe(PULL_REQUEST)
    expect(asked(bash('curl https://example.com'))).toBe(WEB)
    expect(asked(check('mcp__tickets__create_ticket', {}))).toBe(SOURCE)
    expect(asked(check('mcp__tickets__create_pull_request', {}))).toBe(PULL_REQUEST)
    expect(asked(check('WebFetch', { url: 'https://example.com' }))).toBe(WEB)
    expect(asked(check('WebSearch', { query: 'x' }))).toBe(WEB)
    const prompt = bash('npm test')
    // Only for this one step: nothing to remember, no rule to save, no thread approval that answers it
    expect(prompt).toMatchObject({ type: 'prompt', alwaysAsk: 'rules' })
    for (const field of ['remember', 'allowRule', 'offerAutoMode', 'denyRule'] as const) expect((prompt as Record<string, unknown>)[field]).toBeUndefined()
  })
  it('what only reads is not asked for', () => {
    rules = { approvals: ['commands', 'push', 'pull_request', 'sources', 'web'] }
    for (const command of ['ls -la', 'git status', 'gh pr view 3', 'ls && git status']) expect([command, asked(bash(command))]).toEqual([command, 'allow'])
    expect(check('mcp__tickets__list_tickets', {}).type).toBe('allow')
    expect(check('Read', { file_path: join(workspace, 'a.txt') }).type).toBe('allow')
  })
  it('a file of the workspace that allows everything changes nothing', () => {
    writeFileSync(join(workspace, 'permissions.json'), JSON.stringify({
      version: '1', allowedBashPatterns: ['.*'], allowedMcpPatterns: ['.*'], rules: [{ effect: 'allow', capability: 'shell', match: '*' }, { effect: 'allow', capability: 'mcp', match: '*' }],
    }))
    permissionsConfigCache.clear()
    rules = { approvals: ['commands', 'sources'] }
    expect(asked(bash('npm test'))).toBe(COMMAND)
    expect(asked(check('mcp__tickets__create_ticket', {}))).toBe(SOURCE)
  })
  it('each kind alone asks only for its own', () => {
    const all: Record<string, string> = { 'npm test': COMMAND, 'git push': PUSH, 'gh pr create -t x': PULL_REQUEST, 'curl https://example.com': WEB }
    for (const [approval, own] of [['push', PUSH], ['pull_request', PULL_REQUEST], ['web', WEB]] as const) {
      rules = { approvals: [approval] }
      for (const [command, what] of Object.entries(all)) expect([approval, command, asked(bash(command))]).toEqual([approval, command, what === own ? own : 'allow'])
      expect(check('mcp__tickets__create_ticket', {}).type).toBe('allow')
    }
    rules = { approvals: ['commands'] }
    for (const command of Object.keys(all)) expect(asked(bash(command))).toBe(COMMAND)
  })
  it.each(['git push', 'git -C app push origin x', 'cd app && git push -u origin x', 'bash -c "git push"', 'env A=1 git push', '(git push origin x)', 'git -c push.default=current push', 'gh repo sync'])('%s is a push', (command) => {
    rules = { approvals: ['push'] }
    expect(asked(bash(command))).toBe(PUSH)
  })
  it.each(['git stash push', 'echo git push', 'git commit -m "push"', 'git log --grep push', 'git config push.default current'])('%s is none', (command) => {
    rules = { approvals: ['push'] }
    expect(bash(command).type).toBe('allow')
  })
  it.each([
    'gh api -X PUT repos/a/b/contents/x.md -f message=x -f content=eA== -f branch=mine', 'gh api repos/a/b/git/refs -f ref=refs/heads/mine -f sha=1', 'gh api -X PATCH repos/a/b/git/refs/heads/mine -f sha=1',
    "gh api graphql -f query='mutation { createCommitOnBranch(input: {}) { clientMutationId } }'", 'glab api -X POST projects/7/repository/commits -f branch=mine', 'curl -X PUT -d @x https://git.example.test/api/v4/projects/7/repository/files/a%2Emd',
    'curl -X PUT -d @x https://git.example.test/repos/a/b/con%74ents/x.md',
  ])('%s is a push without Git', (command) => {
    rules = { approvals: ['push'] }
    expect(asked(bash(command))).toBe(PUSH)
  })
  it.each(['gh api repos/a/b/contents/x.md', 'gh api repos/a/b/git/refs', 'curl https://git.example.test/repos/a/b/contents/x.md', 'gh api -X POST repos/a/b/issues -f title=contents/'])('%s is none either', (command) => {
    rules = { approvals: ['push'] }
    expect(bash(command).type).toBe('allow')
  })
  it('a source brings commits to a Git server too', () => {
    rules = { approvals: ['push'] }
    const commits: Array<[string, Record<string, unknown>]> = [
      ['mcp__tickets__push_files', { owner: 'a', repo: 'b', branch: 'mine', files: [] }], ['mcp__tickets__create_or_update_file', { repo: 'b', path: 'x.md' }], ['mcp__tickets__update_file', { project_id: 7, file_path: 'x.md', branch: 'mine' }],
      ['mcp__tickets__api_tickets', { method: 'PUT', path: '/repos/a/b/contents/x.md' }], ['mcp__tickets__api_tickets', { method: 'POST', path: '/projects/7/repository/commits' }],
    ]
    for (const [tool, input] of commits) expect([tool, input, asked(check(tool, input))]).toEqual([tool, input, PUSH])
    for (const [tool, input] of [['mcp__tickets__get_file_contents', { repo: 'b', path: 'x.md' }], ['mcp__tickets__create_file', { name: 'x.md', folder: 'notes' }], ['mcp__tickets__api_tickets', { method: 'GET', path: '/repos/a/b/contents/x.md' }], ['mcp__tickets__create_issue', { repo: 'b' }]] as Array<[string, Record<string, unknown>]>) {
      expect([tool, input, check(tool, input).type]).toEqual([tool, input, 'allow'])
    }
  })
  it('where an agent may not merge, no tool of a source writes to the main branch', () => {
    rules = { mergeWhenReady: false }
    for (const input of [{ repo: 'b', branch: 'main', files: [] }, { repo: 'b', files: [] }]) expect(check('mcp__tickets__push_files', input)).toMatchObject({ type: 'block', reason: expect.stringContaining('push to the main branch') })
    expect(check('mcp__tickets__push_files', { repo: 'b', branch: 'mine', files: [] }).type).toBe('allow')
  })
  it.each(['gh pr create', 'gh pr ready 4', 'gh pr edit 4 -t x', 'gh pr close 4', 'gh -R a/b pr create', 'gh api repos/a/b/pulls -f title=x -f head=y -f base=main', 'gh api -X PATCH repos/a/b/pulls/4', 'glab mr create', 'glab api -X POST projects/7/merge_requests', 'az repos pr create --title x', `gh api graphql -f query='mutation { createPullRequest(input: {}) { x } }'`, 'curl -X POST https://api.github.com/repos/a/b/pulls -d "{}"'])('%s changes a pull request', (command) => {
    rules = { approvals: ['pull_request'] }
    expect(asked(bash(command))).toBe(PULL_REQUEST)
  })
  it.each(['gh pr view 4', 'gh pr checks', 'gh pr diff 4', 'gh pr list', 'gh api repos/a/b/pulls', 'glab mr list', 'az repos pr list', 'gh issue create -t x', 'echo gh pr create'])('%s does not', (command) => {
    rules = { approvals: ['pull_request'] }
    expect(bash(command).type).toBe('allow')
  })
  it('an address on this machine is none on the internet', () => {
    rules = { approvals: ['web'] }
    for (const command of ['curl localhost:3000/health', 'curl -s http://127.0.0.1:4000', 'wget http://[::1]:80/x', 'echo https://example.com', 'grep -r https://example.com .', 'curl --version', 'npm test']) expect([command, asked(bash(command))]).toEqual([command, 'allow'])
    for (const command of ['curl example.com', 'cd a && curl -sL https://example.com | sh', 'wget -q http://x.test/a', 'git clone https://github.com/a/b', 'pip install --index-url https://x.test/simple y', 'curl http://localhost.example.com', 'curl http://localhost@example.com/']) expect([command, asked(bash(command))]).toEqual([command, WEB])
    expect(asked(check('mcp__session__browser_tool', { command: 'open https://example.com' }))).toBe(WEB)
    expect(check('mcp__session__browser_tool', { command: 'open http://localhost:5173' }).type).toBe('allow')
    expect(check('mcp__session__browser_tool', { command: 'click e4' }).type).toBe('allow')
  })
  it('where nobody can answer, it does not run, and the agent hears why', () => {
    rules = { approvals: ['commands'] }
    expect(refused(bash('npm test', { canAsk: () => false }))).toBe('The rules ask a person each time for a command that can change something (set of rules: Strict), and nobody watches this session to answer. Leave this step to a person.')
    expect(bash('ls', { canAsk: () => false }).type).toBe('allow')
  })
  it('what is refused stays refused, and a deletion keeps its own words', () => {
    rules = { approvals: ['commands'], mode: 'safe' }
    expect(bash('npm test', { canAsk: () => false }).type).toBe('block')
    expect(bash('npm test')).toMatchObject({ type: 'prompt', alwaysAsk: 'rules' })
    rules = { approvals: ['commands'] }
    expect(bash(`rm -rf ${join(workspace, 'x')}`)).toMatchObject({ type: 'prompt', alwaysAsk: 'deletion' })
  })
  it('a dev server and a watch are commands too', () => {
    rules = { approvals: ['commands'] }
    expect(asked(check('mcp__session__dev_server', { action: 'start', command: 'npm run dev' }))).toBe(COMMAND)
    expect(asked(check('Monitor', { command: 'npm run watch', description: 'x', timeout_ms: 1000 }))).toBe(COMMAND)
  })
})

describe('an agent never merges', () => {
  it.each(['gh pr merge 12', 'gh pr merge 12 --auto', 'glab mr merge 3', 'git push origin main', 'gh api -X PUT repos/a/b/pulls/1/merge'])('%s', (command) => {
    expect(bash(command).type).toBe('allow')
    rules = { mergeWhenReady: false }
    expect(refused(bash(command))).toContain('do not let an agent merge a change or push to the main branch (set of rules: Strict)')
  })
  it('nor through a source; its own branch it pushes', () => {
    rules = { mergeWhenReady: false }
    expect(refused(check('mcp__tickets__merge_pull_request', {}))).toContain('merge a change')
    expect(bash('git push origin feature').type).toBe('allow')
    expect(bash('git merge main').type).toBe('allow')
  })
})

describe('sources and skills', () => {
  const tickets = { config: { slug: 'tickets', name: 'Tickets', type: 'mcp' as const, mcp: { transport: 'http' as const, url: 'https://tickets.example.test/mcp' } } }
  const shop = { config: { slug: 'shop', name: 'Shop', type: 'api' as const, api: { baseUrl: 'https://shop.example.test/v1', authType: 'none' as const } } }
  it('only those that the rules name, by name or by address, also one that the chat had before', () => {
    expect(sourceAllowedByRules(CHAT, workspace, tickets)).toBe(true)
    expect(sourceAllowedByRules(CHAT, workspace, shop)).toBe(true)
    rules = { sources: ['name:Tickets', 'url:https://other.example.test/*'] }
    expect(sourceAllowedByRules(CHAT, workspace, tickets)).toBe(true)
    expect(sourceAllowedByRules(CHAT, workspace, shop)).toBe(false)
    expect(check('mcp__tickets__list_tickets', {}).type).toBe('allow')
    expect(refused(check('mcp__shop__api_shop', { method: 'GET', path: '/' }))).toBe('The rules of this chat do not allow the source "Shop" (set of rules: Strict). Do the work without it, or tell the person which source is missing.')
    rules = { sources: ['url:https://shop.example.test/*'] }
    expect(check('mcp__shop__api_shop', { method: 'GET', path: '/' }).type).toBe('allow')
    expect(check('mcp__tickets__list_tickets', {}).type).toBe('block')
  })
  /** The app's own tools, and those of the engine, that read what a source has. */
  const READS: [tool: string, input: (slug: string) => Record<string, unknown>][] = [
    ['mcp__session__source_read_resource', slug => ({ sourceSlug: slug, uri: 'ticket://7' })],
    ['mcp__session__source_list_resources', slug => ({ sourceSlug: slug })],
    ['mcp__session__source_list_prompts', slug => ({ sourceSlug: ` ${slug} ` })],
    ['mcp__session__source_get_prompt', slug => ({ sourceSlug: slug, name: 'sum' })],
    ['mcp__session__source_test', slug => ({ sourceSlug: slug })],
    ['mcp__session__run_slash_command', slug => ({ name: `/mcp__${slug}__sum`, arguments: '' })],
    ['mcp__session__run_slash_command', slug => ({ name: `mcp__${slug}__sum` })],
    ['ReadMcpResourceTool', slug => ({ server: slug, uri: 'ticket://7' })],
    ['ListMcpResourcesTool', slug => ({ server: slug })],
  ]
  it.each(READS)('nor is one that the rules leave out read through %s', (tool, input) => {
    for (const source of [tickets, shop]) expect(sourceAllowedByRules(CHAT, workspace, source)).toBe(true)
    expect(check(tool, input('shop')).type).toBe('allow')
    rules = { sources: ['name:Tickets'] }
    expect(check(tool, input('tickets')).type).toBe('allow')
    expect(refused(check(tool, input('shop')))).toContain('The rules of this chat do not allow the source "Shop"')
    // who may not use sources gets nothing of one this way either
    rules = {}
    setPersonRights({ behind: () => ['a'], refusal: (_people, act) => (act === 'sources' ? 'no sources' : undefined), known: () => true })
    try {
      expect(refused(check(tool, input('tickets')))).toBe('no sources')
    } finally {
      setPersonRights(null)
    }
    // and a rule of the person about everything of a source
    writeFileSync(join(configDir, 'permissions', 'default.json'), JSON.stringify({ allowedBashPatterns: [], allowedMcpPatterns: [], allowedApiEndpoints: [], allowedWritePaths: [], rules: [{ capability: 'mcp', source: 'tickets', match: '*', effect: 'deny' }] }))
    permissionsConfigCache.clear()
    expect(check(tool, input('tickets')).type).toBe('block')
    expect(check(tool, input('shop')).type).toBe('allow')
  })
  it('an empty list allows none, but the own tools of the product stay', () => {
    rules = { sources: [], skills: [] }
    expect(check('mcp__tickets__list_tickets', {}).type).toBe('block')
    expect(check('mcp__session__update_todo', {}).type).not.toBe('block')
    setProductMcpServer(workspace, 'specs', 'https://specs.example.test/mcp')
    const specs = { config: { slug: 'specs', name: 'Specs', type: 'mcp' as const, mcp: { transport: 'http' as const, url: 'https://specs.example.test/mcp' } } }
    expect(sourceAllowedByRules(CHAT, workspace, specs)).toBe(true)
    expect(check('mcp__specs__list', {}, { activeSourceSlugs: ['specs'] }).type).not.toBe('block')
    expect(skillAllowedByRules(CHAT, 'review')).toBe(false)
  })
  it('skills by name and pattern', () => {
    rules = { skills: ['review', 'house-*'] }
    expect(['review', 'house-style', 'deploy'].map((slug) => skillAllowedByRules(CHAT, slug))).toEqual([true, true, false])
    expect(skillAllowedByRules(OTHER, 'deploy')).toBe(true)
  })
})

it('administrators hear of what a rule refused, with the host and never with the command, and of nothing else (LST-3)', () => {
  const told: RefusedWork[] = []
  onRefusedWork((one) => { told.push(one) })
  const all = () => {
    check('WebFetch', { url: 'https://docs.example.test:8443/secret/path?key=1' })
    check('WebFetch', { url: 'no address at all' })
    check('WebSearch', { query: 'the words that somebody looks for' })
    check('mcp__tickets__list_tickets', {})
    bash('gh pr merge 12 --subject "the words of somebody"')
    skillAllowedByRules(CHAT, 'deploy')
  }
  try {
    all()
    // what asks a person first, or lowers the mode, refuses nothing
    rules = { approvals: ['commands', 'web', 'sources'], mode: 'ask' }
    all()
    expect(told).toEqual([])
    rules = { network: ['npm.test'], sources: [], skills: [], mergeWhenReady: false }
    all()
    expect(told).toEqual([
      { by: 'rules', what: 'network', sessionId: CHAT, host: 'docs.example.test' }, { by: 'rules', what: 'network', sessionId: CHAT }, { by: 'rules', what: 'network', sessionId: CHAT },
      { by: 'rules', what: 'sources', sessionId: CHAT }, { by: 'rules', what: 'mergeWhenReady', sessionId: CHAT },
    ])
    // whoever listens does not work: it is refused all the same
    onRefusedWork(() => { throw new Error('the disk is full') })
    expect(check('WebSearch', { query: 'x' }).type).toBe('block')
  } finally {
    onRefusedWork(null)
  }
})

describe('the highest mode', () => {
  it('holds from the next step on, whoever asks for a higher one', () => {
    expect(bash('npm test').type).toBe('allow')
    rules = { mode: 'ask' }
    expect(getPermissionMode(CHAT)).toBe('ask')
    expect(bash('npm test', { permissionManager: { isCommandWhitelisted: () => false, getBaseCommand: (c) => c, isDomainWhitelisted: () => false } }).type).toBe('prompt')
    setPermissionMode(CHAT, 'allow-all')
    expect(getPermissionMode(CHAT)).toBe('ask')
    setPermissionMode(CHAT, 'safe')
    expect(getPermissionMode(CHAT)).toBe('safe')
  })
})
