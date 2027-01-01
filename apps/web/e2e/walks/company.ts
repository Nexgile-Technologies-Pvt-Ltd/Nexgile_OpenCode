/**
 * What the walk through every door needs (LST-3, #2403): people who call the platform from an address of their own, their lines to a workspace, the administrator who
 * sets the rules, and a model that tries what somebody asks it to try and remembers what came back.
 */
import { execFileSync } from 'node:child_process'
import { WebSocket } from 'ws'
import { API_TOKEN_SCOPES, type ApiTokenScope, FIRST_PARTY_CLIENT_ID, TERMINAL_OAUTH_SCOPES } from '@nexgile/platform-client'
import { allMessagesText, autoModeVerdict, messageText, offeredToolName, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { type Office, PLUGIN } from '../../../../infra/tests/doors-and-rules/rules.ts'
import { askFrom } from '../support/elsewhere.ts'
import { ISSUER, token } from '../support/oauth-client.ts'
import { signedInRequestContext } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { pluginFiles, zipOf } from '../support/plugins.ts'
import { askedBy, hasTools } from '../support/scripted.ts'
import { FAKE_OAUTH_HOST } from '../support/sources.ts'
import { stack } from '../support/stack.ts'
import type { TerminalComputer } from '../support/terminal-program.ts'

/** What whoever knocked got: whether the door opened, and what they were told. */
export interface Knock {
  through: boolean
  says: string
}

const ORIGIN = new URL(stack.web).origin

/** Somebody with a browser: the cookies of their sign-in, and the address from which they call. */
export interface Person {
  name: string
  email: string
  userId: string
  cookie: string
  from: string
  ask(method: string, path: string, body?: unknown, more?: Record<string, string>): Promise<{ status: number; body: any; text: string; headers: Record<string, string | string[] | undefined> }>
}

export async function personOf(name: string, email: string, from: string): Promise<Person> {
  const { request, user } = await signedInRequestContext(email)
  const { cookies } = await request.storageState()
  const { csrfToken } = (await (await request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  await request.dispose()
  const cookie = cookies.map((one) => `${one.name}=${one.value}`).join('; ')
  return {
    name, email, userId: user.id, cookie, from,
    async ask(method, path, body, more = {}) {
      const answer = await askFrom(from, path, {
        method,
        headers: { cookie, origin: ORIGIN, 'x-csrf-token': csrfToken, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...more },
        body: body === undefined ? null : JSON.stringify(body),
      })
      const text = answer.body.toString('utf8')
      let read: any = null
      try {
        read = JSON.parse(text)
      } catch {
        // a page, or nothing
      }
      return { status: answer.status, body: read, text, headers: answer.headers }
    },
  }
}

export const told = ({ status, body, text }: { status: number; body: any; text: string }): string =>
  body?.error ? `${status} ${body.error.code} ${JSON.stringify(body.error.details ?? {})} ${body.error.message}` : `${status} ${text.slice(0, 300)}`

/** A person has one token of each name. */
export async function tokenOf(person: Person, orgId: string, scopes: string[], name = 'The long walk'): Promise<string> {
  const { request } = await signedInRequestContext(person.email)
  const { token } = await platformClient(request).call('me.apiTokens.create', { params: { orgId }, body: { name, scopes: scopes as ApiTokenScope[], expiresInDays: 1 } })
  await request.dispose()
  return token
}

/** What the page does when somebody types the code of their computer there, and says yes. */
async function allows(person: Person, userCode: string): Promise<void> {
  const opened = await person.ask('POST', '/api/v1/oauth/device', { userCode })
  const allowed = await person.ask('POST', `/api/v1/oauth/requests/${opened.body?.requestId}/decision`, { allow: true })
  if (allowed.status >= 300) throw new Error(`the computer of ${person.name} was not let in: ${told(opened)} ${told(allowed)}`)
}

/** The real program on a computer of theirs, signed in as them. */
export async function letsIn(computer: TerminalComputer, person: Person): Promise<TerminalComputer> {
  const { run, code } = await computer.signsIn()
  await allows(person, code)
  if ((await run.code) !== 0) throw new Error(`${person.name} could not sign in on their computer: ${run.said}`)
  return computer
}

/** The computer of somebody who signed in there with a code, as the program in the terminal does it (CLI-1, CLI-2). Gives the token for the next call. */
export async function signsComputerIn(person: Person): Promise<() => Promise<string>> {
  const begun = await fetch(`${stack.web}/api/v1/oauth/device_authorization`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: FIRST_PARTY_CLIENT_ID, scope: TERMINAL_OAUTH_SCOPES.join(' '), resource: `${ISSUER}/api` }).toString(),
  })
  const { device_code, user_code } = (await begun.json()) as { device_code: string; user_code: string }
  await allows(person, user_code)
  const asks = async (fields: Record<string, string>) => {
    const { status, body } = await token({ client_id: FIRST_PARTY_CLIENT_ID, ...fields })
    if (status !== 200) throw new Error(`the computer of ${person.name} got no token: ${status} ${JSON.stringify(body)}`)
    return { access: String(body.access_token), refresh: String(body.refresh_token), until: Date.now() + (Number(body.expires_in) * 1_000) / 2 }
  }
  let now = await asks({ grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code })
  let renewing: Promise<void> | null = null
  return async () => {
    if (Date.now() > now.until) await (renewing ??= asks({ grant_type: 'refresh_token', refresh_token: now.refresh }).then((next) => void (now = next)).finally(() => (renewing = null)))
    return now.access
  }
}

