/**
 * What every step of a run works with (MSR-2): the public API of the platform as one signed-in person, the money, and the
 * clock. Tests give made-up ones. Nothing here or in the steps knows a way around the API.
 */
import { createIdempotencyKey, ERROR_CODES, isErrorCode, isPlatformApiError, ROUTES, type PlatformClient } from '@nexgile/platform-client'
import { LAST_ERROR_KEYS } from '../../../apps/web/src/settings/ai-settings-org-model.ts'
import english from '../../../packages/shared/src/i18n/locales/en.json' with { type: 'json' }
import { clearRunLimit, readMeter, setRunLimit, type ModelTrouble } from '../../oss-harness/meter.ts'
import type { PartState } from './state.ts'

export type Api = Pick<PlatformClient, 'call' | 'download'>

/** The part ends here: by the budget, by a limit of the plan, or because a person pressed Ctrl+C. What was written stays. */
export class Stopped extends Error {}
/** The part cannot go on. The message is what a person would have read in the application, where there is one. */
export class Failed extends Error {}

export interface Money {
  /** Of the whole run, from its first part on */
  spentUsd(): number
  /** Why nothing more may be asked, or null */
  over(): string | null
  /** What the model answered instead of an answer, since this program began */
  trouble(): ModelTrouble[]
}

export interface World {
  api: Api
  orgId: string
  /** Who works */
  userId: string
  /** What is on for its organisation that not every customer has yet */
  switches: readonly string[]
  money: Money
  part: PartState
  /** Keeps `part`, so that a run that is killed now goes on from here */
  save(): void
  say(line: string): void
  sleep(ms: number): Promise<void>
  now(): number
  /** A person pressed Ctrl+C */
  isInterrupted(): boolean
}

const WORDS = english as Record<string, string>
/** The English sentence of the application. */
export const wordsOf = (key: string, values: Record<string, string | number> = {}): string =>
  (WORDS[key] ?? key).replace(/\{\{(\w+)[^}]*\}\}/g, (all, name: string) => String(values[name] ?? all))

/** What a person reads about a request that the platform refused. */
export function refusalOf(error: unknown): { code: string; what: string } {
  if (!isPlatformApiError(error)) return { code: 'internal', what: error instanceof Error ? error.message : String(error) }
  const sentence = isErrorCode(error.code) ? wordsOf(ERROR_CODES[error.code].i18nKey) : ''
  // a sentence with a gap says less than the platform's own message
  return { code: error.reason ?? error.code, what: sentence.includes('{{') || sentence === '' ? error.message : sentence }
}

const usd = (amount: number): string => `$${amount.toFixed(2)}`

/** The money as the recorder counts it. Until the program ends, the recorder refuses what could cost more than `budgetUsd`. */
export function recorderMoney(o: { dataDir: string; budgetUsd: number; spentBefore: number }): Money & { done(): void } {
  const first = readMeter(o.dataDir)
  if (!first) throw new Error('the recorder does not say what it spends')
  setRunLimit(o.dataDir, { pid: process.pid, upToUsd: first.spentUsd - o.spentBefore + o.budgetUsd })
  const now = () => readMeter(o.dataDir) ?? first
  const spentUsd = () => o.spentBefore + now().spentUsd - first.spentUsd
  const startedAt = new Date().toISOString()
  return {
    spentUsd,
    over() {
      const spent = spentUsd()
      if (spent >= o.budgetUsd) return `The budget of ${usd(o.budgetUsd)} is used up (${usd(spent)} spent)`
      return now().refused > first.refused ? `The budget of ${usd(o.budgetUsd)} has no room for another request (${usd(spent)} spent)` : null
    },
    trouble: () => now().trouble.filter((t) => t.at >= startedAt),
    done: () => clearRunLimit(o.dataDir),
  }
}

/** A runner tells the same mistake of a connection once in this time (`CONNECTION_ERROR_REPORT_GAP_MS`): from the second one on, look back. */
const SAID_ONCE_IN_MS = 10 * 60_000

/** The ends of an answer that a provider may be the reason of: what it said stands on the AI settings. */
export const maybeOfProvider = (code: string | null | undefined): boolean => code === 'turn_failed' || code === 'model_away'

/** The run's own limit refused a request. The application takes that for a bill that the provider wants to have paid first. */
export const RUN_BUDGET = 'run_budget'

/** What an owner reads in the AI settings about a provider that did not do what it should since `begun`: `billing_error` and its sentence. */
export async function modelProblem(w: Pick<World, 'api' | 'orgId' | 'money'>, begun: number): Promise<{ code: string; what: string } | null> {
  const { items } = await w.api.call('ai.connections.list', { params: { orgId: w.orgId } })
  const last = items.map((c) => c.lastError).find((e) => e && Date.parse(e.at) >= begun - SAID_ONCE_IN_MS)
  const over = last?.code === 'billing_error' ? w.money.over() : null
  if (over) return { code: RUN_BUDGET, what: over }
  return last ? { code: last.code, what: wordsOf(LAST_ERROR_KEYS[last.code]) } : null
}

/** Ends the part when the money is gone or a person wants to stop. */
export function goOn(w: Pick<World, 'money' | 'isInterrupted'>): void {
  if (w.isInterrupted()) throw new Stopped('Stopped by hand')
  const over = w.money.over()
  if (over) throw new Stopped(over)
}

const PATIENT_TRIES = 20

/**
 * The API for a program that works for an hour: it waits when it is asked to, and while the platform starts anew. Every
 * request that can carry a key carries one, so that nothing is done twice.
 */
export function patient(api: Api, sleep: World['sleep'], used?: Set<string>): Api {
  async function tried<T>(id: string, isSafe: boolean, go: () => Promise<T>): Promise<T> {
    used?.add(id)
    for (let tries = 1; ; tries++) {
      try {
        return await go()
      } catch (error) {
        if (!isPlatformApiError(error) || tries >= PATIENT_TRIES) throw error
        const isAway = error.code === 'network' || error.code === 'timeout' || error.code === 'unavailable' || error.status === 502 || error.status === 504
        if (error.code !== 'rate_limited' && !(isAway && isSafe)) throw error
        await sleep(Math.min(60, error.retryAfterSeconds ?? 5) * 1_000)
      }
    }
  }
  const call = (id: keyof typeof ROUTES, input: unknown, opts?: object) => {
    const route = ROUTES[id] as { method: string; idempotency?: string }
    const takesKey = route.idempotency === 'supported'
    const options = takesKey ? { idempotencyKey: createIdempotencyKey(), ...opts } : opts
    return tried(id, takesKey || route.method === 'GET' || route.method === 'PUT', () => (api.call as (...args: unknown[]) => Promise<unknown>)(id, input, options))
  }
  const download = (id: string, input: unknown, opts?: object) => tried(id, true, () => (api.download as (...args: unknown[]) => Promise<Response>)(id, input, opts))
  return { call: call as Api['call'], download: download as Api['download'] }
}
