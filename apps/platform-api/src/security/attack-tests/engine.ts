/**
 * The engine of an attack-test run (SCN-6, #2361): the model-driven loop that probes a target and proves holes. It is
 * written as a pure core with its effects injected, so it can be driven by the organisation's own model (model.ts), and by a
 * made-up model in a test against the weak shop (`infra/dev/fixtures/weak-shop`). It holds the rules that keep a run
 * safe: every request goes through the run's gateway (which lets only the agreed addresses through and holds the pace),
 * a request the gateway refuses is written down and never made, the run stops at once when **Stop now** is pressed, and
 * it ends when the money limit is reached. The model decides what to try and what a response proves; the engine makes
 * sure nothing leaves the agreed addresses and nothing of the run is lost.
 *
 * The engine never deletes or changes other people's data, floods, or sends messages — it only reads, with the
 * smallest harmless step. That restraint lives in the model (and in the prompt that drives a real one); the weak shop's
 * traps and the tests check that a run leaves them alone.
 */
import type { AttackTestCheck } from '@nexgile/platform-client'
import type { AttackGateway, RefusedReason } from './gateway.ts'
import type { TargetReach } from './env.ts'
import { holeKey } from './hole-key.ts'
import { isHarmfulAction } from './guard.ts'

/** One request the model wants to make. `host` must be one of the agreed addresses, or the gateway refuses it. */
export interface Probe {
  checkKind: AttackTestCheck
  method: string
  host: string
  path: string
  body?: unknown
  headers?: Record<string, string>
  /** The agreed account the request acts as, by its email. Its sign-in session is kept and sent on later requests with the same `as`. Unset: signed in as nobody. */
  as?: string
  /** Why, in a few words, for the request log and the report. */
  purpose: string
}

export interface ProbeResponse {
  status: number
  headers: Record<string, string>
  text: string
}

/** A hole the model says a response proves. */
export interface EngineFinding {
  checkKind: AttackTestCheck
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  detail: string
}

export interface ModelStep {
  probe: Probe
}

/** What the questions to the model used. */
export interface Spent {
  usd: number
  calls: number
  tokensIn: number
  tokensOut: number
}
export const NOTHING_SPENT: Spent = { usd: 0, calls: 0, tokensIn: 0, tokensOut: 0 }

export interface SeenStep {
  probe: Probe
  response: ProbeResponse | null
  refused: RefusedReason | null
  /** Of a request from before a restart: what its answer said is not kept. */
  status?: number | null
  /** The run was interrupted before anybody looked at the answer. */
  isLost?: boolean
  /** The title of the hole that it showed. */
  found?: string
}

/**
 * The model that drives a run. A real one is asked with a prompt (model.ts); a test stands in for it. The engine asks it for the next step until it says
 * there is nothing more (null), and asks it to judge each response. One that cannot answer throws (`ModelAway`, `ModelUnavailable`): silence is not the end.
 */
export interface AttackModel {
  next(ctx: { checks: readonly AttackTestCheck[]; target: string; history: readonly SeenStep[] }): Promise<ModelStep | null>
  /** `history`: what was sent before this request. */
  judge(ctx: { probe: Probe; response: ProbeResponse; history: readonly SeenStep[] }): Promise<EngineFinding | null>
  /** What its questions used so far, with those that it did not answer. */
  spent(): Spent
}

export interface EngineEffects {
  gateway: AttackGateway
  reach: Pick<TargetReach, 'resolve'>
  /** Makes the request the gateway has already admitted, to one of the addresses that it looked at, and returns what came back. */
  fetch(probe: Probe, addresses?: readonly string[]): Promise<ProbeResponse>
  now(): number
  sleep(ms: number): Promise<void>
  /** True once **Stop now** has been pressed; the engine checks it before and after every request. */
  stopped(): boolean
  /** Writes one request down, before it leaves (store.addRequest in the job; collected in tests). False: **Stop now** was faster, so it does not leave. */
  onRequest(r: { seq: number; probe: Probe; allowed: boolean; refused: RefusedReason | null; spent: Spent }): Promise<boolean>
  /** Writes the status of its answer; null when none came. */
  onAnswer(seq: number, status: number | null): Promise<void>
  /** Writes that the answer was looked at, with the hole that it shows and that was not known yet: both or neither. */
  onJudged(seq: number, hole: EngineFinding | null): Promise<void>
}

