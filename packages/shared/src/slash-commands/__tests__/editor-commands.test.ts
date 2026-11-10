/**
 * Editor commands (MSH-09): parsing, reserved names, the `/goal` judge, the `/btw` transcript,
 * `/batch` plans, and the `/import` and `/migrate-to-skills` plans (a dry run writes nothing).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import type { Message } from '@nexgile/core/types'
import {
  EDITOR_SLASH_COMMANDS,
  IMPORT_TOOLS,
  isReservedSlashCommandName,
  matchSpecName,
  parseEditorCommand,
  resolveBuiltinSlashCommand,
} from '../index.ts'
import { GOAL_JUDGE_MARKER, MAX_GOAL_CONTINUATIONS, buildGoalJudgePrompt, normalizeSessionGoal, parseGoalVerdict } from '../goal.ts'
import { BTW_IMAGE_PLACEHOLDER, BTW_SYSTEM_PROMPT, btwMaxInputTokens, buildBtwPrompt, buildBtwTranscript } from '../btw.ts'
import { buildBatchTaskPrompt, parseBatchPlan } from '../batch.ts'
import { applyImportPlan, planImport } from '../import-plan.ts'
import { applySkillMigration, planSkillMigration } from '../migrate-skills.ts'
import { GoalTurnRecorder, runGoalCheck, type SessionGoalHandler } from '../../agent/goal-check.ts'
import { listSlashInvocations, resolveSlashInvocation } from '../../plugins/invocations.ts'
import type { LoadedSkill } from '../../skills/types.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempProject(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-editor-commands-'))
  dirs.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

function listAll(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, withFileTypes: false }).map(String).sort()
}

describe('editor command list', () => {
  it('has every command with a description, and argument hints where it takes arguments', () => {
    expect(EDITOR_SLASH_COMMANDS.map(c => c.id)).toEqual(['btw', 'context', 'memory', 'goal', 'batch', 'import', 'spec', 'migrate-to-skills'])
    for (const command of EDITOR_SLASH_COMMANDS) expect(command.description.length).toBeGreaterThan(10)
    expect(EDITOR_SLASH_COMMANDS.find(c => c.id === 'btw')?.description).toBe('Ask a side question without interrupting the task')
    expect(EDITOR_SLASH_COMMANDS.find(c => c.id === 'context')?.argumentHint).toBe('')
    expect(EDITOR_SLASH_COMMANDS.find(c => c.id === 'goal')?.argumentHint).toBe('<condition> | clear')
  })

  it("uses the Coding Agent's descriptions and argument hints", () => {
    expect(EDITOR_SLASH_COMMANDS.map(c => [c.id, c.description, c.argumentHint])).toEqual([
      ['btw', 'Ask a side question without interrupting the task', '<question>'],
      ['context', 'Show what is filling the context window', ''],
      ['memory', 'Show, edit or forget what Nexgile remembers about this project', '[<name> | edit <name> | forget <name> | open | help]'],
      ['goal', 'Keep working until a condition is met, checked by a separate model [condition | clear]', '<condition> | clear'],
      ['batch', 'Plan a large change as parallel tasks, each in its own worktree with a draft PR', '<description of the change>'],
      ['import', "Copy another tool's rules, skills, commands, agents and MCP servers (Claude Code, Cursor, GitHub Copilot and others) into .nexgile", '[claude|cursor|kiro|windsurf|copilot|roo|cline|kilo|codex|gemini|opencode|junie|all] [--dry-run] [--user]'],
      ['spec', 'Write or run a spec in .nexgile/specs [new | run | start | analyze | sync | view | trace]', 'new|run|start|analyze|sync|view|trace <name>'],
      ['migrate-to-skills', 'Turn rules the model picks by description, rules you run by name and commands into skills', '[--dry-run] [--include-glob] [--remove-originals]'],
    ])
  })

  it('reserves the editor and built-in command names', () => {
    for (const name of ['btw', '/BTW', 'goal', 'migrate-to-skills', 'compact', 'workflow-run', 'context-gatherer']) {
      expect(isReservedSlashCommandName(name)).toBe(true)
    }
    expect(isReservedSlashCommandName('deploy-notes')).toBe(false)
  })
})

describe('parseEditorCommand', () => {
  it('parses each command and its arguments', () => {
    expect(parseEditorCommand('/btw what changed?')).toEqual({ id: 'btw', question: 'what changed?' })
    expect(parseEditorCommand('/btw')).toEqual({ id: 'btw', question: '' })
    expect(parseEditorCommand('  /context ')).toEqual({ id: 'context' })
    expect(parseEditorCommand('/memory')).toEqual({ id: 'memory', action: 'show', name: '' })
    expect(parseEditorCommand('/memory deploy steps')).toEqual({ id: 'memory', action: 'show', name: 'deploy steps' })
    expect(parseEditorCommand('/memory edit deploy')).toEqual({ id: 'memory', action: 'edit', name: 'deploy' })
    expect(parseEditorCommand('/memory forget "old api"')).toEqual({ id: 'memory', action: 'forget', name: 'old api' })
    expect(parseEditorCommand('/memory open')).toEqual({ id: 'memory', action: 'open' })
    expect(parseEditorCommand('/memory help')).toEqual({ id: 'memory', action: 'help' })
    expect(parseEditorCommand('/goal')).toEqual({ id: 'goal', action: 'status' })
    expect(parseEditorCommand('/goal clear')).toEqual({ id: 'goal', action: 'clear' })
    expect(parseEditorCommand('/goal tests pass')).toEqual({ id: 'goal', action: 'set', condition: 'tests pass' })
    expect(parseEditorCommand('/batch rename User to Account')).toEqual({ id: 'batch', description: 'rename User to Account' })
    // Tools in the listed order, whatever order they were typed in; none named = all
    expect(parseEditorCommand('/import --dry-run cursor claude nope')).toEqual({ id: 'import', dryRun: true, user: false, tools: ['claude', 'cursor'], unknown: ['nope'] })
    expect(parseEditorCommand('/import junie --user Gemini')).toEqual({ id: 'import', dryRun: false, user: true, tools: ['gemini', 'junie'], unknown: [] })
    expect(parseEditorCommand('/import all')).toMatchObject({ tools: [...IMPORT_TOOLS] })
    expect(parseEditorCommand('/import')).toMatchObject({ tools: [...IMPORT_TOOLS], user: false })
    expect(IMPORT_TOOLS).toHaveLength(12)
    expect(parseEditorCommand('/migrate-to-skills --dry-run --include-glob --remove-originals')).toEqual({
      id: 'migrate-to-skills', dryRun: true, removeOriginals: true, includeGlob: true, unknown: [],
    })
    expect(parseEditorCommand('/migrate-to-skills')).toEqual({ id: 'migrate-to-skills', dryRun: false, removeOriginals: false, includeGlob: false, unknown: [] })
    expect(parseEditorCommand('/spec view checkout')).toEqual({ id: 'spec', subcommand: 'view', name: 'checkout', raw: 'view checkout' })
    expect(parseEditorCommand('/spec run checkout flow')).toMatchObject({ subcommand: 'run', name: 'checkout flow' })
    expect(parseEditorCommand('/spec')).toMatchObject({ subcommand: null, name: '' })
    expect(parseEditorCommand('/spec frobnicate x')).toMatchObject({ subcommand: null })
  })

  it('is null for other commands and for text that mentions a command later', () => {
    expect(parseEditorCommand('/compact')).toBeNull()
    expect(parseEditorCommand('/commit fix it')).toBeNull()
    expect(parseEditorCommand('please /btw this')).toBeNull()
    expect(parseEditorCommand('/btwx hi')).toBeNull()
  })

  it('matches spec names by folder name, case and slug', () => {
    const names = ['checkout', 'user-profile', 'billing-v2']
    expect(matchSpecName('checkout', names)).toBe('checkout')
    expect(matchSpecName('Checkout', names)).toBe('checkout')
    expect(matchSpecName('User Profile', names)).toBe('user-profile')
    expect(matchSpecName('bill', names)).toBe('billing-v2')
    expect(matchSpecName('missing', names)).toBeNull()
  })
})

describe('reserved names cannot be shadowed', () => {
  const skill = (slug: string): LoadedSkill => ({ slug, path: `/s/${slug}`, metadata: { name: slug, description: slug } } as unknown as LoadedSkill)

  it('a skill named btw is not listed or run as /btw', () => {
    expect(listSlashInvocations([], [skill('btw'), skill('commit')]).map(i => i.name)).toEqual(['commit'])
    expect(resolveSlashInvocation('/btw hi', [], [skill('btw')])).toBeNull()
    expect(resolveSlashInvocation('/commit hi', [], [skill('commit')])).toMatchObject({ kind: 'skill', skillSlug: 'commit' })
  })

  it('a steering file named goal does not turn /goal into a steering reference', () => {
    expect(resolveBuiltinSlashCommand('/goal tests pass', ['goal'])).toBeNull()
    expect(resolveBuiltinSlashCommand('/api-style x', ['api-style'])).toMatchObject({ kind: 'steering' })
  })
})

describe('/goal judge', () => {
  it('reads the judge answer as JSON, fenced JSON or a yes/no lead', () => {
    expect(parseGoalVerdict('{"met": true, "reason": "12 tests passed"}')).toEqual({ met: true, reason: '12 tests passed' })
    expect(parseGoalVerdict('Here:\n```json\n{"met": false, "reason": "2 failing"}\n```')).toEqual({ met: false, reason: '2 failing' })
    expect(parseGoalVerdict('No: the tests were not run')).toEqual({ met: false, reason: 'the tests were not run' })
    expect(parseGoalVerdict('maybe')).toBeNull()
    expect(parseGoalVerdict('')).toBeNull()
  })

  it('gives the judge the condition, the reply and the tool results', () => {
    const prompt = buildGoalJudgePrompt('tests pass', { reply: 'Done.', tools: [{ name: 'Bash', input: '{"command":"bun test"}', result: '3 pass 1 fail', isError: true }] })
    expect(prompt).toContain('<condition>\ntests pass\n</condition>')
    expect(prompt).toContain('Done.')
    expect(prompt).toContain('3 pass 1 fail')
    expect(prompt).toContain('error="true"')
  })

  it('records the evidence of the top-level turn only', () => {
    const recorder = new GoalTurnRecorder()
    recorder.observe({ type: 'tool_start', toolName: 'Bash', toolUseId: 't1', input: { command: 'bun test' } })
    recorder.observe({ type: 'tool_result', toolUseId: 't1', toolName: 'Bash', result: 'all pass', isError: false })
    recorder.observe({ type: 'tool_start', toolName: 'Read', toolUseId: 't2', input: {}, parentToolUseId: 'agent-1' })
    recorder.observe({ type: 'text_complete', text: 'Tests pass.' })
    expect(recorder.evidence()).toEqual({ reply: 'Tests pass.', tools: [{ name: 'Bash', input: '{"command":"bun test"}', result: 'all pass', isError: false }] })
    recorder.reset()
    expect(recorder.evidence()).toEqual({ reply: '', tools: [] })
  })

  function handler(condition: string | null) {
    const verdicts: Array<{ met?: boolean; error?: string; exhausted?: boolean }> = []
    const h: SessionGoalHandler = {
      getActiveCondition: () => condition,
      recordVerdict: (verdict, info) => { verdicts.push({ ...(verdict ? { met: verdict.met } : {}), ...info }) },
    }
    return { h, verdicts }
  }

  it('keeps the agent working until the judge says the condition holds', async () => {
    const { h, verdicts } = handler('tests pass')
    const requests: Array<{ systemPrompt?: string }> = []
    const answers = ['{"met": false, "reason": "1 test fails"}', '{"met": true, "reason": "all pass"}']
    const query = async (request: { systemPrompt?: string }) => { requests.push(request); return { text: answers.shift()! } }
    const first = await runGoalCheck({ handler: h, evidence: { reply: 'x', tools: [] }, continuations: 0, query })
    expect(first).toMatchObject({ kind: 'continue', attempt: 1, reason: '1 test fails' })
    expect(first.kind === 'continue' && first.followUp).toContain('<goal_follow_up attempt="1"')
    const second = await runGoalCheck({ handler: h, evidence: { reply: 'y', tools: [] }, continuations: 1, query })
    expect(second).toEqual({ kind: 'met', reason: 'all pass' })
    expect(requests.every(r => r.systemPrompt?.startsWith(GOAL_JUDGE_MARKER))).toBe(true)
    expect(verdicts).toEqual([{ met: false }, { met: true }])
  })

  it('stops after the follow-up limit, skips without a goal, and survives a failed call', async () => {
    const { h, verdicts } = handler('tests pass')
    const notMet = async () => ({ text: '{"met": false, "reason": "still failing"}' })
    expect(await runGoalCheck({ handler: h, evidence: { reply: '', tools: [] }, continuations: MAX_GOAL_CONTINUATIONS, query: notMet }))
      .toEqual({ kind: 'exhausted', reason: 'still failing' })
    expect(verdicts.at(-1)).toMatchObject({ exhausted: true })
    const none = handler(null)
    let called = false
    expect(await runGoalCheck({ handler: none.h, evidence: { reply: '', tools: [] }, continuations: 0, query: async () => { called = true; return { text: '' } } })).toEqual({ kind: 'none' })
    expect(called).toBe(false)
    const failing = handler('x')
    expect(await runGoalCheck({ handler: failing.h, evidence: { reply: '', tools: [] }, continuations: 0, query: async () => { throw new Error('offline') } }))
      .toEqual({ kind: 'error', error: 'offline' })
  })

  it('reads a saved goal back', () => {
    expect(normalizeSessionGoal({ condition: ' tests pass ', status: 'met', setAt: 5, attempts: 2, lastReason: 'ok' }))
      .toEqual({ condition: 'tests pass', status: 'met', setAt: 5, attempts: 2, lastReason: 'ok' })
    expect(normalizeSessionGoal({ condition: '' })).toBeNull()
    expect(normalizeSessionGoal('nope')).toBeNull()
  })
})

describe('/btw transcript', () => {
  const msg = (m: Partial<Message> & Pick<Message, 'role'>): Message => ({ id: Math.random().toString(36), content: '', timestamp: 1, ...m })

  it('is a text copy from the last compaction, with images replaced and app rows left out', () => {
    const messages: Message[] = [
      msg({ role: 'user', content: 'OLD QUESTION before compaction' }),
      msg({ role: 'info', content: 'Compacted', statusType: 'compaction_complete' }),
      msg({ role: 'user', content: 'Change the auth flow', attachments: [{ type: 'image', name: 'shot.png', mimeType: 'image/png' } as never] }),
      msg({ role: 'tool', content: '', toolName: 'Edit', toolUseId: 'tu-1', toolInput: { file_path: 'auth.ts' }, toolResult: 'edited auth.ts' }),
      msg({ role: 'tool', content: '', toolName: 'Read', toolInput: { file_path: 'inner.ts' }, toolResult: 'SUBAGENT INTERNAL', parentToolUseId: 'agent-1' }),
      msg({ role: 'error', content: 'ERROR ROW' }),
      msg({ role: 'assistant', content: 'I changed auth.ts to use tokens.' }),
    ]
    const before = JSON.stringify(messages)
    const transcript = buildBtwTranscript(messages)
    expect(JSON.stringify(messages)).toBe(before)
    expect(transcript).not.toContain('OLD QUESTION')
    expect(transcript).toContain(`user: Change the auth flow\n${BTW_IMAGE_PLACEHOLDER}`)
    expect(transcript).toContain('assistant: [Tool: Edit] {"file_path":"auth.ts"}')
    expect(transcript).toContain('user: [Tool result: tu-1] edited auth.ts')
    expect(transcript).toContain('assistant: I changed auth.ts to use tokens.')
    expect(transcript).not.toContain('SUBAGENT INTERNAL')
    expect(transcript).not.toContain('ERROR ROW')
  })

  it('composes the prompt as the Coding Agent does', () => {
    expect(buildBtwPrompt('user: hi', 'what changed?', [{ question: 'a?', answer: 'b' }, { question: 'c?', answer: '' }])).toBe([
      'Conversation snapshot (reference only; it may be shortened):',
      'user: hi',
      'Previous side questions (separate from the main conversation):',
      'Question: a?\nAnswer: b',
      'Current side question: what changed?',
    ].join('\n\n'))
    expect(buildBtwPrompt('', 'q')).toContain('[No completed conversation yet]')
    expect(BTW_SYSTEM_PROMPT.split('\n')).toHaveLength(7)
    expect(BTW_SYSTEM_PROMPT).toStartWith('You answer side questions independently of the main coding conversation.')
  })

  it('fits the model: oldest side questions go first, then the snapshot is halved', () => {
    expect(btwMaxInputTokens(undefined)).toBe(20_800)
    expect(btwMaxInputTokens(1_000_000)).toBe(48_000)
    expect(btwMaxInputTokens(100)).toBe(512)
    const earlier = Array.from({ length: 30 }, (_, i) => ({ question: `q${i}`, answer: 'a'.repeat(400) }))
    const count = (text: string) => text.length
    const small = buildBtwPrompt('x'.repeat(3000), 'now?', earlier, { contextWindow: 1000, countTokens: count, systemPrompt: '' })
    expect(small.length).toBeLessThanOrEqual(650)
    expect(small).not.toContain('Question: q0')
    expect(small).toEndWith('Current side question: now?')
    // Up to 20 earlier exchanges when there is room
    const roomy = buildBtwPrompt('', 'now?', earlier)
    expect(roomy).not.toContain('Question: q9\n')
    expect(roomy).toContain('Question: q10\n')
    expect(() => buildBtwPrompt('', 'x'.repeat(5000), [], { contextWindow: 100, countTokens: count })).toThrow("The side question is too large for this model's context window.")
  })
})

describe('/batch plans', () => {
  it('reads tasks with unique branches and builds each task prompt', () => {
    const plan = parseBatchPlan('split the API', '```json\n{"tasks":[{"title":"Orders API","prompt":"Move orders","branch":"orders-api"},{"title":"Users API","prompt":"Move users","branch":"orders-api"},{"title":"","prompt":"x"}]}\n```')
    expect(plan?.tasks.map(t => [t.id, t.branch])).toEqual([['task-1', 'batch/orders-api'], ['task-2', 'batch/orders-api-2']])
    const prompt = buildBatchTaskPrompt(plan!, plan!.tasks[0]!, '/repo-wt')
    expect(prompt).toContain('draft pull request')
    expect(prompt).toContain('/repo-wt')
    expect(parseBatchPlan('x', 'no json')).toBeNull()
  })
})

describe('/import plans', () => {
  const files = {
    'CLAUDE.md': '# Rules\nUse tabs.\n',
    '.claude/rules/api.md': '---\npaths: src/api/**\n---\nValidate input.\n',
    '.claude/commands/deploy-notes.md': '---\ndescription: Notes\n---\nWrite notes for $1\n',
    '.claude/commands/frontend/component.md': 'Make a component.\n',
    '.claude/agents/reviewer.md': '---\nname: Reviewer\n---\nReview code.\n',
    '.claude/skills/pdf/SKILL.md': '---\nname: PDF\ndescription: Work with PDFs\n---\nUse pdftotext.\n',
    '.cursor/rules/ts.mdc': '---\ndescription: TS rules\nglobs: src/**/*.ts\nalwaysApply: false\n---\nPrefer interfaces.\n',
    '.cursor/rules/ignored.md': 'A plain .md in .cursor/rules is not a Cursor rule.\n',
    '.mcp.json': JSON.stringify({ mcpServers: { linear: { command: 'npx', args: ['-y', 'linear-mcp'] } } }),
    '.kiro/steering/product.md': '---\ninclusion: manual\n---\nProduct notes.\n',
    '.kiro/agents/helper.json': '{ "name": "helper" }\n',
    '.windsurf/rules/style.md': '---\ntrigger: model_decision\ndescription: Style guide\n---\nShort functions.\n',
    '.roo/rules/general.md': 'Be brief.\n',
    '.roo/rules-code/only-code.md': 'Code mode only.\n',
    '.clinerules': 'Cline rule.\n',
    '.codex/skills/fmt/SKILL.md': '---\nname: fmt\ndescription: Format\n---\nRun the formatter.\n',
    '.opencode/skills/docs/SKILL.md': '---\nname: docs\ndescription: Docs\n---\nWrite docs.\n',
    '.junie/skills/tests/SKILL.md': '---\nname: tests\ndescription: Tests\n---\nRun tests.\n',
    '.gemini/skills/sql/SKILL.md': '---\nname: sql\ndescription: SQL\n---\nWrite SQL.\n',
    'GEMINI.md': 'Gemini context.\n',
    '.kilo/kilo.jsonc': '{\n  // OpenCode format\n  "mcp": { "docs": { "type": "remote", "url": "https://example.com/mcp" } }\n}\n',
  }

  it('lists every item of all 12 tools and writes nothing while planning (a dry run)', () => {
    const root = tempProject(files)
    const before = listAll(root)
    const plan = planImport({ projectRoot: root }, [])
    expect(plan.tools).toEqual([...IMPORT_TOOLS])
    expect(plan.items.map(i => i.id).sort()).toEqual([
      'claude:agent:reviewer', 'claude:command:deploy-notes', 'claude:command:frontend.component', 'claude:mcp:linear', 'claude:rule:api', 'claude:rule:claude', 'claude:skill:pdf',
      'cline:rule:clinerules', 'codex:skill:fmt', 'cursor:rule:ts', 'gemini:rule:gemini', 'gemini:skill:sql', 'junie:skill:tests',
      'kilo:mcp:docs', 'kiro:agent:helper', 'kiro:rule:product', 'opencode:skill:docs', 'roo:rule:general', 'roo:rule:rules-code', 'windsurf:rule:style',
    ])
    expect(plan.items.find(i => i.id === 'roo:rule:rules-code')).toMatchObject({ status: 'unsupported', selected: false, note: { key: 'perMode', params: { mode: 'code' } } })
    expect(plan.items.filter(i => i.status !== 'unsupported').every(i => i.status === 'new' && i.selected)).toBe(true)
    expect(listAll(root)).toEqual(before)
  })

  it('maps each tool\'s front matter to inclusion', () => {
    const plan = planImport({ projectRoot: tempProject(files) }, [])
    const content = (id: string) => plan.items.find(i => i.id === id)!.content!
    expect(content('claude:rule:api')).toContain('inclusion: fileMatch')
    expect(content('claude:rule:api')).toContain('src/api/**')
    expect(content('windsurf:rule:style')).toContain('inclusion: auto')
    expect(content('kiro:rule:product')).toContain('inclusion: manual')
    expect(content('claude:rule:claude')).toContain('inclusion: always')
  })

  it('writes only the ticked items, servers turned off in .nexgile/mcp.json, and never changes the other tool files', () => {
    const root = tempProject(files)
    const ctx = { projectRoot: root }
    const original = readFileSync(join(root, '.cursor/rules/ts.mdc'), 'utf-8')
    const ids = ['cursor:rule:ts', 'claude:command:deploy-notes', 'claude:skill:pdf', 'claude:mcp:linear', 'kilo:mcp:docs', 'kiro:agent:helper', 'roo:rule:rules-code']
    const result = applyImportPlan(planImport(ctx, []), ids, ctx)
    expect(result.errors).toEqual([])
    expect(result.written).toHaveLength(6)
    const steering = readFileSync(join(root, '.nexgile/steering/cursor-ts.md'), 'utf-8')
    expect(steering).toContain('inclusion: fileMatch')
    expect(steering).toContain('src/**/*.ts')
    expect(steering).toContain('Prefer interfaces.')
    expect(readFileSync(join(root, '.nexgile/commands/deploy-notes.md'), 'utf-8')).toContain('Write notes for $1')
    expect(existsSync(join(root, '.agents/skills/pdf/SKILL.md'))).toBe(true)
    expect(existsSync(join(root, '.nexgile/agents/helper.json'))).toBe(true)
    const mcp = JSON.parse(readFileSync(join(root, '.nexgile/mcp.json'), 'utf-8')).mcpServers
    expect(mcp.linear).toEqual({ command: 'npx', args: ['-y', 'linear-mcp'], disabled: true })
    expect(mcp.docs).toEqual({ type: 'http', url: 'https://example.com/mcp', disabled: true })
    // Not ticked or not importable: not written
    expect(existsSync(join(root, '.nexgile/agents/reviewer.md'))).toBe(false)
    expect(existsSync(join(root, '.nexgile/steering/claude.md'))).toBe(false)
    expect(existsSync(join(root, '.nexgile/steering/roo-rules-code.md'))).toBe(false)
    expect(readFileSync(join(root, '.cursor/rules/ts.mdc'), 'utf-8')).toBe(original)
    const again = planImport(ctx, ['claude', 'cursor', 'kilo'])
    expect(again.items.find(i => i.id === 'cursor:rule:ts')).toMatchObject({ status: 'same', selected: false })
    expect(again.items.find(i => i.id === 'claude:mcp:linear')).toMatchObject({ status: 'same' })
  })

  it('--user reads the home folder and writes to the global setup', () => {
    const home = tempProject({
      '.claude/CLAUDE.md': 'My rules.\n',
      '.claude/commands/standup.md': 'Write my standup.\n',
      '.claude.json': JSON.stringify({ projects: {}, mcpServers: { github: { type: 'http', url: 'https://api.example.com/mcp' } } }),
      '.codeium/windsurf/memories/global_rules.md': 'Windsurf global.\n',
      '.config/opencode/skills/notes/SKILL.md': '---\nname: notes\ndescription: Notes\n---\nTake notes.\n',
      '.cursor/rules/x.mdc': 'Project-only location: not read with --user.\n',
    })
    const project = tempProject({ 'CLAUDE.md': 'Project rules.\n' })
    const out = tempProject({})
    const targets = { steering: join(out, 'steering'), skills: join(out, 'skills'), commands: join(out, 'commands'), agents: join(out, 'agents'), mcpFile: join(out, 'mcp.json') }
    const ctx = { projectRoot: project, user: true, homeDir: home, targets }
    const plan = planImport(ctx, [])
    expect(plan.user).toBe(true)
    expect(plan.items.map(i => i.id).sort()).toEqual(['claude:command:standup', 'claude:mcp:github', 'claude:rule:claude-claude', 'opencode:skill:notes', 'windsurf:rule:codeium-windsurf-memories-global_rules'])
    const result = applyImportPlan(plan, plan.items.map(i => i.id), ctx)
    expect(result.errors).toEqual([])
    expect(readFileSync(join(out, 'commands/standup.md'), 'utf-8')).toBe('Write my standup.\n')
    expect(existsSync(join(out, 'skills/notes/SKILL.md'))).toBe(true)
    expect(JSON.parse(readFileSync(join(out, 'mcp.json'), 'utf-8')).mcpServers.github.disabled).toBe(true)
    expect(existsSync(join(project, '.nexgile'))).toBe(false)
  })
})

