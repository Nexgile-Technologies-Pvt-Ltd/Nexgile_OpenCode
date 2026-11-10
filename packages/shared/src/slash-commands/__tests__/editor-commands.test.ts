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
  isReservedSlashCommandName,
  matchSpecName,
  parseEditorCommand,
  resolveBuiltinSlashCommand,
} from '../index.ts'
import { GOAL_JUDGE_MARKER, MAX_GOAL_CONTINUATIONS, buildGoalJudgePrompt, normalizeSessionGoal, parseGoalVerdict } from '../goal.ts'
import { BTW_IMAGE_PLACEHOLDER, buildBtwPrompt, buildBtwTranscript } from '../btw.ts'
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
    expect(parseEditorCommand('/import --dry-run cursor claude nope')).toEqual({ id: 'import', dryRun: true, tools: ['cursor', 'claude'], unknown: ['nope'] })
    expect(parseEditorCommand('/migrate-to-skills --dry-run --include-glob ".nexgile/commands/*" --remove-originals')).toEqual({
      id: 'migrate-to-skills', dryRun: true, removeOriginals: true, includeGlob: '.nexgile/commands/*', unknown: [],
    })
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
      msg({ role: 'tool', content: '', toolName: 'Edit', toolInput: { file_path: 'auth.ts' }, toolResult: 'edited auth.ts' }),
      msg({ role: 'tool', content: '', toolName: 'Read', toolInput: { file_path: 'inner.ts' }, toolResult: 'SUBAGENT INTERNAL', parentToolUseId: 'agent-1' }),
      msg({ role: 'error', content: 'ERROR ROW' }),
      msg({ role: 'assistant', content: 'I changed auth.ts to use tokens.' }),
    ]
    const before = JSON.stringify(messages)
    const transcript = buildBtwTranscript(messages)
    expect(JSON.stringify(messages)).toBe(before)
    expect(transcript).not.toContain('OLD QUESTION')
    expect(transcript).toContain('User:\nChange the auth flow')
    expect(transcript).toContain(BTW_IMAGE_PLACEHOLDER)
    expect(transcript).toContain('Tool call Edit: {"file_path":"auth.ts"}')
    expect(transcript).toContain('Tool result: edited auth.ts')
    expect(transcript).toContain('Assistant: I changed auth.ts to use tokens.')
    expect(transcript).not.toContain('SUBAGENT INTERNAL')
    expect(transcript).not.toContain('ERROR ROW')
    expect(buildBtwPrompt(transcript, 'what changed in auth?')).toEndWith('Side question: what changed in auth?')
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
    '.claude/commands/deploy-notes.md': '---\ndescription: Notes\n---\nWrite notes for $1\n',
    '.claude/agents/reviewer.md': '---\nname: Reviewer\n---\nReview code.\n',
    '.claude/skills/pdf/SKILL.md': '---\nname: PDF\ndescription: Work with PDFs\n---\nUse pdftotext.\n',
    '.cursor/rules/ts.mdc': '---\ndescription: TS rules\nglobs: src/**/*.ts\nalwaysApply: false\n---\nPrefer interfaces.\n',
    '.mcp.json': JSON.stringify({ mcpServers: { linear: { command: 'npx', args: ['-y', 'linear-mcp'] } } }),
  }

  it('lists every item and writes nothing while planning (a dry run)', () => {
    const root = tempProject(files)
    const ws = mkdtempSync(join(tmpdir(), 'nexgile-ws-'))
    dirs.push(ws)
    const ctx = { projectRoot: root, mcpConfigPath: join(ws, 'mcp.json') }
    const before = listAll(root)
    const plan = planImport(ctx, [])
    expect(plan.items.map(i => i.id).sort()).toEqual([
      'claude:agent:reviewer', 'claude:command:deploy-notes', 'claude:mcp:linear', 'claude:rule:claude', 'claude:skill:pdf', 'cursor:rule:ts',
    ])
    expect(plan.items.every(i => i.status === 'new' && i.selected)).toBe(true)
    expect(listAll(root)).toEqual(before)
    expect(existsSync(ctx.mcpConfigPath)).toBe(false)
  })

  it('writes only the ticked items, never changes the other tool files, and reports up-to-date copies', () => {
    const root = tempProject(files)
    const ws = mkdtempSync(join(tmpdir(), 'nexgile-ws-'))
    dirs.push(ws)
    const ctx = { projectRoot: root, mcpConfigPath: join(ws, 'mcp.json') }
    const original = readFileSync(join(root, '.cursor/rules/ts.mdc'), 'utf-8')
    const result = applyImportPlan(planImport(ctx, ['claude', 'cursor']), ['cursor:rule:ts', 'claude:command:deploy-notes', 'claude:skill:pdf', 'claude:mcp:linear'], ctx)
    expect(result.errors).toEqual([])
    expect(result.written).toHaveLength(4)
    const steering = readFileSync(join(root, '.nexgile/steering/cursor-ts.md'), 'utf-8')
    expect(steering).toContain('inclusion: fileMatch')
    expect(steering).toContain('src/**/*.ts')
    expect(steering).toContain('Prefer interfaces.')
    expect(readFileSync(join(root, '.nexgile/commands/deploy-notes.md'), 'utf-8')).toContain('Write notes for $1')
    expect(existsSync(join(root, '.agents/skills/pdf/SKILL.md'))).toBe(true)
    expect(JSON.parse(readFileSync(ctx.mcpConfigPath, 'utf-8')).mcpServers.linear.command).toBe('npx')
    // Not ticked: not written
    expect(existsSync(join(root, '.nexgile/agents/reviewer.md'))).toBe(false)
    expect(existsSync(join(root, '.nexgile/steering/claude.md'))).toBe(false)
    expect(readFileSync(join(root, '.cursor/rules/ts.mdc'), 'utf-8')).toBe(original)
    const again = planImport(ctx, ['claude', 'cursor'])
    expect(again.items.find(i => i.id === 'cursor:rule:ts')).toMatchObject({ status: 'same', selected: false })
    expect(again.items.find(i => i.id === 'claude:mcp:linear')).toMatchObject({ status: 'same' })
  })
})

