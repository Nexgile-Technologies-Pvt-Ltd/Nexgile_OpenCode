/** SCN-2: `security:surveyRepository`: a caller that waits too long is told so and finds the work again, an answer is kept for a while, and a failure is not. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { ReadCodeAnswer, SurveyAnswer } from '@nexgile/shared/security-scan/survey'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { spawnCodeIndexGit, type AgentJobCheckoutDeps, type CodeIndexGit } from '../../services/code-index'
import type { HandlerDeps } from '../handler-deps'
import { jobsWithCheckout } from './agent-job-checkouts'
import { HANDLED_CHANNELS, registerRepositorySurveyHandlers, type RepositorySurveyOptions } from './repository-survey'

const WORKSPACE = 'ws-scn2-test'
const configFile = join(CONFIG_DIR, 'config.json')
let root: string
let clone: string

function git(cwd: string, ...args: string[]): void {
  const run = Bun.spawnSync(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd, stderr: 'pipe' })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
}
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'nx-survey-rpc-'))
  if (existsSync(configFile)) copyFileSync(configFile, join(root, 'config.json'))
  mkdirSync(CONFIG_DIR, { recursive: true })
  mkdirSync(join(root, 'ws'))
  writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE, name: WORKSPACE, rootPath: join(root, 'ws'), createdAt: 1 }], activeWorkspaceId: WORKSPACE, activeSessionId: null }))
  const [remote, work] = [join(root, 'remote.git'), join(root, 'work')]
  git(root, 'init', '--bare', '-q', '-b', 'main', remote)
  git(root, 'clone', '-q', remote, work)
  writeFileSync(join(work, 'a.ts'), "app.get('/a', read)\n")
  git(work, 'add', '-A')
  git(work, 'commit', '-q', '-m', 'first')
  git(work, 'push', '-q', 'origin', 'HEAD:refs/heads/main')
  clone = join(root, 'workspace', 'acme', 'shop')
  mkdirSync(dirname(clone), { recursive: true })
  git(root, 'clone', '-q', remote, clone)
})
afterAll(() => {
  if (existsSync(join(root, 'config.json'))) copyFileSync(join(root, 'config.json'), configFile)
  else rmSync(configFile, { force: true })
  rmSync(root, { recursive: true, force: true })
})

function world(options: RepositorySurveyOptions & { slowMs?: number; noCheckouts?: boolean } = {}) {
  let atOnce = 0
  let most = 0
  let surveys = 0
  const real = spawnCodeIndexGit()
  const slow: CodeIndexGit = async (args, o) => {
    if (!args.includes('ls-tree')) return real(args, o)
    surveys++
    most = Math.max(most, ++atOnce)
    await Bun.sleep(options.slowMs ?? 0)
    return real(args, o).finally(() => atOnce--)
  }
  const checkouts: AgentJobCheckoutDeps = { workspaceRoot: join(root, 'workspace'), repositories: () => [{ path: clone }], git: slow }
  const handlers = new Map<string, HandlerFn>()
  const logs: string[] = []
  const released: string[] = []
  const log = (line: string) => void logs.push(line)
  registerRepositorySurveyHandlers(
    { handle: (channel: string, handler: HandlerFn) => void handlers.set(channel, handler) } as unknown as RpcServer,
    { platform: { logger: { info: log, warn: log, error: log } }, codeReading: { openAt: async () => null, openOf: () => [], release: (s: string) => void released.push(s) } } as unknown as HandlerDeps,
    options.noCheckouts ? options : { ...options, checkouts },
  )
  const ask = (request: Record<string, unknown> = {}, workspace: unknown = WORKSPACE) =>
    handlers.get(RPC_CHANNELS.security.SURVEY_REPOSITORY)!({} as RequestContext, workspace, { jobId: 'job-1', repositoryPath: clone, ref: 'refs/heads/main', ...request }) as Promise<SurveyAnswer>
  const read = (request: Record<string, unknown> = {}, workspace: unknown = WORKSPACE) =>
    handlers.get(RPC_CHANNELS.security.READ_CODE)!({} as RequestContext, workspace, { repositoryPath: clone, ref: 'refs/heads/main', commit: head(), paths: ['a.ts'], ...request }) as Promise<ReadCodeAnswer>
  return { ask, read, logs, released, most: () => most, surveys: () => surveys }
}
const head = () => Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: join(root, 'work') }).stdout.toString().trim()

describe('security:surveyRepository', () => {
  it('has two channels', () => expect(HANDLED_CHANNELS).toEqual(['security:surveyRepository', 'security:readCode']))

  it('answers, and gives the same answer again without a second look', async () => {
    let at = 0
    const w = world({ now: () => at, keptMs: 1_000 })
    expect(await w.ask()).toMatchObject({ state: 'done', survey: { code: { files: 1 }, files: [{ path: 'a.ts', ways: [[1, 'http', 'GET /a']] }] } })
    expect([(await w.ask()).state, w.surveys()]).toEqual(['done', 1])
    at = 1_001
    expect([(await w.ask()).state, w.surveys()]).toEqual(['done', 2])
    expect(w.released).toEqual(['job:job-1', 'job:job-1'])
    expect(jobsWithCheckout.has('job-1')).toBe(false)
  })

  it('says that it still works, does it once, and one after the other', async () => {
    const w = world({ slowMs: 300, answerMs: 50 })
    expect(await Promise.all([w.ask(), w.ask(), w.ask({ jobId: 'job-2' })])).toEqual([{ state: 'working' }, { state: 'working' }, { state: 'working' }])
    expect(jobsWithCheckout.has('job-1')).toBe(true)
    let answer: SurveyAnswer = { state: 'working' }
    while (answer.state === 'working') answer = await w.ask({ jobId: 'job-2' })
    expect([answer.state, (await w.ask()).state, w.surveys(), w.most()]).toEqual(['done', 'done', 2, 1])
  })

  it('says what went wrong, and tries again when it is asked again', async () => {
    const w = world()
    for (let i = 0; i < 2; i++) expect(await w.ask({ ref: 'refs/heads/none' })).toEqual({ state: 'failed', error: 'ref_not_found' })
    expect(await world({ noCheckouts: true }).ask()).toEqual({ state: 'failed', error: 'ref_not_found' })
    // the log has the job and numbers, never a path or a name of the code
    expect(w.logs.join('\n')).toContain('job-1')
    expect(w.logs.join('\n')).not.toMatch(/a\.ts|acme/)
  })

  it('refuses another workspace and a request of another shape', async () => {
    const w = world()
    for (const workspace of ['other', null, 7]) await expect(w.ask({}, workspace)).rejects.toThrow('Workspace not found')
    const refused: Array<[Record<string, unknown>, string]> = [
      [{ jobId: '../x' }, 'jobId'], [{ repositoryPath: '' }, 'repositoryPath'], [{ ref: 7 }, 'ref'], [{ commit: 'main' }, 'commit'], [{ since: 'HEAD~1' }, 'since'], [{ more: 1 }, 'unknown field: more'],
    ]
    for (const [request, words] of refused) await expect(w.ask(request)).rejects.toThrow(words)
    expect(w.surveys()).toBe(0)
  })
})

describe('security:readCode', () => {
  it('gives the text of files at the commit that was asked for, whatever came after it', async () => {
    const old = head()
    writeFileSync(join(root, 'work', 'a.ts'), 'changed\n')
    writeFileSync(join(root, 'work', 'ü b.ts'), 'grün\n')
    writeFileSync(join(root, 'work', 'c.bin'), new Uint8Array([0, 1, 2]))
    git(join(root, 'work'), 'add', '-A')
    git(join(root, 'work'), 'commit', '-q', '-m', 'second')
    git(join(root, 'work'), 'push', '-q', 'origin', 'HEAD:refs/heads/main')
    const w = world()
    expect(await w.read({ commit: old })).toEqual({ state: 'done', files: [{ path: 'a.ts', text: "app.get('/a', read)\n" }] })
    expect(await w.read({ paths: ['a.ts', 'ü b.ts', 'c.bin', 'gone.ts', 'a.ts'] })).toEqual({
      state: 'done', files: [{ path: 'a.ts', text: 'changed\n' }, { path: 'ü b.ts', text: 'grün\n' }, { path: 'c.bin', why: 'no_text' }, { path: 'gone.ts', why: 'absent' }],
    })
  })

  it('reads nothing beside the commit: no file of the machine, no option of a program, no other commit', async () => {
    const w = world()
    writeFileSync(join(clone, 'local.txt'), 'only on the disk')
    const paths = ['../../../config.json', '/etc/passwd', 'local.txt', '.git/config', '--batch', ':(top)a.ts', 'HEAD:a.ts', 'a.ts\nHEAD:a.ts']
    const answer = await w.read({ paths })
    expect(answer).toEqual({ state: 'done', files: paths.map((path) => ({ path, why: 'absent' })) })
    expect(await w.read({ commit: 'f'.repeat(40) })).toMatchObject({ state: 'failed' })
    expect(await w.read({ repositoryPath: '/etc' })).toMatchObject({ state: 'failed' })
  })

  it('refuses another workspace and a request of another shape', async () => {
    const w = world()
    await expect(w.read({}, 'other')).rejects.toThrow('Workspace not found')
    const refused: Array<[Record<string, unknown>, string]> = [
      [{ commit: undefined }, 'one commit'], [{ since: 'a'.repeat(40) }, 'one commit'], [{ paths: [] }, '1 to 60'], [{ paths: Array(61).fill('a.ts') }, '1 to 60'], [{ paths: [7] }, 'a path must be'], [{ paths: [''] }, 'a path must be'], [{ paths: ['x\0y'] }, 'a path must be'],
    ]
    for (const [request, words] of refused) await expect(w.read(request)).rejects.toThrow(words)
  })
})