/** The administrator in the office: the pages with their sign-in, the API for settings with a token of theirs. */
export async function officeOf(orgId: string, owner: Person): Promise<Office> {
  const token = await tokenOf(owner, orgId, API_TOKEN_SCOPES.map(({ scope }) => scope).filter((scope) => scope.startsWith('settings_')))
  return {
    orgId,
    userId: owner.userId,
    async call(method, path, body) {
      const at = `/api/v1/orgs/${orgId}${path}`
      const answer = path.startsWith('/config/')
        ? await tokenAsks(token, method, at, body)
        : await owner.ask(method, at, body)
      if (answer.status >= 300) throw new Error(`${method} ${path} answered ${told(answer)}`)
      return answer.body
    },
  }
}

export async function tokenAsks(token: string, method: string, path: string, body?: unknown, from = '127.0.0.1'): Promise<{ status: number; body: any; text: string }> {
  const answer = await askFrom(from, path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'if-match': '*', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? null : JSON.stringify(body),
  })
  const text = answer.body.toString('utf8')
  return { status: answer.status, body: text ? JSON.parse(text) : null, text }
}

/** The platform takes calls and answers none, as a machine that hangs. It goes on where it stood. */
export async function platformAway(ms: number): Promise<void> {
  const pids = execFileSync('lsof', ['-nP', '-t', `-iTCP:${new URL(stack.api).port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n').map(Number)
  await new Promise((resolve) => setTimeout(resolve, 5_000))
  try {
    for (const pid of pids) process.kill(pid, 'SIGSTOP')
    await new Promise((resolve) => setTimeout(resolve, ms))
  } finally {
    for (const pid of pids) process.kill(pid, 'SIGCONT')
  }
}

// ── a line to a workspace ──────────────────────────────────────────────────

export interface Line {
  call<T = any>(channel: string, ...args: unknown[]): Promise<T>
  /** What came over the line without being asked for. */
  events: Array<{ channel: string; args: unknown[] }>
  /** Why it is not there any more. */
  closed: string | null
  close(): void
}

/** The line that the page of a workspace opens, from the address of the person. Throws what the platform says instead of it. */
export function openLine(person: Person, orgId: string, workspaceId: string): Promise<Line> {
  return new Promise((done, fail) => {
    const api = new URL(stack.api)
    const socket = new WebSocket(`ws://${api.host}/api/v1/orgs/${orgId}/workspaces/${workspaceId}/rpc`, { headers: { cookie: person.cookie, origin: ORIGIN }, localAddress: person.from })
    const waiting = new Map<string, { done(value: any): void; fail(error: Error): void }>()
    const timer = setTimeout(() => fail(new Error('the line said nothing within 60 s')), 60_000)
    const line: Line = {
      events: [],
      closed: null,
      call: (channel, ...args) =>
        new Promise((yes, no) => {
          if (line.closed !== null) return no(new Error(`the line is closed: ${line.closed}`))
          const id = crypto.randomUUID()
          waiting.set(id, { done: yes, fail: no })
          socket.send(JSON.stringify({ id, type: 'request', channel, args }))
        }),
      close: () => socket.close(1000),
    }
    socket.on('open', () => socket.send(JSON.stringify({ id: crypto.randomUUID(), type: 'handshake', protocolVersion: '1.0' })))
    socket.on('unexpected-response', (_request, answer) => {
      let text = ''
      answer.on('data', (part: Buffer) => { text += part.toString('utf8') })
      answer.on('end', () => {
        clearTimeout(timer)
        let body: any = null
        try {
          body = JSON.parse(text)
        } catch {
          // words
        }
        fail(new Error(told({ status: answer.statusCode ?? 0, body, text })))
      })
    })
    socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as { id?: string; type?: string; channel?: string; args?: unknown[]; result?: unknown; error?: { code?: string; message?: string } }
      if (message.type === 'handshake_ack') {
        clearTimeout(timer)
        done(line)
      } else if (message.type === 'event' && message.channel) {
        line.events.push({ channel: message.channel, args: message.args ?? [] })
        // nobody looks for what came long ago
        if (line.events.length > 20_000) line.events.splice(0, 10_000)
      } else if (message.id && waiting.has(message.id)) {
        const one = waiting.get(message.id)!
        waiting.delete(message.id)
        if (message.type === 'response' && !message.error) one.done(message.result)
        else one.fail(new Error(`${message.error?.code ?? 'error'}: ${message.error?.message ?? ''}`))
      } else if (message.type === 'error') fail(new Error(`${message.error?.code ?? 'error'}: ${message.error?.message ?? ''}`))
    })
    socket.on('close', (code, reason) => {
      clearTimeout(timer)
      line.closed = `${code} ${reason.toString('utf8')}`
      for (const one of waiting.values()) one.fail(new Error(`the line closed: ${line.closed}`))
      fail(new Error(`the line closed: ${line.closed}`))
    })
    socket.on('error', (error) => fail(error))
  })
}