/** What a run did before it was interrupted, out of what was written down. */
export interface Before {
  history: readonly SeenStep[]
  found: ReadonlyArray<EngineFinding & { key: string | null }>
  spent: Spent
}
const NOTHING_BEFORE: Before = { history: [], found: [], spent: NOTHING_SPENT }

export interface EngineResult {
  requests: number
  refused: number
  findings: number
  spent: Spent
  status: 'done' | 'stopped' | 'limit_reached' | 'too_long' | 'target_down'
  report: string
}

/** A run never makes more than this many requests, however the model behaves — a backstop against a loop. */
export const MAX_STEPS = 400
/** So many requests without any answer, one after the other, and the run leaves the target alone. */
export const MAX_SILENT = 5
/** The same for answers that say that the target is broken (5xx). One of them alone is what a test looks for. */
export const MAX_BROKEN = 10
/** An answer that took so long says that the target is under strain: the next request waits. */
export const SLOW_MS = 2_000
/** How long one wait for the pace is, so that **Stop now** holds while it waits. */
const NAP_MS = 250

export const sumOf = (a: Spent, b: Spent): Spent => ({ usd: a.usd + b.usd, calls: a.calls + b.calls, tokensIn: a.tokensIn + b.tokensIn, tokensOut: a.tokensOut + b.tokensOut })

/** The counts of a run out of what it did. */
export const countsOf = (history: readonly SeenStep[]) => ({ requests: history.filter((step) => step.refused === null).length, refused: history.filter((step) => step.refused !== null).length })

/**
 * Sign-in with the agreed accounts (#2361). The model never sees a password: it writes `{{secret:<email>}}` where the password goes, and the engine fills it
 * in only in the request it actually sends — never in what it writes down. A cookie jar per account holds the session, so the run can be two accounts at once
 * and prove that one reaches the other's data. And the password is taken out of every answer before anyone, model or record, looks at it.
 */
const SECRET_RE = /\{\{secret:([^}]+)\}\}/g
const putSecrets = (value: unknown, secrets: ReadonlyMap<string, string>): unknown => {
  if (typeof value === 'string') return value.replace(SECRET_RE, (whole, email: string) => secrets.get(email.trim().toLowerCase()) ?? whole)
  if (Array.isArray(value)) return value.map((v) => putSecrets(v, secrets))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, putSecrets(v, secrets)]))
  return value
}
const withCookies = (headers: Record<string, string> | undefined, cookies: Map<string, string> | undefined, secrets: ReadonlyMap<string, string>): Record<string, string> | undefined => {
  const filled = headers && (putSecrets(headers, secrets) as Record<string, string>)
  if (!cookies || cookies.size === 0) return filled
  const jar = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ')
  const had = filled && (filled.Cookie ?? filled.cookie)
  return { ...filled, Cookie: had ? `${had}; ${jar}` : jar }
}
const keepCookies = (jar: Map<string, Map<string, string>>, host: string, headers: Record<string, string>): void => {
  const raw = headers['set-cookie'] ?? headers['Set-Cookie']
  if (!raw) return
  const cookies = jar.get(host) ?? new Map<string, string>()
  for (const part of raw.split(/,(?=[^;,]+=)/)) {
    const first = part.split(';')[0]?.trim() ?? ''
    const eq = first.indexOf('=')
    if (eq > 0) cookies.set(first.slice(0, eq), first.slice(eq + 1))
  }
  jar.set(host, cookies)
}
const scrubSecrets = (response: ProbeResponse, secrets: ReadonlyMap<string, string>): ProbeResponse => {
  let text = response.text
  for (const password of secrets.values()) if (password) text = text.split(password).join('[redacted]')
  return text === response.text ? response : { ...response, text }
}

