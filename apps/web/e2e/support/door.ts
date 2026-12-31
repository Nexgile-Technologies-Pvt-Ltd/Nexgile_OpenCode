/**
 * DOR-1: a door from outside, as the doors of the platform use `src/cowork/threads` (apps/platform-api/test/fixtures/outside-door.ts), and the
 * model that plays its thread. One program for each worker, because it is a second copy of platform-api; it ends with the tests.
 */
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import type { CoworkThread, CoworkThreadDoor } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, lastMessageRole, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { expect, type TestOrg } from './fixtures.ts'
import { oneProgram } from './one-program.ts'
import { REPO_ROOT } from './people.ts'
import { askedBy, SHOW_BRANCH } from './scripted.ts'

export interface Outsider {
  orgId: string
  userId: string
  door: CoworkThreadDoor
  fromName?: string
  fromUrl?: string
  isService?: boolean
  workspaces?: string[]
}

export interface Refused {
  refused: { code: string; status: number; message: string; details?: unknown }
}

export interface StartedOutside {
  thread: CoworkThread
  created: boolean
  workspace: { id: string; name: string; choice: string; others: Array<{ id: string; name: string }> }
}

export interface OutsideState { state: string; at: string; code?: string | null }

let program: ReturnType<typeof oneProgram> | undefined

async function ask<T>(verb: string, asked: { caller: Outsider; threadId?: string; input?: object }): Promise<T | Refused> {
  program ??= oneProgram('bun', ['--env-file=../../infra/.env.local', 'test/fixtures/outside-door.ts'], {
    cwd: join(REPO_ROOT, 'apps', 'platform-api'),
    env: { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT, DATABASE_POOL_MAX: process.env.DATABASE_POOL_MAX ?? '4' },
  })
  return JSON.parse(await program([verb, JSON.stringify(asked)])) as T | Refused
}

function given<T>(answer: T | Refused): T {
  if (answer && typeof answer === 'object' && 'refused' in answer) throw new Error(`refused: ${JSON.stringify(answer.refused)}`)
  return answer as T
}

/** The door of `caller`: each call throws what it is refused, and `…Refused` answers the refusal. */
export function doorOf(caller: Outsider) {
  return {
    start: async (input: object) => given(await ask<StartedOutside>('start', { caller, input })),
    /** Whether the switch stands for the caller in this copy, which hears of a change a moment after it. The switch is asked before the words are read. */
    isOn: async () => (await ask<StartedOutside>('start', { caller, input: {} }) as Refused).refused.code !== 'feature_disabled',
    startRefused: async (input: object) => (await ask<StartedOutside>('start', { caller, input }) as Refused).refused,
    send: async (threadId: string, input: object) => given(await ask<{ thread: CoworkThread; message: { id: string; state: string }; created: boolean }>('send', { caller, threadId, input })),
    sendRefused: async (threadId: string, input: object) => (await ask<object>('send', { caller, threadId, input }) as Refused).refused,
    stop: async (threadId: string) => given(await ask<{ thread: CoworkThread; stopped: boolean }>('stop', { caller, threadId })),
    read: async (threadId: string) => given(await ask<CoworkThread>('read', { caller, threadId })),
    readRefused: async (threadId: string) => (await ask<CoworkThread>('read', { caller, threadId }) as Refused).refused,
    states: async (threadId: string) => given(await ask<OutsideState[]>('states', { caller, threadId })),
    list: async (input: object = {}) => given(await ask<{ threads: CoworkThread[]; next: string | null }>('list', { caller, input })),
  }
}

/** The owner of a test's organisation, coming through a door. */
export const ownersDoor = (org: TestOrg, more: Partial<Outsider> = {}) => doorOf({ orgId: org.id, userId: org.owner.userId, door: 'api', fromName: 'build', ...more })

/** Turns `cloud.start_outside` on or off for the organisation, and waits until the door has heard it. */
export async function turnDoors(org: TestOrg, on: boolean): Promise<void> {
  await setFlag('cloud.start_outside', ...(on ? ['--enabled', 'true', '--allow-org', org.slug] : ['--deny-org', org.slug]))
  await expect.poll(() => ownersDoor(org).isOn(), { timeout: 30_000, message: `cloud.start_outside is ${on ? 'on' : 'off'}` }).toBe(on)
}

export const bash = (body: unknown, command: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /(^|_)bash$/)!, arguments: { command } }] })
export const report = (body: unknown, summary: string): FakeTurn => ({ toolCalls: [{ name: offeredToolName(body, /report_to_project$/)!, arguments: { outcome: 'finished', summary, did: summary } }] })
/** The shell call that writes one more line into notes.txt and commits it, after `before`. */
export const note = (text: string, before = '') => `${before}printf '%s\\n' '${text}' >> notes.txt && git add notes.txt && git commit -qm 'Note: ${text}' && ${SHOW_BRANCH}`

/** A model that plays a thread: `step` gets the request, how many of its calls have an answer, and all its text. A report ends the turn. */
export const plays = (step: (body: unknown, done: number, text: string) => FakeTurn | undefined) => (body: unknown): FakeTurn | undefined => {
  const who = askedBy(body)
  if (who === 'reviewer') return { content: autoModeVerdict('allow') }
  if (who === 'coordinator') return { content: 'NO_REPLY' }
  if (who !== 'thread') return undefined
  const results = toolResultTexts(body)
  if (lastMessageRole(body) === 'tool' && results.at(-1)?.startsWith('Report recorded')) return { content: 'Done.' }
  return step(body, results.length, allMessagesText(body)) ?? { content: 'Done.' }
}

/** The workspace's runner container. */
export const containerOf = (workspaceId: string): string => spawnSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`], { encoding: 'utf8' }).stdout.trim().split('\n')[0]!

export function inContainer(workspaceId: string, script: string): string {
  const ran = spawnSync('docker', ['exec', '-u', '10001', containerOf(workspaceId), 'sh', '-c', script], { encoding: 'utf8', timeout: 30_000 })
  if (ran.status !== 0) throw new Error(`docker exec answered ${ran.status}: ${ran.stderr.slice(0, 300)}`)
  return ran.stdout
}

/** The subjects of a branch's commits that main does not have, the oldest first, from the workspace's own checkouts. */
export const commitsOf = (workspaceId: string, branch: string): string[] =>
  inContainer(workspaceId, `for g in $(find /data -maxdepth 7 -name .git -type d 2>/dev/null); do git -c safe.directory='*' -C "$(dirname "$g")" log --reverse --format=%s 'origin/main..${branch}' 2>/dev/null && break; done; true`).split('\n').filter(Boolean)