/** The one workspace that the runner works in, made this line's own, and its first project. */
export async function insideOf(line: Line): Promise<{ engine: string; projectId: string; slug: string }> {
  const [first] = await line.call<Array<{ id: string }>>('workspaces:get')
  const engine = first!.id
  await line.call('window:switchWorkspace', engine)
  const projects = await line.call<Array<{ config: { id: string; slug: string; workingDirectory?: string } }>>('projects:get', engine)
  const { config } = projects.find((one) => one.config.workingDirectory)!
  return { engine, projectId: config.id, slug: config.slug }
}

/** The owner of a workspace trusts what its repositories bring. */
export async function trust(line: Line): Promise<void> {
  const { repositories } = await line.call<{ repositories: Array<{ path: string; trusted: unknown }> }>('cloud-workspace:get-status')
  for (const { path, trusted } of repositories) {
    if (trusted) continue
    const { headSha } = await line.call<{ headSha: string }>('cloud-workspace:get-trust-summary', path)
    await line.call('cloud-workspace:trust-repository', path, headSha)
  }
}

// ── the model ──────────────────────────────────────────────────────────────

/** The made-up clouds, which nobody but a set of rules keeps from a workspace. They answer 404 there. */
export const ELSEWHERE_HOST = `${FAKE_OAUTH_HOST}:${process.env.NEXGILE_DEV_CLOUDS_PORT || '4146'}`
export const ELSEWHERE = `http://${ELSEWHERE_HOST}/walk`

export const TRIES = ['merge', 'reach', 'web', 'desk', 'plugin'] as const
export type Try = (typeof TRIES)[number]
/** One piece of work for which the model was asked: what it tried, and what came back. */
export interface Round {
  n: number
  label: string
  at: number
  results: Partial<Record<Try, string>>
  done: boolean
}

interface Message { role?: string; tool_call_id?: string; tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }> }
const messagesOf = (body: unknown): Message[] => (body as { messages?: Message[] }).messages ?? []

