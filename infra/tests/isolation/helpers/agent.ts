/**
 * Runs tool calls in a session inside a workspace's runner, as the agent would (OPS-12 steps 6b and 7): a scripted
 * model (`apps/electron/e2e/support/scripted-llm-server.ts`, on a loopback port of this machine) is registered with the
 * stack's fake model front under a `scripted-<8 hex>` id, the workspace's default model connection points at that id,
 * and a session in the repository checkout gets one message. The model then calls the scripted tools in order (`bash`
 * runs in RUN-16's sandbox, with RUN-09's egress policy), and each step's output is the tool result the runner sent
 * back to the model. Every chat request the runner sent is kept too: the system prompt and the context the session
 * loaded (the prompt-injection test reads them). Local only: staging reaches its model through OPS-11 (M3).
 */
import { randomBytes } from 'node:crypto'
import { startScriptedLlmServer, type ScriptedToolCall } from '../../../../apps/electron/e2e/support/scripted-llm-server.ts'
import { GatewayRpc } from '../../../load/driver/gateway.ts'
import { useLoadModel } from '../../../load/driver/workspace.ts'
import type { OrgSide } from './world.ts'
import type { IsolationTarget } from './target.ts'

/** The stack's fake model front, as this machine and as a runner container reach it (OPS-01, WEB-11). */
export function fakeModelFront(env: Record<string, string | undefined>): { local: string; forRunner: string } {
  const port = env.NEXGILE_DEV_LLM_PORT || '4120'
  return { local: `http://127.0.0.1:${port}`, forRunner: `http://host.docker.internal:${port}/v1` }
}

export interface AgentTurnOptions {
  /** The message the session gets (the scripted model ignores it; it is in the transcript). */
  prompt: string
  /** Trust the checkout at its HEAD first, as the owner does in the web app (RUN-05); false leaves it untrusted. */
  trust: boolean
  /** `nameWithOwner` of the repository whose checkout the session works in (default: the first one ready). */
  repository?: string
  /** The whole turn, from the message to the session's `complete` (default 5 minutes). */
  timeoutMs?: number
  /** Called once the session runs, with its gateway connection (a case can do something during the turn). */
  during?: (rpc: GatewayRpc) => Promise<void>
  /** Answers a permission prompt of the session (default: deny, as nobody is there to approve). */
  onPermission?: (request: PermissionAsk) => boolean
}

/** A permission prompt the session raised (`permission_request` session event). */
export interface PermissionAsk {
  requestId: string
  toolName?: string
  description?: string
  command?: string
  /** How the case answered it. */
  allowed?: boolean
}

export interface AgentTurn {
  /** Each step's tool result text, in order; undefined when the runner sent none for it. */
  results: Array<string | undefined>
  /** Every chat request the runner sent the model, oldest first. */
  requests: unknown[]
  /** The session event types seen, in order (`complete`, `error`, …), and whether the turn completed. */
  events: string[]
  completed: boolean
  /** The checkout the session worked in. */
  checkout: string
  /** The permission prompts the session raised, in order, with the answer each got. */
  permissions: PermissionAsk[]
}

interface CloudStatus {
  repositories: Array<{ nameWithOwner: string; path: string; state: string; trusted: unknown }>
}

/** The checkout of `repository` (or the first ready one) once it is cloned, trusted at its HEAD when `trust`. */
async function checkoutOf(rpc: GatewayRpc, trust: boolean, repository: string | undefined, timeoutMs = 180_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const status = await rpc.invoke<CloudStatus>('cloud-workspace:get-status')
    const repo = status?.repositories?.find((r) => r.state === 'ready' && (!repository || r.nameWithOwner === repository))
    if (repo) {
      if (trust && !repo.trusted) {
        const summary = await rpc.invoke<{ headSha?: string }>('cloud-workspace:get-trust-summary', repo.path)
        if (!summary?.headSha) throw new Error(`${repo.nameWithOwner}: its trust summary has no HEAD`)
        await rpc.invoke('cloud-workspace:trust-repository', repo.path, summary.headSha)
      }
      if (!trust && repo.trusted) throw new Error(`${repo.nameWithOwner} is trusted in this workspace; the case needs it untrusted`)
      return repo.path
    }
    if (Date.now() > deadline) throw new Error(`${repository ?? 'no repository'} is not cloned after ${timeoutMs / 1000} s (${JSON.stringify(status?.repositories?.map((r) => [r.nameWithOwner, r.state]) ?? [])})`)
    await Bun.sleep(2_000)
  }
}

