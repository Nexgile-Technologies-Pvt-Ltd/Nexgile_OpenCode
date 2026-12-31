/**
 * How the command signs in to a system (RDY-3). It asks for what the way needs. A secret is typed without being shown, lies in the memory of this program
 * alone, and is never an argument or a variable, where the history of the shell or the list of programs would show it.
 */
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { type Ask, NO_ACCOUNT } from '@nexgile/agent-connectors/proof'
import type { AppDescription } from '@nexgile/agent-connectors/schema'
import { fieldProblems, forServer, mailboxesOf, type SignInWay, unsaidFor, waysOf } from '@nexgile/agent-connectors/settings'
import { appSettingsProblem, openApp } from '../../packages/agent-runtime/src/connectors/app/index.ts'
import type { HttpConnection } from '../../packages/agent-runtime/src/connectors/http/way.ts'
import type { AppConsentSignIn } from '../../packages/agent-runtime/src/connectors/settings.ts'
import { askForTokens, type GivenTokens, TokenRefused } from '../../packages/agent-runtime/src/connectors/token-service.ts'
import type { JsonObject } from '../../packages/agent-runtime/src/contracts/index.ts'
import type { Fetch } from '../../packages/agent-runtime/src/http/index.ts'
import { CannotSignIn } from './cannot-sign-in.ts'
import { comeBack } from './come-back.ts'
import { alsoNamed } from './doors.ts'
import type { Terminal } from './terminal.ts'

/** The ways as somebody writes them behind `--with`. The bot of a channel signs in with a key like any other. */
export const WAYS = { none: 'none', key: 'key', browser: 'area', program: 'program', certificate: 'certificate', 'service-account': 'service_account' } as const satisfies Record<string, SignInWay>
export type WayName = keyof typeof WAYS
const WAY_WORDS: Readonly<Record<WayName, string>> = {
  none: NO_ACCOUNT,
  key: 'with a key',
  browser: 'on a page in the browser',
  program: 'as a program, with its secret',
  certificate: 'as a program, with a certificate',
  'service-account': 'with a service account',
}

export interface SignInWishes {
  app: AppDescription
  terminal: Terminal
  fetch: Fetch
  way?: WayName
  /** Where a made-up copy answers in place of the system. */
  madeUp?: string
  /** Where the service sends the browser back to. */
  redirect: string
  mailbox?: Ask
}
export interface SignedIn {
  /** Without the secret. */
  settings: JsonObject
  fields: Record<string, string>
  connectionOf(): Promise<HttpConnection>
  isProgram: boolean
  /** The mailbox in which a program works. */
  mailbox: string | null
  /** For the report: "with a key". */
  words: string
}

export const waysFor = (app: AppDescription): WayName[] => {
  const all: readonly SignInWay[] = waysOf(app)
  return (Object.keys(WAYS) as WayName[]).filter((name) => all.includes(WAYS[name]))
}

