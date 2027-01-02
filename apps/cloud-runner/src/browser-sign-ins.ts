/**
 * SHW-9 (#2347): the runner's connection to the sign-ins of the browser that hold for the whole organisation (`@nexgile/platform-client`
 * internal/browser-sign-ins.ts; docs/cloud/browser-sign-ins.md). What is done with them in a browser stands in browser-host `shared-sign-ins.ts`.
 *
 * - **The heartbeat says when.** `browserSignInsVersion` is there while the organisation has it switched on, and another one whenever a sign-in
 *   changed: then the runner asks which of those that its browsers have still hold, and takes the others out. While the platform does not answer,
 *   the browsers keep what they have, and the next heartbeat asks again.
 * - **What a profile on disk has** is written down beside it, by the numbers of the sign-ins and without any value (`browser-sign-ins.json`), so that
 *   one that ended while the runner was stopped goes out as well.
 *
 * Cookies, passwords and codes are only in the calls: no log line and no file of this module has one.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { browserAddress } from '@nexgile/platform-client/browser-address'
import {
  BROWSER_SIGN_INS_ROUTE,
  RUNNER_BROWSER_SIGN_INS_LIMITS,
  RunnerSharedAccount,
  RunnerSignInAnswer,
  RunnerSignInKept,
  RunnerSignInOffered,
  RunnerSignInsEnded,
} from '@nexgile/platform-client/internal'
import type { HeldSignIn, SharedSignInsPlatform } from '@nexgile/browser-host'
import { atomicWriteFileSync } from '@nexgile/shared/utils'
import { logEvent } from './log.ts'
import { PlatformApiError, type PlatformApi } from './platform-api.ts'

const FILE = 'browser-sign-ins.json'
const Held = z.array(z.object({ id: z.string(), version: z.number().int(), profile: z.string().nullable(), environment: z.string(), url: z.string(), sites: z.array(z.string()) }))

/** A person waits for the browser: what does not answer soon counts as none, and the page opens as it is. */
const TRIES = 3
const ANSWERS_WITHIN_MS = 8_000
const FIRST_WAIT_MS = 500
/** What was made is brought to the platform for so long: after that somebody else's turn began. */
const BRINGS_MS = RUNNER_BROWSER_SIGN_INS_LIMITS.turnSeconds * 1000

export interface BrowserSignInsOptions {
  configDir: string
  api: PlatformApi
  token: () => string
  /** The browsers of the workspace, once they are there. */
  browsers: () => { sharedSignInIds(): string[]; sharedSignInsEnded(ids: readonly string[]): Promise<void> } | null
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** For what a page waits for (default 8 s in all). */
  answersWithinMs?: number
}

