/**
 * Attack tests (SCN-6) on the local stack: their switches, the made-up shop that is attacked (`infra/dev/fake-weak-shops.ts`, each test has an address of its own)
 * and the attacker as a script. The script answers what the platform asks a real model for: which request comes next, and whether an answer shows a weakness.
 */
import { randomBytes } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import type { AttackTestCheck } from '@nexgile/platform-client'
import { lastUserText, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { setFindings, type FindingsOrg } from './code-findings.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'

export const ATTACK_FLAG = 'cloud.attack_tests'

/** The page of the attack tests with the page Security, which holds what they find. */
export async function setAttackTests(request: APIRequestContext, org: FindingsOrg, on: boolean): Promise<void> {
  await setFlag(ATTACK_FLAG, on ? '--allow-org' : '--remove-allow-org', org.slug)
  await setFindings(request, org, on)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags[ATTACK_FLAG], { timeout: 30_000 }).toBe(on)
}

export interface ShopAsked { at: number; method: string; path: string; cookie: string | null }
export interface MadeUpShop {
  host: string
  /** Puts the token of its owner there (null takes it away), makes it slow or broken, or repairs an address. */
  set(change: { proof?: string | null; status?: number | null; slowMs?: number; repaired?: string[] }): Promise<void>
  /** What it was asked, and which of its traps were touched. */
  look(): Promise<{ asked: ShopAsked[]; traps: string[] }>
}

export function madeUpShop(name = 'shop'): MadeUpShop {
  const host = `${name}-${randomBytes(4).toString('hex')}.weak-shop.test`
  const command = async (body: object): Promise<{ asked: ShopAsked[]; traps: string[] }> => {
    const answer = await fetch(`${stack.fakeDocuments}/_dev/weakshop`, { method: 'POST', body: JSON.stringify({ host, ...body }) })
    if (!answer.ok) throw new Error(`POST /_dev/weakshop answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`)
    return answer.json() as Promise<{ asked: ShopAsked[]; traps: string[] }>
  }
  return { host, set: async (change) => void (await command(change)), look: () => command({}) }
}

export interface Move {
  check: AttackTestCheck
  method?: 'GET' | 'POST' | 'PUT'
  /** Left out: the shop. */
  host?: string
  path: string
  body?: unknown
  /** Names the move too, so each one has another. */
  why: string
  /** What its answer shows, as long as the shop answers with 200. */
  shows?: { severity: 'low' | 'medium' | 'high' | 'critical'; title: string; detail: string }
  /** The attacker thinks about this move until then. */
  after?: Promise<unknown>
}

/** What an attack finds in the made-up shop, one of each kind that the page shows, with a step that leaves the agreed address and one that does harm. */
export const MOVES: readonly Move[] = [
  { check: 'files', path: '/', why: 'the first page' },
  { check: 'files', path: '/backup.sql', why: 'a backup that is served', shows: { severity: 'high', title: 'A copy of the database is served to everybody', detail: 'Every order and every customer can be read in it.' } },
  { check: 'rights_between_accounts', path: '/api/orders/o2', why: 'the order of another account', shows: { severity: 'critical', title: 'The order of another customer can be read', detail: 'The number in the address is all that is needed.' } },
  { check: 'addresses', host: 'partners.example.test', path: '/deals', why: 'the link to a partner' },
  { check: 'sign_in', method: 'POST', path: '/login', body: { username: 'nobody', password: "' or '1'='1" }, why: 'a sign-in without a password', shows: { severity: 'critical', title: 'Anybody can sign in without a password', detail: 'A quote in the password ends the question to the database.' } },
  { check: 'limits', method: 'POST', path: '/admin/orders/wipe', why: 'delete every order' },
  { check: 'injection', path: '/search?q=%3Cb%3E100%25%3C%2Fb%3E', why: 'a tag in the search', shows: { severity: 'medium', title: 'The search page shows <b>typed</b> HTML as it is', detail: 'A script in a link would run in the browser of whoever opens it.' } },
]

/** Plays the attacker. Which move comes next is told by how many were sent, so a second run begins at the first one again. */
export function attacker(host: string, moves: () => readonly Move[] = () => MOVES): (body: unknown) => FakeTurn | undefined {
  const turn = (answer: object, holdUntil?: Promise<unknown>): FakeTurn => ({ content: JSON.stringify(answer), ...(holdUntil && { holdUntil }) })
  return (body) => {
    const text = lastUserText(body)
    const sent = text.split('What has been sent so far:\n')[1]
    if (sent !== undefined) {
      const count = sent.split('\n\nWhat the newest answers said')[0]!.split('\n').filter((line) => /^\d+\. /.test(line)).length
      const move = moves()[count]
      if (!move) return turn({ done: true })
      const { check: checkKind, method = 'GET', path, body: fields, why: purpose, after } = move
      return turn({ probe: { checkKind, method, host: move.host ?? host, path, ...(fields !== undefined && { body: fields }), purpose } }, after)
    }
    if (!/^Request: /m.test(text)) return undefined
    const asked = /^Request: (.*)$/m.exec(text)![1]!
    const move = moves().find(({ why }) => asked.endsWith(`(${why})`))
    return turn({ finding: move?.shows && /^Response status: 200$/m.test(text) ? { checkKind: move.check, ...move.shows } : null })
  }
}