export async function signIn(wishes: SignInWishes): Promise<SignedIn> {
  const { app, terminal, madeUp } = wishes
  const name = await wayOf(wishes)
  const way = WAYS[name]
  const fields = await fieldsOf(wishes, way)
  const there = forServer(app, fields)
  const mailbox = way === 'service_account' || mailboxesOf(app, way) === 'needed' ? await asked(terminal, wishes.mailbox?.title.en ?? 'The address of the mailbox in which it may work', wishes.mailbox?.example ?? 'service-desk@example.com', /^[^\s@,]+@[^\s@,]+$/) : null
  const settingsOf = (sign: unknown): JsonObject => {
    const settings = { app: app.id, sign_in: sign, ...alsoNamed(app), ...(Object.keys(fields).length > 0 && { fields }), ...(madeUp !== undefined && { made_up: madeUp, per_second: 200 }) } as JsonObject
    const problem = appSettingsProblem(settings)
    if (problem !== null) throw new CannotSignIn(problem)
    return settings
  }
  const done = (sign: unknown, connection: (settings: JsonObject) => Pick<HttpConnection, 'secret' | 'renew'> | Promise<Pick<HttpConnection, 'secret' | 'renew'>>): SignedIn => {
    const settings = settingsOf(sign)
    return {
      settings, fields, mailbox, words: WAY_WORDS[name], isProgram: ['program', 'certificate', 'service_account'].includes(way),
      connectionOf: async () => ({ settings, ...(await connection(settings)) }),
    }
  }
  const actsFor = mailbox === null ? {} : { acts_for: [mailbox] }

  if (way === 'none') return done('none', () => ({ secret: null }))
  if (way === 'key') {
    const { title, from, as } = there.sign_in.key!
    terminal.say(`Make a key here, for an account that is there for tests: ${from}`)
    const key = await hidden(terminal, title.en)
    // some of its addresses take a signature with other words
    const signs = typeof as === 'object' && 'signs' in as ? as.signs : undefined
    const secret = signs === undefined ? key : JSON.stringify({ key, signing_key: await hidden(terminal, signs.title.en) })
    return done('key', () => ({ secret }))
  }
  if (way === 'service_account') {
    const { title, page } = there.sign_in.service_account!
    if (page !== undefined) terminal.say(`An administrator enters here what the account may do: ${page}`)
    const secret = await fileOf(terminal, title.en)
    return done({ service_account: actsFor }, () => ({ secret }))
  }
  terminal.say(`Register a program over there. An administrator does it here: ${there.rights_page}`)
  if (way === 'area') terminal.say(`It sends people back to this address: ${wishes.redirect}`)
  const client_id = await asked(terminal, 'The id of the program', 'the-id-of-your-program')
  if (way === 'program') {
    const secret = await hidden(terminal, 'The secret of the program')
    return done({ program: { client_id, ...actsFor } }, () => ({ secret }))
  }
  if (way === 'certificate') {
    const { account } = there.sign_in.certificate!
    const user = account && (await asked(terminal, account.title.en, account.example, account.pattern === undefined ? undefined : new RegExp(account.pattern)))
    const secret = await fileOf(terminal, 'The key of the program, with its certificate where the system wants one (PEM)')
    return done({ certificate: { client_id, ...(user !== undefined && { user }), ...actsFor } }, () => ({ secret }))
  }
  const sign = { area: { client_id } }
  const { sign_in } = openApp(settingsOf(sign))!
  const tokens = new Tokens((sign_in as { area: AppConsentSignIn }).area, app.name, wishes)
  await tokens.first()
  return done(sign, () => tokens.connection())
}

async function wayOf({ app, terminal, way }: SignInWishes): Promise<WayName> {
  const all = waysFor(app)
  if (way !== undefined) {
    if (!all.includes(way)) throw new CannotSignIn(`${app.name} has no such way to sign in. It has: ${all.join(', ')}.`)
    return way
  }
  if (all.length === 1) return all[0]!
  terminal.say(`How does the check sign in to ${app.name}?`)
  for (const [index, name] of all.entries()) terminal.say(`  ${index + 1}  ${WAY_WORDS[name]}`)
  for (;;) {
    const answer = await terminal.ask(`Its number, 1 to ${all.length}:`)
    const found = /^\d$/.test(answer) ? all[Number(answer) - 1] : all.find((name) => name === answer)
    if (found) return found
  }
}

async function fieldsOf({ app, terminal }: SignInWishes, way: SignInWay): Promise<Record<string, string>> {
  const fields: Record<string, string> = {}
  for (const [field, { title, example, optional }] of Object.entries(app.settings ?? {})) {
    for (;;) {
      // all actions are tried, also those at another interface of the vendor, whose address has this in it
      const isOfAddress = Object.keys(app.own_tokens ?? {}).some((name) => unsaidFor(app, name, {}).includes(field))
      const mayBeEmpty = !isOfAddress && !fieldProblems(app, fields, way).some((one) => one.field === field)
      const answer = await terminal.ask(`${title.en}, such as "${example}"${optional && mayBeEmpty ? ' (Enter: none)' : ''}:`)
      if (answer === '' && mayBeEmpty) break
      const problem = fieldProblems(app, { ...fields, [field]: answer }, way).find((one) => one.field === field)
      if (!problem) {
        fields[field] = answer
        break
      }
      terminal.say(`It ${problem.message}`)
    }
  }
  return fields
}

