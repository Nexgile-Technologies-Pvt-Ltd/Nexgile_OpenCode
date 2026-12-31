/**
 * One finding from its place in the list to its pull request, as a person does it with **Repair** (SCN-5): the thread starts, its owner trusts the repository
 * in the new workspace, the agent works, and what was measured before and after stands with the finding. What the agent asks to be allowed is allowed: the
 * programs are made up, and so is everything that it can reach. For `run.ts --repair=…`.
 */
import { execFileSync } from 'node:child_process'
import type { APIRequestContext } from '@playwright/test'
import { type CodeFindingRepair, isEndedCoworkThread, type PlatformClient } from '@nexgile/platform-client'

const WEB = `http://localhost:${process.env.NEXGILE_DEV_WEB_PORT || 5180}`
const LONGEST_MINUTES = 45

export interface RepairedWhere {
  api: PlatformClient
  request: APIRequestContext
  orgId: string
  /** The repository on this machine, as the fake GitHub holds it. */
  bare: string
}

/** One question to the runner of a workspace, over the connection that its page has. */
async function callRunner<T>({ request, orgId }: RepairedWhere, workspaceId: string, channel: string, args: unknown[] = []): Promise<T> {
  const { cookies } = await request.storageState()
  const ws = new WebSocket(`${WEB.replace(/^http/, 'ws')}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`, { headers: { origin: WEB, cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; ') } } as never)
  const id = crypto.randomUUID()
  try {
    return await new Promise<T>((resolve, reject) => {
      setTimeout(() => reject(new Error(`${channel}: no answer`)), 30_000)
      ws.onopen = () => ws.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' }))
      ws.onclose = () => reject(new Error(`${channel}: the line was closed`))
      ws.onmessage = ({ data }) => {
        const message = JSON.parse(String(data)) as { id?: string; type?: string; result?: T; error?: { message?: string } }
        if (message.type === 'handshake_ack') ws.send(JSON.stringify({ id, type: 'request', channel, args }))
        else if (message.error) reject(new Error(`${channel}: ${message.error.message}`))
        else if (message.id === id) resolve(message.result as T)
      }
    })
  } finally {
    ws.close()
  }
}

async function trust(where: RepairedWhere, workspaceId: string): Promise<void> {
  const { repositories } = await callRunner<{ repositories: Array<{ path: string; trusted: unknown }> }>(where, workspaceId, 'cloud-workspace:get-status')
  for (const { path, trusted } of repositories) {
    if (trusted) continue
    const { headSha } = await callRunner<{ headSha: string }>(where, workspaceId, 'cloud-workspace:get-trust-summary', [path])
    await callRunner(where, workspaceId, 'cloud-workspace:trust-repository', [path, headSha])
  }
}

/** Says yes to what the agent waits for, and gives back what that was. */
export async function allow(where: RepairedWhere, workspaceId: string): Promise<string[]> {
  const sessions = await callRunner<Array<{ id: string; pendingPermissions?: Array<{ requestId: string; command?: string; description?: string }> }>>(where, workspaceId, 'sessions:get', [workspaceId])
  const allowed: string[] = []
  for (const { id, pendingPermissions } of sessions) {
    for (const { requestId, command, description } of pendingPermissions ?? []) {
      await callRunner(where, workspaceId, 'sessions:respondToPermission', [id, requestId, true, false])
      allowed.push(`allowed: ${(command ?? description ?? '').replace(/\s+/g, ' ').slice(0, 200)}`)
    }
  }
  return allowed
}

const measuredOf = ({ measured }: CodeFindingRepair): string[] =>
  measured.map(({ moment, way, value, unit, of, by, passed, missing }) => {
    const number = value === null ? `no number (${missing ?? 'checks'})` : `${value} ${unit}${of ? `, ${of}` : ''}`
    return `${moment}: ${number}, by ${way}${by ? ` \`${by}\`` : ''}${passed === null ? '' : passed ? ', green' : ', NOT GREEN'}`
  })

/** The lines to show: how the thread ended, what was measured, and the change. */
export async function repair(where: RepairedWhere, findingId: string): Promise<string[]> {
  const { api, orgId, bare } = where
  const params = { orgId, findingId }
  const { version } = await api.call('security.findings.get', { params })
  await api.call('security.repairs.start', { params: { orgId }, body: { findings: [{ id: findingId, version }] } }, { idempotencyKey: crypto.randomUUID() })
  let isTrusted = false
  const allowed: string[] = []
  for (const started = performance.now(); ;) {
    await Bun.sleep(3_000)
    const now = (await api.call('security.findings.get', { params }).catch(() => null))?.repair
    const minutes = Math.round((performance.now() - started) / 6_000) / 10
    const thread = now?.thread
    if (thread?.state === 'needs_you' && allowed.length < 20) {
      const [workspaceId] = /(?<=\/w\/)[0-9a-f-]{36}/.exec(thread.link ?? '') ?? []
      if (!workspaceId) throw new Error(`the thread waits for a person and has no page: ${thread.link}`)
      if (!isTrusted) await trust(where, workspaceId)
      const more = isTrusted ? await allow(where, workspaceId).catch(() => []) : []
      allowed.push(...more)
      if (!isTrusted || more.length > 0) {
        isTrusted = true
        continue
      }
    }
    const isOver = thread && (isEndedCoworkThread(thread.state) || (thread.state === 'needs_you' && minutes > 5))
    if (!isOver && minutes < LONGEST_MINUTES) continue
    const lines = [`${thread?.state ?? 'no thread'} after ${minutes} minutes${thread?.error ? `, ${thread.error}` : ''}; ${now?.pullRequest ? `pull request ${now.pullRequest.number}` : 'no pull request'}`, ...allowed, ...(now ? measuredOf(now) : [])]
    if (!now?.pullRequest) return lines
    const git = (...args: string[]) => execFileSync('git', ['--git-dir', bare, ...args], { encoding: 'utf8' })
    // repairs of one program run one after the other, so the newest branch is the one of this one
    const branch = git('for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads').split('\n').find((ref) => ref && ref !== 'refs/heads/main')
    return branch ? [...lines, ...git('diff', '--stat', '--patch', `refs/heads/main...${branch}`).split('\n')] : lines
  }
}
