/** SCN-7: what opens a pull request, or pushes to one, waits for the host; nothing else does. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { BackendConfig } from '../../backend/types.ts'
import { addTrustedFolder, removeTrustedFolder } from '../../../config/trusted-folders.ts'
import { cleanupModeState, initializeModeState } from '../../mode-manager.ts'
import { PiAgent } from '../../pi-agent.ts'
import type { PreToolUseCheckResult } from '../pre-tool-use.ts'
import { gatedCall, setPullRequestGate, throughPullRequestGate, type GatedCall } from '../pull-request-gate.ts'

afterEach(() => setPullRequestGate(null))

describe('which calls', () => {
  it.each([
    'gh pr create --fill', 'gh pr create --title "a" --body-file b.md', 'gh pr new', 'gh -R acme/shop pr create', 'gh pr ready 12', 'gh pr reopen 12', 'cd shop && gh pr create --fill',
    'git push -u origin HEAD && gh pr create --fill', 'bash -c "gh pr create"', 'GH_DEBUG=1 gh pr create', 'glab mr create --fill', 'glab mr new', 'az repos pr create --title a',
    'gh api repos/acme/shop/pulls -f title=a -f head=b -f base=main', `gh api graphql -f query='mutation { createPullRequest(input: {}) { clientMutationId } }'`,
    'curl -X POST https://git.example.test/api/v4/projects/7/merge_requests -d source_branch=a', 'curl https://api.bitbucket.org/2.0/repositories/a/b/pullrequests --json @pr.json',
  ])('opens: %s', (command) => expect(gatedCall('Bash', { command })).toEqual({ what: 'opens', command }))

  it.each(['git push', 'git push -u origin feature', 'git -C shop push --force-with-lease', 'cd a && git add -A && git commit -m x && git push', 'gh repo sync'])('pushes: %s', (command) =>
    expect(gatedCall('Bash', { command })?.what).toBe('pushes'))

  it.each([
    '', 'gh pr view 12', 'gh pr list', 'gh pr diff', 'gh pr checks 12', 'gh api repos/acme/shop/pulls/12', 'git status', 'git stash', 'git commit -m "gh pr create"', 'echo "gh pr create"', 'grep -rn "pr create" .', 'gh pr comment 12 --body create-it',
    'npm run push-notifications', 'bun test src/pr', 'git log --grep "git push"',
  ])('neither: %s', (command) => expect(gatedCall('Bash', { command })).toBeNull())

  it('a tool of a source that opens one', () => {
    for (const tool of ['mcp__github__create_pull_request', 'mcp__gitlab__create_merge_request', 'mcp__host__open-pr', 'mcp__a__github_submit_pull_request']) expect([tool, gatedCall(tool, {})?.what]).toEqual([tool, 'opens'])
    for (const tool of ['mcp__github__list_pull_requests', 'mcp__github__get_pull_request', 'create_pull_request', 'Read', 'mcp__a__create_issue', 'mcp__a__create_project']) expect([tool, gatedCall(tool, {})]).toEqual([tool, null])
  })
})

describe('the gate', () => {
  const allow: PreToolUseCheckResult = { type: 'allow' }
  const call = { toolName: 'Bash', input: { command: 'gh pr create --fill' }, sessionId: 's1', workingDirectory: '/work' }
  let asked: GatedCall[]
  beforeEach(() => { asked = [] })
  const answers = (reason?: string) => setPullRequestGate(async (c) => { asked.push(c); return reason })

  it('without a host the answer is the same one, at once', () => expect(throughPullRequestGate(allow, call)).toBe(allow))

  it('other calls wait for nothing', () => {
    answers('no')
    expect(throughPullRequestGate(allow, { ...call, input: { command: 'ls' } })).toBe(allow)
    expect(throughPullRequestGate(allow, { ...call, workingDirectory: undefined })).toBe(allow)
    expect(asked).toEqual([])
  })

  it('a refusal takes the place of the answer; without one the answer stays, a question to a person too', async () => {
    answers('Write it anew.')
    expect(await throughPullRequestGate(allow, call)).toEqual({ type: 'block', reason: 'Write it anew.' })
    expect(asked).toEqual([{ sessionId: 's1', workingDirectory: '/work', what: 'opens', command: 'gh pr create --fill' }])
    answers()
    expect(await throughPullRequestGate(allow, call)).toBe(allow)
    const prompt = { type: 'prompt', promptType: 'bash', description: 'gh pr create' } as unknown as PreToolUseCheckResult
    expect(await throughPullRequestGate(prompt, call)).toBe(prompt)
  })

  it('what is refused already is not looked at', () => {
    answers()
    const block: PreToolUseCheckResult = { type: 'block', reason: 'Explore' }
    expect(throughPullRequestGate(block, call)).toBe(block)
    expect(asked).toEqual([])
  })

  it('reads the command as the checks before changed it', async () => {
    answers()
    await throughPullRequestGate({ type: 'modify', input: { command: 'rtk git push && gh pr create' } } as PreToolUseCheckResult, { ...call, input: { command: 'ls' } })
    expect(asked[0]!.command).toBe('rtk git push && gh pr create')
  })
})

describe('every agent goes through it', () => {
  it('each file that runs the checks before a tool asks the gate after them', () => {
    const files = (folder: string): string[] => readdirSync(folder).flatMap((name) => {
      const path = join(folder, name)
      return statSync(path).isDirectory() ? (name === '__tests__' ? [] : files(path)) : name.endsWith('.ts') ? [path] : []
    })
    const callers = files(join(import.meta.dir, '../..')).map((path) => path.replaceAll('\\', '/')).filter((path) => /^(?!export function| \*).*\brunPreToolUseChecks\(/m.test(readFileSync(path, 'utf8')) && !/core\/(?:pre-tool-use|guarded-mode)\.ts$/.test(path))
    expect(callers.length).toBeGreaterThanOrEqual(3)
    for (const path of callers) expect([path, readFileSync(path, 'utf8').includes('throughPullRequestGate(')]).toEqual([path, true])
  })

  it('an agent whose command is refused reads why, and the command does not run', async () => {
    const id = 'gate-session'
    initializeModeState(id, 'allow-all')
    addTrustedFolder('/tmp/gate-work')
    try {
      const agent = new PiAgent({
        provider: 'pi', isHeadless: true, workspace: { id: 'ws', name: 'W', rootPath: '/tmp/gate-ws' },
        session: { id, workspaceRootPath: '/tmp/gate-ws', createdAt: 0, lastUsedAt: 0, workingDirectory: '/tmp/gate-work' },
      } as unknown as BackendConfig)
      const sent: Array<Record<string, unknown>> = []
      Object.assign(agent, { send: (message: Record<string, unknown>) => { sent.push(message) }, emitAutomationEvent: async () => {} })
      const ask = (requestId: string, command: string) => (agent as unknown as { handlePreToolUseRequest(r: unknown): Promise<void> }).handlePreToolUseRequest({ requestId, toolName: 'Bash', input: { command } })
      setPullRequestGate(async ({ workingDirectory }) => `Lines 3 to 20 are like a project (${workingDirectory}).`)
      await ask('1', 'gh pr create --fill')
      await ask('2', 'ls')
      setPullRequestGate(null)
      await ask('3', 'gh pr create --fill')
      const answer = (requestId: string) => sent.find((m) => m.type === 'pre_tool_use_response' && m.requestId === requestId)
      expect(answer('1')).toMatchObject({ action: 'block', reason: 'Lines 3 to 20 are like a project (/tmp/gate-work).' })
      expect([answer('2')!, answer('3')!].filter((a) => a.action === 'block')).toEqual([])
      expect(sent).toHaveLength(3)
    } finally {
      cleanupModeState(id)
      removeTrustedFolder('/tmp/gate-work')
    }
  })
})