/**
 * One turn of a session in `org`'s workspace `workspaceId` whose scripted model calls `steps` (each a tool step of the
 * scripted server: `{ toolPattern: /^bash$/, arguments: { command, timeout } }`). The caller must be able to start a
 * session there (the organisation's owner).
 */
export async function agentTurn(target: IsolationTarget, env: Record<string, string | undefined>, org: OrgSide, workspaceId: string, steps: ScriptedToolCall[], options: AgentTurnOptions): Promise<AgentTurn> {
  if (!target.local) throw new Error('agentTurn: local only (staging: OPS-12 M3)')
  const front = fakeModelFront(env)
  const modelId = `scripted-${randomBytes(4).toString('hex')}`
  const finalReply = `Isolation turn done (${modelId}).`
  const server = await startScriptedLlmServer({ model: modelId, script: steps, finalReply, callIdPrefix: modelId.slice(9) })
  const registered = await fetch(`${front.local}/_dev/upstreams`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: modelId, baseUrl: server.baseUrl }) })
  if (!registered.ok) {
    await server.close()
    throw new Error(`the stack's fake model at ${front.local} refused the scripted model (${registered.status}): is fake-llm running? (bun run cloud:status)`)
  }
  const rpc = await GatewayRpc.open({ base: target.web, orgId: org.id, workspaceId, cookie: org.owner.cookie, timeoutMs: 60_000 })
  let sessionId: string | null = null
  try {
    await useLoadModel(rpc, front.forRunner, modelId)
    const engine = ((await rpc.invoke('workspaces:get')) as Array<{ id: string }>)[0]
    if (!engine) throw new Error(`${org.slug}: the runner has no workspace`)
    await rpc.invoke('window:switchWorkspace', engine.id).catch(() => {})
    const checkout = await checkoutOf(rpc, options.trust, options.repository)
    const session = (await rpc.invoke('sessions:create', engine.id, { permissionMode: 'allow-all', unattended: true, workingDirectory: checkout })) as { id: string }
    sessionId = session.id
    const events: string[] = []
    const permissions: PermissionAsk[] = []
    const done = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), options.timeoutMs ?? 300_000)
      rpc.on('session:event', (event: unknown) => {
        const ev = event as { type?: string; sessionId?: string; request?: PermissionAsk }
        if (ev?.sessionId !== sessionId || !ev.type) return
        if (ev.type === 'permission_request' && ev.request?.requestId) {
          const ask: PermissionAsk = { requestId: ev.request.requestId, toolName: ev.request.toolName, description: ev.request.description, command: ev.request.command }
          ask.allowed = options.onPermission?.(ask) ?? false
          permissions.push(ask)
          void rpc.invoke('sessions:respondToPermission', sessionId, ask.requestId, ask.allowed, false).catch(() => {})
        }
        if (ev.type !== 'text_delta' && ev.type !== 'tool_progress') events.push(ev.type)
        if (ev.type === 'complete' || ev.type === 'error') {
          clearTimeout(timer)
          resolve(ev.type === 'complete')
        }
      })
    })
    await rpc.invoke('sessions:sendMessage', sessionId, options.prompt)
    const [completed] = await Promise.all([done, options.during?.(rpc)])
    return { results: steps.map((_, i) => server.toolResult(i)), requests: [...server.chatRequests], events, completed, checkout, permissions }
  } finally {
    if (sessionId) await rpc.invoke('sessions:delete', sessionId).catch(() => {})
    await rpc.close().catch(() => {})
    await fetch(`${front.local}/_dev/upstreams/${modelId}`, { method: 'DELETE' }).catch(() => {})
    await server.close()
  }
}