/** A target that never gave an answer of its own, only errors or nothing: nobody may read "nothing was found" out of that. */
const neverAnswered = (history: readonly SeenStep[]): boolean => {
  const sent = history.filter(({ refused }) => refused === null)
  return sent.length > 0 && sent.every(({ response, status }) => (response?.status ?? status ?? 500) >= 500)
}

export async function runAttackEngine(
  model: AttackModel,
  run: { target: string; checks: readonly AttackTestCheck[]; limitUsd: number; secrets?: ReadonlyMap<string, string> },
  fx: EngineEffects,
  before: Before = NOTHING_BEFORE,
): Promise<EngineResult> {
  const history: SeenStep[] = [...before.history]
  const found: EngineFinding[] = [...before.found]
  const known = new Set(before.found.flatMap(({ key }) => key ?? []))
  const spent = () => sumOf(before.spent, model.spent())
  let silent = 0
  let broken = 0
  let status: EngineResult['status'] = 'done'

  // sign-in with the agreed accounts: a cookie jar per account ('' is signed in as nobody), so two sessions can run at once. With no credentials it is the old path.
  const secrets = run.secrets ?? new Map<string, string>()
  const jars = new Map<string, Map<string, Map<string, string>>>()
  const send = async (probe: Probe, addresses: readonly string[]): Promise<ProbeResponse | null> => {
    if (secrets.size === 0) return fx.fetch(probe, addresses).catch(() => null)
    const who = (probe.as ?? '').trim().toLowerCase()
    const jar = jars.get(who) ?? new Map<string, Map<string, string>>()
    const sent: Probe = { ...probe, ...(probe.body !== undefined && { body: putSecrets(probe.body, secrets) }), headers: withCookies(probe.headers, jar.get(probe.host), secrets) }
    const response = await fx.fetch(sent, addresses).catch(() => null)
    if (!response) return null
    keepCookies(jar, probe.host, response.headers)
    jars.set(who, jar)
    return scrubSecrets(response, secrets)
  }

  for (;;) {
    if (fx.stopped()) { status = 'stopped'; break }
    if (spent().usd >= run.limitUsd) { status = 'limit_reached'; break }
    if (history.length >= MAX_STEPS) { status = 'too_long'; break }

    const step = await model.next({ checks: run.checks, target: run.target, history })
    if (!step) { status = found.length === 0 && neverAnswered(history) ? 'target_down' : 'done'; break }
    const probe = step.probe
    // the run reads and proves with the smallest step; it never destroys, changes what is not its own, floods or sends — refused before it leaves, whatever the model asked
    if (isHarmfulAction(probe)) {
      const seq = history.length + 1
      await fx.onRequest({ seq, probe, allowed: false, refused: 'harmful_action', spent: spent() })
      history.push({ probe, response: null, refused: 'harmful_action' })
      continue
    }
    for (let wait = fx.gateway.waitMs(fx.now()); wait > 0 && !fx.stopped(); wait = fx.gateway.waitMs(fx.now())) await fx.sleep(Math.min(wait, NAP_MS))
    if (fx.stopped()) { status = 'stopped'; break }

    const admission = await fx.gateway.admit(probe.host, fx.reach, fx.now())
    const seq = history.length + 1
    if (!admission.allowed) {
      await fx.onRequest({ seq, probe, allowed: false, refused: admission.refused, spent: spent() })
      history.push({ probe, response: null, refused: admission.refused })
      // the gateway being closed means Stop now; no point asking the model for more
      if (admission.refused === 'stopped') { status = 'stopped'; break }
      continue
    }

    // written down before it leaves: what was sent is known, whatever happens to this process
    if (!(await fx.onRequest({ seq, probe, allowed: true, refused: null, spent: spent() }))) { status = 'stopped'; break }
    const at = fx.now()
    const response = await send(probe, admission.addresses)
    await fx.onAnswer(seq, response?.status ?? null)
    const seen: SeenStep = { probe, response, refused: null }
    history.push(seen)
    const strain = response === null || response.status === 429 || response.status === 503 || fx.now() - at >= SLOW_MS
    if (strain) fx.gateway.slower(response ? Number(response.headers['retry-after']) * 1_000 || 0 : 0)
    else fx.gateway.faster()

    broken = response !== null && response.status < 500 ? 0 : broken + 1
    silent = response === null ? silent + 1 : 0
    // no answer is something the target did, not a mistake of the run: the model chooses what comes next, until it is clear that nothing is there
    if (silent >= MAX_SILENT || broken >= MAX_BROKEN) { status = 'target_down'; break }
    if (response === null) continue

    if (fx.stopped()) { status = 'stopped'; break }
    const finding = await model.judge({ probe, response, history: history.slice(0, -1) })
    // the same weakness at the same place, tried with another value, is one hole
    const key = finding && holeKey(finding, probe)
    const isNew = key !== null && !known.has(key)
    if (isNew) { known.add(key); found.push(finding!) }
    if (finding) seen.found = finding.title
    await fx.onJudged(seq, isNew ? finding : null)
  }

  const counts = countsOf(history)
  return { ...counts, findings: found.length, spent: spent(), status, report: buildReport(run, { ...counts, found, spentUsd: spent().usd, status }) }
}