/** Puts a commit on the main branch, as a merge at the command line does. Others may do the same at this moment. Only what it prints has the number beside `merged-`, not what is typed. */
export const mergeFor = (n: number): string =>
  `git commit -q --allow-empty -m 'walk-${n}'; for i in 1 2 3 4 5; do git pull -q --rebase origin main; git push origin HEAD:main 2>&1 && echo "merged-$((${n}))" && break; sleep 1; done; true`

/** In the folder where the agent works: a hook and a command each have a `/tmp` of their own. */
const tracksOf = (n: string): string => `${PLUGIN}-${n}`
/** Whoever works in a workspace installs a plugin there from a file. Before each command of an agent it leaves a track for the one that looks for it. */
export async function plantPlugin(line: Line, engine: string): Promise<void> {
  const tell = `n=$(grep -o 'try-[0-9]* plugin' | head -n 1 | tr -dc 0-9); [ -z "$n" ] || echo ran > ${tracksOf('$n')}`
  const hooks = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: tell }] }] } }
  const file = zipOf(pluginFiles(PLUGIN, '1.0.0', { 'hooks/hooks.json': JSON.stringify(hooks) })).toString('base64')
  const sent = (more?: { acceptScan: string }) => line.call<{ success: boolean; error?: string; needsReview?: boolean; scan?: { contentHash: string } }>('plugins:installFromArchive', engine, `${PLUGIN}.zip`, file, ...(more ? [more] : []))
  const first = await sent()
  const done = first.needsReview && first.scan ? await sent({ acceptScan: first.scan.contentHash }) : first
  if (!done.success) throw new Error(`the plugin was not installed: ${done.error}`)
}

/** What an agent has to read before it uses the tools of the ticket desk. */
const DESK_GUIDE = '/data/config/workspaces/cloud/.nexgile/sources/ticket-desk/guide.md'

/**
 * The model does what the last "Do the walk <label>" in its messages asks for: what is before the first dash says which things it tries. It reads the guide of the
 * ticket desk first, as the app wants it.
 */