describe('/migrate-to-skills plans', () => {
  it('turns auto and manual rules and commands into skills; always rules never, file rules only with --include-glob', () => {
    const root = tempProject({
      '.nexgile/steering/api-style.md': '---\ninclusion: auto\ndescription: REST API conventions\n---\nPlural names.\n',
      '.nexgile/steering/release.md': '---\ninclusion: manual\ndescription: Release steps\n---\nTag it.\n',
      '.nexgile/steering/always.md': '---\ninclusion: always\n---\nAlways on.\n',
      '.nexgile/steering/tsx.md': '---\ninclusion: fileMatch\nfileMatchPattern: "src/**/*.tsx"\n---\nUse hooks.\n',
      '.nexgile/commands/deploy-notes.md': '---\ndescription: Draft deploy notes\nargument-hint: <version>\n---\nWrite notes for $ARGUMENTS\n',
      '.agents/skills/existing/SKILL.md': '---\nname: existing\n---\n',
      '.nexgile/commands/existing.md': 'x\n',
      '.cursor/rules/db.mdc': '---\ndescription: Database rules\nalwaysApply: false\n---\nUse migrations.\n',
    })
    const before = listAll(root)
    const plan = planSkillMigration(root)
    expect(plan.items.map(i => [i.id, i.status])).toEqual([
      ['rule:api-style', 'new'], ['rule:release', 'new'], ['command:deploy-notes', 'new'], ['command:existing', 'exists'], ['cursor:rule:db', 'new'],
    ])
    expect(listAll(root)).toEqual(before)
    expect(planSkillMigration(root, { includeGlob: true }).items.map(i => i.id)).toContain('rule:tsx')
    expect(planSkillMigration(root, { includeGlob: true }).items.find(i => i.id === 'rule:tsx')!.content).toContain('src/**/*.tsx')

    const kept = applySkillMigration(plan, ['rule:api-style', 'rule:release', 'command:deploy-notes', 'command:existing', 'cursor:rule:db'])
    expect(kept.written.map(w => w.id)).toEqual(['rule:api-style', 'rule:release', 'command:deploy-notes', 'cursor:rule:db'])
    expect(kept.errors.map(e => e.id)).toEqual(['command:existing'])
    const skill = (name: string) => readFileSync(join(root, `.agents/skills/${name}/SKILL.md`), 'utf-8')
    expect(skill('api-style')).toContain('description: REST API conventions')
    expect(skill('api-style')).not.toContain('disable-model-invocation')
    expect(skill('api-style')).toContain('Plural names.')
    expect(skill('release')).toContain('disable-model-invocation: true')
    expect(skill('deploy-notes')).toContain('disable-model-invocation: true')
    expect(skill('deploy-notes')).toContain('argument-hint: <version>')
    expect(skill('deploy-notes')).toContain('Write notes for $ARGUMENTS')
    // This app's auto rule turns manual (the model is not offered both); the other tool's file is not changed
    expect(readFileSync(join(root, '.nexgile/steering/api-style.md'), 'utf-8')).toContain('inclusion: manual')
    expect(kept.madeManual).toEqual([join(root, '.nexgile/steering/api-style.md')])
    expect(readFileSync(join(root, '.cursor/rules/db.mdc'), 'utf-8')).toContain('alwaysApply: false')
  })

  it('removes only this app\'s originals with --remove-originals', () => {
    const root = tempProject({
      '.nexgile/commands/deploy-notes.md': 'Write notes\n',
      '.claude/commands/other.md': 'Other\n',
    })
    const plan = planSkillMigration(root, { removeOriginals: true })
    const result = applySkillMigration(plan, plan.items.map(i => i.id))
    expect(result.removed).toEqual([join(root, '.nexgile/commands/deploy-notes.md')])
    expect(existsSync(join(root, '.claude/commands/other.md'))).toBe(true)
  })
})