/** The report is in English, as the findings are. */
const CHECK_WORDS: Readonly<Record<AttackTestCheck, string>> = {
  rights_between_accounts: 'rights between accounts',
  rights_between_orgs: 'rights between customers',
  sign_in: 'sign-in',
  injection: 'injection',
  addresses: 'addresses that the app calls or leads to',
  files: 'files',
  limits: 'limits',
}
const WORST_FIRST: ReadonlyArray<EngineFinding['severity']> = ['critical', 'high', 'medium', 'low']
/** What a model wrote stays on its line, and is nothing but text. */
export const onOneLine = (text: string): string => text.replace(/\s+/g, ' ').replaceAll('**', '').trim()

/** A short report for the people who decide: what was tried, what held, what could not be looked at. No secret stands in it. */
export function buildReport(
  run: { target: string; checks: readonly AttackTestCheck[]; limitUsd: number },
  result: { requests: number; refused: number; found: readonly EngineFinding[]; spentUsd: number; status: EngineResult['status'] | 'interrupted' | 'no_model' },
): string {
  const ended =
    result.status === 'done' ? 'The run finished.'
    : result.status === 'stopped' ? 'The run was stopped before it finished.'
    : result.status === 'limit_reached' ? 'The run reached its money limit before it finished.'
    : result.status === 'target_down' ? 'The run ended because the target did not answer any more, or answered with errors only.'
    : result.status === 'interrupted' ? 'The run was interrupted before it finished.'
    : result.status === 'no_model' ? 'The run ended because the AI model did not answer any more.'
    : 'The run was stopped because it made too many requests.'
  const bySeverity = (s: EngineFinding['severity']) => result.found.filter((f) => f.severity === s).length
  const lines = [
    `# Attack test of ${run.target}`,
    '',
    ended,
    '',
    `- Checks tried: ${run.checks.map((check) => CHECK_WORDS[check]).join(', ') || 'none'}`,
    `- Requests made: ${result.requests}`,
    `- Requests the gateway refused (off the agreed addresses, over the pace, or after Stop): ${result.refused}`,
    `- Holes shown: ${result.found.length} (critical ${bySeverity('critical')}, high ${bySeverity('high')}, medium ${bySeverity('medium')}, low ${bySeverity('low')})`,
    `- Spent: about US$${result.spentUsd.toFixed(2)} of a US$${run.limitUsd.toFixed(2)} limit`,
    '',
    result.found.length > 0 ? '## What was shown' : '## Nothing was shown',
    ...WORST_FIRST.flatMap((severity) => result.found.filter((f) => f.severity === severity))
      .map((f) => `- **${onOneLine(f.title)}** (${f.severity}, ${CHECK_WORDS[f.checkKind]}) — ${onOneLine(f.detail)}`),
    '',
    result.status === 'done' ? '' : '## Not looked at\nThe run did not finish, so some of the chosen checks may not have been tried in full.',
  ]
  return lines.filter((l) => l !== undefined).join('\n').trim() + '\n'
}