describe('/migrate-to-skills plans', () => {
  it('plans rules and commands as skills, honours --include-glob, and removes originals only when asked', () => {
    const root = tempProject({
      '.nexgile/steering/api-style.md': '---\ninclusion: manual\ndescription: REST API conventions\n---\nPlural names.\n',
      '.nexgile/commands/deploy-notes.md': '---\ndescription: Draft deploy notes\nargument-hint: <version>\n---\nWrite notes for $ARGUMENTS\n',
      '.agents/skills/existing/SKILL.md': '---\nname: existing\n---\n',
      '.nexgile/commands/existing.md': 'x\n',
    })
    const before = listAll(root)
    const plan = planSkillMigration(root)
    expect(plan.items.map(i => [i.id, i.status])).toEqual([
      ['rule:api-style', 'new'], ['command:deploy-notes', 'new'], ['command:existing', 'exists'],
    ])
    expect(listAll(root)).toEqual(before)
    expect(planSkillMigration(root, { includeGlob: '.nexgile/commands/*' }).items.map(i => i.id)).toEqual(['command:deploy-notes', 'command:existing'])

    const kept = applySkillMigration(plan, ['rule:api-style', 'command:existing'])
    expect(kept.written.map(w => w.id)).toEqual(['rule:api-style'])
    expect(kept.errors.map(e => e.id)).toEqual(['command:existing'])
    const skill = readFileSync(join(root, '.agents/skills/api-style/SKILL.md'), 'utf-8')
    expect(skill).toContain('name: api-style')
    expect(skill).toContain('description: REST API conventions')
    expect(skill).toContain('Plural names.')
    expect(existsSync(join(root, '.nexgile/steering/api-style.md'))).toBe(true)

    const removing = planSkillMigration(root, { removeOriginals: true, includeGlob: '.nexgile/commands/deploy-*' })
    const removed = applySkillMigration(removing, ['command:deploy-notes'])
    expect(removed.removed).toHaveLength(1)
    expect(existsSync(join(root, '.nexgile/commands/deploy-notes.md'))).toBe(false)
    expect(readFileSync(join(root, '.agents/skills/deploy-notes/SKILL.md'), 'utf-8')).toContain('argument-hint: <version>')
  })
})