async function asked(terminal: Terminal, title: string, example: string, form = /^\S.*$/): Promise<string> {
  for (;;) {
    const answer = await terminal.ask(`${title}, such as "${example}":`)
    if (form.test(answer)) return answer
    terminal.say(`It looks like this: ${example}`)
  }
}
async function hidden(terminal: Terminal, title: string): Promise<string> {
  for (;;) {
    const answer = await terminal.ask(`${title} (what you type is not shown):`, { hidden: true })
    if (answer !== '') return answer
  }
}
const MOST_BYTES = 1_000_000
/** It has several lines, which nobody types. It is read once, and not copied to another place. */
async function fileOf(terminal: Terminal, title: string): Promise<string> {
  for (;;) {
    const path = await terminal.ask(`${title}. The path of its file:`)
    if (path === '') continue
    try {
      if (statSync(path).size > MOST_BYTES) throw new Error('it is too long for a key')
      const text = readFileSync(path, 'utf8').trim()
      if (text !== '') return text
      terminal.say('This file is empty.')
    } catch (error) {
      terminal.say(`This file cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

/** What somebody has agreed to on a page, for as long as this program runs. It is renewed before its end, and when the system takes it no more. */
class Tokens {
  private tokens: GivenTokens | null = null
  private secret = ''
  private renewing: Promise<string> | null = null
  /** Those for other interfaces of the vendor. */
  private readonly others = new Map<string, Promise<GivenTokens>>()

  constructor(
    private readonly signIn: AppConsentSignIn,
    private readonly system: string,
    private readonly wishes: SignInWishes,
  ) {}

  async first(): Promise<void> {
    const { terminal, redirect } = this.wishes
    this.secret = await hidden(terminal, 'The secret of the program')
    const [state, verifier] = [randomBytes(24).toString('base64url'), randomBytes(48).toString('base64url')]
    const code = await comeBack({ terminal, redirect, state, url: this.urlOf(state, createHash('sha256').update(verifier).digest('base64url')) })
    this.tokens = await this.asks({ grant_type: 'authorization_code', code, redirect_uri: redirect, ...(!this.signIn.knowsNoPkce && { code_verifier: verifier }), ...(this.hasOthers && this.signIn.scope !== undefined && { scope: this.signIn.scope }) })
  }
  async connection(): Promise<Pick<HttpConnection, 'secret' | 'renew' | 'tokenFor'>> {
    if (Date.now() >= this.tokens!.renewAt && this.tokens!.refresh !== null) await this.renewed().catch(() => {})
    return { secret: this.tokens!.access, ...(this.tokens!.refresh !== null && { renew: () => this.renewed(), tokenFor: (scope: string, refused: string | null) => this.otherFor(scope, refused) }) }
  }

  private get hasOthers(): boolean {
    return Object.keys(this.signIn.elsewhere?.asked ?? {}).length > 0
  }
  /** A token holds at one interface, and the next one is asked for with what renews the first. */
  private async otherFor(scope: string, refused: string | null): Promise<string> {
    const held = await this.others.get(scope)?.catch(() => null)
    if (held && held.access !== refused && Date.now() < held.renewAt) return held.access
    const asking = this.asks({ grant_type: 'refresh_token', refresh_token: this.tokens!.refresh!, scope: `offline_access ${scope}` })
    this.others.set(scope, asking)
    const given = await asking
    if (given.refresh !== null) this.tokens = { ...this.tokens!, refresh: given.refresh }
    return given.access
  }
  private renewed(): Promise<string> {
    this.renewing ??= this.asks({ grant_type: 'refresh_token', refresh_token: this.tokens!.refresh!, ...(this.hasOthers && this.signIn.scope !== undefined && { scope: this.signIn.scope }) })
      .then((given) => {
        this.tokens = { ...given, refresh: given.refresh ?? this.tokens!.refresh }
        return given.access
      })
      .finally(() => { this.renewing = null })
    return this.renewing
  }
  private urlOf(state: string, challenge: string): string {
    const { authorize_url, client_id, scope: own, audience, extra, knowsNoPkce, elsewhere } = this.signIn
    const scope = elsewhere ? [own, ...Object.values(elsewhere.asked)].filter(Boolean).join(' ') : own
    const url = new URL(authorize_url)
    const asks = { ...extra, response_type: 'code', client_id, redirect_uri: this.wishes.redirect, scope, audience, state, ...(!knowsNoPkce && { code_challenge: challenge, code_challenge_method: 'S256' }) }
    for (const [name, value] of Object.entries(asks)) if (value !== undefined) url.searchParams.set(name, value)
    return url.href
  }
  private async asks(grant: Record<string, string>): Promise<GivenTokens> {
    try {
      return await askForTokens({ settings: this.signIn, secret: this.secret, system: this.system }, grant, { fetch: this.wishes.fetch, now: () => new Date() })
    } catch (error) {
      if (error instanceof TokenRefused && grant.grant_type === 'authorization_code') throw new CannotSignIn(error.message)
      throw error
    }
  }
}