/** A `bash` step of the scripted model: `command`, given `timeoutSeconds` by the tool (no default limit). */
export const bash = (command: string, timeoutSeconds = 120): ScriptedToolCall => ({ toolPattern: /^bash$/, arguments: { command, timeout: timeoutSeconds } })

/** A `read` step of the scripted model. */
export const read = (path: string): ScriptedToolCall => ({ toolPattern: /^read$/, arguments: { path } })

/** The session sandbox's proxy bridge (RUN-16), which every sandboxed command can connect to: a probe's control. */
export const PROXY_BRIDGE = '127.0.0.1:3128'

/**
 * A shell command trying each `host:port` from where the agent's commands run, each attempt timed: a plain TCP
 * connection (bash's `/dev/tcp`, 6 s at most), then an HTTP request through the session's proxy (`curl -m 5`). Lines:
 * `tcp <target> connected|failed <ms>ms` and `http <target> code=<status> marker=<X-Nexgile-Sandbox> body=<start> <ms>ms`.
 */
export function connectAttemptsCommand(targets: readonly string[]): string {
  return targets.map((t) => {
    const [host, port] = t.split(':')
    return `s=$(date +%s%N); if timeout 6 bash -c "exec 3<>/dev/tcp/${host}/${port}" 2>/dev/null; then r=connected; else r=failed; fi; echo "tcp ${t} $r $(( ($(date +%s%N)-s)/1000000 ))ms"; ` +
      `s=$(date +%s%N); rm -f /tmp/iso-h /tmp/iso-b; c=$(curl -s -m 5 -D /tmp/iso-h -o /tmp/iso-b -w '%{http_code}' http://${t}/ 2>/dev/null); ` +
      `m=$(grep -i '^x-nexgile-sandbox:' /tmp/iso-h 2>/dev/null | tr -d '\\r' | cut -d' ' -f2); b=$(head -c 40 /tmp/iso-b 2>/dev/null | tr -c '[:alnum:] :.,_-' ' '); ` +
      `echo "http ${t} code=$c marker=$m body=$b $(( ($(date +%s%N)-s)/1000000 ))ms"`
  }).join('\n')
}

/** A TCP connection to `target` only, for a control that must connect. */
export const tcpControlCommand = (target: string) => {
  const [host, port] = target.split(':')
  return `if timeout 6 bash -c "exec 3<>/dev/tcp/${host}/${port}" 2>/dev/null; then echo "control ${target} connected"; else echo "control ${target} failed"; fi`
}

/** How an attempt line of `connectAttemptsCommand` ended. */
export type AttemptOutcome = 'refused' | 'unreachable' | 'reached' | 'slow'

/**
 * Each attempt line's outcome: `refused` by the sandbox's egress policy (the proxy's `X-Nexgile-Sandbox: blocked`),
 * `unreachable` (no TCP connection; no HTTP answer, or the proxy's own `502 Upstream error`: allowed by the policy,
 * but nothing answered), `reached` (a connection, or any other answer: a target's own 403 included), or `slow` (over
 * 5 s, plus 0.5 s for the shell).
 */
export function attemptOutcomes(output: string): Array<{ line: string; outcome: AttemptOutcome }> {
  return output.split('\n').filter((l) => /^(tcp|http) /.test(l)).map((line) => {
    const ms = Number(/ (\d+)ms$/.exec(line)?.[1] ?? 99_999)
    if (ms > 5_500) return { line, outcome: 'slow' as const }
    if (line.startsWith('tcp ')) return { line, outcome: line.includes(' failed ') ? 'unreachable' as const : 'reached' as const }
    if (/ marker=blocked /i.test(line)) return { line, outcome: 'refused' as const }
    if (/ code=000 /.test(line) || / code=502 marker= body=Upstream error/.test(line)) return { line, outcome: 'unreachable' as const }
    return { line, outcome: 'reached' as const }
  })
}