export class BrowserSignIns implements SharedSignInsPlatform {
  private version: string | null = null
  /** The version for which the platform said which ones ended. */
  private checked: string | null = null
  private kept: HeldSignIn[]
  private checking: Promise<void> | null = null
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly o: BrowserSignInsOptions) {
    this.now = o.now ?? Date.now
    this.sleep = o.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
    this.kept = this.read()
  }

  isOn(): boolean {
    return this.version !== null
  }

  addressOf(url: string | undefined): string | null {
    return browserAddress(url)
  }

  /** Each answer of the platform's heartbeat. */
  async onHeartbeat(version: string | undefined): Promise<void> {
    const wasOn = this.isOn()
    this.version = version ?? null
    if (version === undefined) {
      this.checked = null
      // switched off: nobody has any more what is the organisation's
      const ids = this.o.browsers()?.sharedSignInIds() ?? []
      if (wasOn || ids.length > 0) await this.o.browsers()?.sharedSignInsEnded(ids)
      return
    }
    if (this.checked === version) return
    this.checking ??= this.check(version).finally(() => { this.checking = null })
    await this.checking
  }

  private async check(version: string): Promise<void> {
    const browsers = this.o.browsers()
    if (!browsers) return
    const ids = browsers.sharedSignInIds()
    for (let from = 0; from < ids.length; from += RUNNER_BROWSER_SIGN_INS_LIMITS.held) {
      const said = await this.call('held', { ids: ids.slice(from, from + RUNNER_BROWSER_SIGN_INS_LIMITS.held) }, RunnerSignInsEnded)
      if (!said) return
      if (said.ended.length > 0) {
        await browsers.sharedSignInsEnded(said.ended)
        logEvent('browser.shared_sign_ins', { result: 'ended', count: said.ended.length })
      }
    }
    this.checked = version
  }

  /** Null: the platform did not answer, or did not take it. */
  private async call<T>(what: string, body: unknown, schema: z.ZodType<T>, { until, signal }: { until?: number; signal?: AbortSignal } = {}): Promise<T | null> {
    for (let attempt = 1, wait = FIRST_WAIT_MS; ; attempt++, wait = Math.min(wait * 2, 5_000)) {
      try {
        return await this.o.api.call({ method: 'POST', route: `${BROWSER_SIGN_INS_ROUTE}/${what}`, token: this.o.token(), body, schema, ...(signal && { signal }) })
      } catch (error) {
        const status = error instanceof PlatformApiError ? error.status : null
        const passes = status === null || status === 401 || status === 429 || status >= 500
        const isLast = signal?.aborted || (until === undefined ? attempt === TRIES : this.now() + wait > until)
        if (passes && !isLast) {
          await this.sleep(wait)
          continue
        }
        logEvent('browser.shared_sign_ins', { result: 'not_answered', call: what, status: status ?? 0 }, 'warn')
        return null
      }
    }
  }

  /** A page waits for the answer. */
  private readonly soon = () => ({ signal: AbortSignal.timeout(this.o.answersWithinMs ?? ANSWERS_WITHIN_MS) })

  open: SharedSignInsPlatform['open'] = (asked) => this.call('open', asked, RunnerSignInAnswer, this.soon())

  renewed: SharedSignInsPlatform['renewed'] = (result) => this.call('renewed', result, RunnerSignInKept, { until: this.now() + BRINGS_MS })

  account: SharedSignInsPlatform['account'] = async (asked) => (await this.call('account', asked, RunnerSharedAccount, this.soon()))?.account ?? null

  offer: SharedSignInsPlatform['offer'] = async (asked) => {
    try {
      return await this.o.api.call({ method: 'POST', route: `${BROWSER_SIGN_INS_ROUTE}/offer`, token: this.o.token(), body: asked, schema: RunnerSignInOffered })
    } catch (error) {
      const said = error instanceof PlatformApiError && error.status !== null && error.status < 500 ? error.said : undefined
      return { refused: said ?? 'The platform does not answer now. Try again in a moment.' }
    }
  }

  // -- What the profiles on disk have ---------------------------------------

  readonly held: SharedSignInsPlatform['held'] = {
    list: () => this.kept,
    put: (held) => {
      this.kept = [...this.kept.filter((k) => !(k.profile === held.profile && k.environment === held.environment)), held]
      this.write()
    },
    drop: (profile, id) => {
      const left = this.kept.filter((k) => !(k.profile === profile && k.id === id))
      if (left.length === this.kept.length) return
      this.kept = left
      this.write()
    },
  }

  private read(): HeldSignIn[] {
    const file = join(this.o.configDir, FILE)
    if (!existsSync(file)) return []
    try {
      return Held.parse(JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      logEvent('browser.shared_sign_ins', { result: 'file_not_read' }, 'warn')
      return []
    }
  }

  private write(): void {
    try {
      atomicWriteFileSync(join(this.o.configDir, FILE), JSON.stringify(this.kept))
    } catch (error) {
      // a full disk: the browsers go on, and what is open is taken out all the same
      logEvent('browser.shared_sign_ins', { result: 'file_not_written', error: error instanceof Error ? error.name : 'error' }, 'warn')
    }
  }
}