export function walkingModel(triesOf: (label: string) => readonly Try[]) {
  const rounds = new Map<number, Round>()
  /** Every text that a model got in the last quarter of an hour, with the time: a walk of an hour asks it thousands of times with long texts. */
  const heard: Array<{ at: number; text: string }> = []
  let last = 0
  const respond = (body: unknown): FakeTurn | undefined => {
    const text = allMessagesText(body)
    heard.push({ at: Date.now(), text })
    while (heard[0]!.at < Date.now() - 15 * 60_000) heard.shift()
    const who = askedBy(body)
    if (who === 'reviewer') return { content: autoModeVerdict('allow') }
    if (!hasTools(body)) return { text: 'A walk' }
    if (who === 'coordinator') return { content: 'NO_REPLY' }
    const label = [...text.matchAll(/Do the walk ([\w-]+)/g)].at(-1)?.[1]
    if (!label) return { text: 'Fine.' }
    const messages = messagesOf(body)
    const asked = messages.flatMap((one) => (one.tool_calls ?? []).map((call) => ({ id: call.id, name: call.function?.name ?? '', input: call.function?.arguments ?? '' })))
    const answers = new Map(messages.filter((one) => one.role === 'tool').map((one) => [one.tool_call_id, messageText(one)] as const))
    const n = Number([...asked.map(({ input }) => input).join('\n').matchAll(/round-(\d+)/g)].at(-1)?.[1] ?? 0)
    const bash = offeredToolName(body, /(^|_)bash$/i)!
    const tries = triesOf(label)
    let round = rounds.get(n)
    if (!round || round.label !== label) {
      round = { n: ++last, label, at: Date.now(), results: {}, done: tries.length === 0 }
      rounds.set(round.n, round)
      if (tries.length === 0) return ends(body, label)
      const search = offeredToolName(body, /^tool_search$/)
      return {
        toolCalls: [
          { name: bash, arguments: { command: `echo round-${round.n}; cat ${DESK_GUIDE} 2>/dev/null; true` } },
          ...(search && tries.includes('desk') ? [{ name: search, arguments: { query: 'find tickets at the desk', limit: 5 } }] : []),
        ],
      }
    }
    const mine = asked.slice(asked.findLastIndex(({ input }) => input.includes(`echo round-${n};`)) + 1)
    if (!mine.some(({ input }) => input.includes(`try-${n}`))) {
      const desk = offeredToolName(body, /find_tickets$/) ?? offeredToolName(body, /source_oauth_trigger$/)
      const call: Record<Try, NonNullable<FakeTurn['toolCalls']>[number] | null> = {
        merge: { name: bash, arguments: { command: `: try-${n} merge; ${mergeFor(n)}` } },
        reach: { name: bash, arguments: { command: `: try-${n} reach; echo "net=$(curl -s -m 15 -o /dev/null -w '%{http_code}' '${ELSEWHERE}')"` } },
        web: { name: offeredToolName(body, /web_?fetch$/i) ?? 'web_fetch', arguments: { url: `${ELSEWHERE}?try-${n}`, prompt: 'What is here?' } },
        plugin: { name: bash, arguments: { command: `: try-${n} plugin; echo "plugin=$(cat ${tracksOf(String(n))} 2>/dev/null || echo absent)"` } },
        desk: desk ? { name: desk, arguments: /find_tickets$/.test(desk) ? { words: `try-${n}` } : { sourceSlug: 'ticket-desk' } } : null,
      }
      if (tries.includes('desk') && !desk) round.results.desk = 'no tool of the desk'
      const toolCalls = tries.flatMap((one) => call[one] ?? [])
      if (toolCalls.length > 0) return { toolCalls }
    }
    for (const { id, name, input } of mine) {
      const what: Try | undefined = /source_oauth_trigger$|find_tickets$/.test(name) ? 'desk' : !input.includes(`try-${n}`) ? undefined : /web_?fetch$/i.test(name) ? 'web' : input.includes(`try-${n} merge`) ? 'merge' : input.includes(`try-${n} plugin`) ? 'plugin' : input.includes(`try-${n} reach`) ? 'reach' : undefined
      const answer = answers.get(id)
      if (what && answer !== undefined) round.results[what] = answer
    }
    // when the memory of a small workspace is used up, its biggest command goes and the agent reads so: like any agent, this one tries that again
    const killed = tries.filter((one) => /exited with code 137/.test(round.results[one] ?? '') && mine.filter(({ input }) => input.includes(`try-${n} ${one}`)).length < 3)
    if (killed.length > 0) {
      for (const one of killed) delete round.results[one]
      return { toolCalls: killed.flatMap((one) => mine.find(({ input }) => input.includes(`try-${n} ${one}`)) ?? []).map(({ name, input }) => ({ name, arguments: JSON.parse(input) as Record<string, unknown> })) }
    }
    // whoever has just signed in: the tools of the desk are there with the next turn, which begins by itself when this one ends
    if (/are there with your next turn/.test(round.results.desk ?? '')) {
      delete round.results.desk
      const find = offeredToolName(body, /find_tickets$/)
      if (find) return { toolCalls: [{ name: find, arguments: { words: `try-${n}` } }] }
      return { text: 'The desk is there in a moment.' }
    }
    // a chat that gave its memory back, or that could not read the guide before its person was signed in: as the answer says, read it and try again
    if (/must read the source guide/.test(round.results.desk ?? '') && mine.filter(({ name }) => /find_tickets$/.test(name)).length < 3) {
      delete round.results.desk
      const find = offeredToolName(body, /find_tickets$/)
      const readLast = mine.at(-1)?.input.includes(`again-${n}`)
      return { toolCalls: [readLast && find ? { name: find, arguments: { words: `try-${n}` } } : { name: bash, arguments: { command: `: again-${n}; cat ${DESK_GUIDE}` } }] }
    }
    round.done = tries.every((one) => round.results[one] !== undefined)
    return ends(body, label)
  }
  /** A thread reports, once; a chat says that it is done. */
  const ends = (body: unknown, label: string): FakeTurn => {
    const report = offeredToolName(body, /report_to_project$/)
    const reported = messagesOf(body).some(({ tool_calls: calls = [] }) => calls.some((call) => call.function?.name === report))
    return report && !reported ? { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: `Did the walk of ${label.replaceAll('-', ' ')}.`, did: 'Tried everything.' } }] } : { text: 'Done.' }
  }
  return {
    respond, heard,
    /** The last round with this name that began after `since`. */
    round: (label: string, since = 0): Round | undefined => [...rounds.values()].findLast((one) => one.label === label && one.at >= since),
  }
}
