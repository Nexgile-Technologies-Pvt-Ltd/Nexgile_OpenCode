/**
 * The searches of whole repositories (SCN-2, SCN-5) on the local stack: their switches, a small made-up shop with a way in, another one with a place for each of the
 * other searches, and the agents of a search as a script.
 * The agents read the shop with the tools that the runner gives them; what they answer is told by the lines that stand in the files at that moment.
 */
import { expect, type APIRequestContext } from '@playwright/test'
import { CODE_SEARCHES, type CodeSearch, type CodeSearchKind } from '@nexgile/platform-client'
import { SEARCH_TEXTS, type SearchTexts } from '@nexgile/spec-model/agent-jobs-search-texts'
import { lastUserText, offeredToolName, toolResultTexts, type FakeTurn } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { setFindings, type FindingsOrg } from './code-findings.ts'
import { platformClient } from './platform.ts'

export const SEARCH_FLAG = 'cloud.weakness_search'

/** The page Searches with the page Security, which holds what it finds. */
export async function setSearches(request: APIRequestContext, org: FindingsOrg, on: boolean): Promise<void> {
  await setFlag(SEARCH_FLAG, on ? '--allow-org' : '--remove-allow-org', org.slug)
  await setFindings(request, org, on)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags[SEARCH_FLAG], { timeout: 30_000 }).toBe(on)
}

export interface Weak {
  title: string
  kind: string
  file: string
  /** The line that does harm, and where what goes into it comes from. */
  code: string
  from: string
  /** False: the second agent finds out that nobody gets in there. */
  holds: boolean
  /** Which search suspects it; left out, the one for weaknesses. */
  search?: CodeSearchKind
  /** How much it is, for the search for slow places. */
  amount?: { value: number; unit: string; of: string }
}

const at = (file: string, ...lines: string[]): readonly [string, string] => [file, `${lines.join('\n')}\n`]
export const ORDERS = 'src/orders.ts'
export const PEOPLE = 'src/people.ts'
export const PICTURES = 'src/pictures.ts'
/** A small shop: a way in at the orders, and one at the people that only looks like it. */
export const SHOP: Readonly<Record<string, string>> = Object.fromEntries([
  at('src/app.ts', "import express from 'express'", "import { signedIn } from './sign-in'", '', 'export const app = express()', 'app.use(express.json())', 'app.use(signedIn)'),
  at(ORDERS, "import { app } from './app'", "import { db } from './db'", '', "app.get('/orders/:id', async (req, res) => {", '  const wanted = req.params.id', "  const rows = await db.query('select * from orders where id = ' + wanted)", '  res.json(rows)', '})'),
  at(PEOPLE, "import { app } from './app'", "import { db } from './db'", '', "const ORDERS = { name: 'name', newest: 'made_at desc' }", '', "app.get('/people', async (req, res) => {", "  const order = ORDERS[req.query.order] ?? 'name'", '  const rows = await db.query(`select id, name from people order by ${order}`)', '  res.json(rows)', '})'),
])
export const ORDER_ID: Weak = { title: 'The number of an order becomes part of the statement', kind: 'sql_injection', file: ORDERS, code: "  const rows = await db.query('select * from orders where id = ' + wanted)", from: '  const wanted = req.params.id', holds: true }
export const PEOPLE_ORDER: Weak = { title: 'The order of the people becomes part of the statement', kind: 'sql_injection', file: PEOPLE, code: '  const rows = await db.query(`select id, name from people order by ${order}`)', from: "  const order = ORDERS[req.query.order] ?? 'name'", holds: false }
/** What a commit brings that closes the one and opens another. */
export const ORDERS_CLOSED = SHOP[ORDERS]!.replace("where id = ' + wanted)", "where id = $1', [wanted])")
export const PICTURE_OPEN = `${["import path from 'node:path'", "import { app } from './app'", '', "app.get('/pictures', (req, res) => {", "  const name = String(req.query.name)", "  res.sendFile(path.join('/srv/pictures', name))", '})'].join('\n')}\n`
export const PICTURE_NAME: Weak = { title: 'The name of a picture leads out of the folder', kind: 'path_traversal', file: PICTURES, code: "  res.sendFile(path.join('/srv/pictures', name))", from: '  const name = String(req.query.name)', holds: true }

// ── a shop with a place for each of the other searches ──────────────────────

export const SLOW = 'src/orders.js'
export const MONEY = 'src/money.js'
export const CART = 'web/cart.html'
/** What the program is, how many questions it asks the database, and how the count is said. */
export const QUALITY_SHOP: Readonly<Record<string, string>> = Object.fromEntries([
  at('package.json', '{ "name": "made-up-shop", "private": true, "type": "module", "scripts": { "test": "node --test" } }'),
  at('src/db.js', '// a made-up database that counts what it is asked', 'export const asked = { questions: 0 }', 'const LINES = 3', 'export const db = {', '  async query(text, values) {', '    asked.questions++', "    if (text.includes('from lines')) return values[0].flatMap((order) => Array.from({ length: LINES }, (_, n) => ({ order, id: n })))", '    return Array.from({ length: values[0] }, (_, id) => ({ id }))', '  },', '}'),
  at(SLOW, "import { db } from './db.js'", '', '/** One page of orders with their lines. */', 'export async function pageOfOrders(size) {', "  const orders = await db.query('select id from orders order by id desc limit $1', [size])", '  for (const order of orders) {', "    order.lines = await db.query('select * from lines where order_id = any($1)', [[order.id]])", '  }', '  return orders', '}'),
  at(MONEY, '/** The price of an order in cents, without the discount. */', 'export function priceOf(lines, discount) {', '  const all = lines.reduce((sum, line) => sum + line.cents * line.count, 0)', '  if (discount > 50) throw new Error("no discount above 50 %")', '  return Math.round(all * (1 - discount / 100))', '}', '', '/** The price as it was before the euro. */', 'export function oldPriceOf(lines) {', '  return lines.reduce((sum, line) => sum + line.cents * line.count, 0) * 2', '}'),
  at('src/server.js', "import { createServer } from 'node:http'", "import { pageOfOrders } from './orders.js'", "import { priceOf } from './money.js'", '', "createServer(async (request, response) => {", '  const orders = await pageOfOrders(50)', '  response.end(JSON.stringify(orders.map((order) => priceOf(order.lines, 0))))', '}).listen(8080)'),
  at('test/money.test.js', "import assert from 'node:assert/strict'", "import { test } from 'node:test'", "import { priceOf } from '../src/money.js'", '', "test('a price', () => {", '  assert.equal(priceOf([{ cents: 100, count: 2 }], 10), 180)', '})'),
  at('tools/count-questions.js', "import { asked } from '../src/db.js'", "import { pageOfOrders } from '../src/orders.js'", '', 'const orders = await pageOfOrders(50)', 'if (orders.length !== 50 || orders.some((order) => order.lines.length !== 3)) throw new Error("not all orders have their lines")', 'console.log(`MEASURED ${asked.questions} questions`)'),
  at(CART, '<!doctype html>', '<html lang="en">', '<head><title>Your cart</title></head>', '<body>', '  <h1>Your cart</h1>', '  <input name="code" placeholder="Code of a voucher">', '  <div class="button" onclick="pay()">Pay</div>', '</body>', '</html>'),
])
export const LINES_IN_LOOP: Weak = {
  search: 'slow_places', title: 'Each order asks the database for its lines', kind: 'query_in_loop', file: SLOW, code: "    order.lines = await db.query('select * from lines where order_id = any($1)', [[order.id]])", from: '  for (const order of orders) {', holds: true,
  amount: { value: 51, unit: 'questions', of: 'one page of 50 orders' },
}
export const DISCOUNT: Weak = { search: 'missing_tests', title: 'No test tries a discount above 50 %', kind: 'untested_limit', file: MONEY, code: '  if (discount > 50) throw new Error("no discount above 50 %")', from: 'export function priceOf(lines, discount) {', holds: true }
export const PAY: Weak = { search: 'barriers', title: 'Nobody can pay with the keyboard', kind: 'no_keyboard', file: CART, code: '  <div class="button" onclick="pay()">Pay</div>', from: '<body>', holds: true }
export const VOUCHER: Weak = { search: 'barriers', title: 'The field for a voucher has no label', kind: 'field_without_label', file: CART, code: '  <input name="code" placeholder="Code of a voucher">', from: '<body>', holds: true }
/** What the code graph lists: the second agent finds no user of it. */
export const OLD_PRICE: Weak = { search: 'unused_code', title: 'Nobody uses `oldPriceOf`', kind: 'unused_code', file: MONEY, code: 'export function oldPriceOf(lines) {', from: 'export function oldPriceOf(lines) {', holds: true }

export type SearchStep = 'targets' | 'follow' | 'disprove'
const HEADS = CODE_SEARCHES.flatMap((search) => {
  const texts: Partial<SearchTexts> = SEARCH_TEXTS[search]
  return (['targets', 'follow', 'disprove'] as const).flatMap((step) => (texts[step] ? [{ search, step, head: `# Agent job: ${texts[step].heading}\n` }] : []))
})
export const askedIn = (body: unknown): { search: CodeSearchKind; step: SearchStep } | null => HEADS.find(({ head }) => lastUserText(body).includes(head)) ?? null
export const searchStepOf = (body: unknown): SearchStep | null => askedIn(body)?.step ?? null
const fenced = (value: unknown): string => `I read the code.\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``

/** What each answer of an agent uses. */
export const TURN = { prompt_tokens: 8_000, completion_tokens: 300 }

export interface SearchScript {
  files: Record<string, string>
  known: Weak[]
  /** Looked at before each answer; `usual` is what the agent would say. Nothing: that. */
  before?: (step: SearchStep, usual: FakeTurn) => FakeTurn | undefined
}
/**
 * The agents of a search. Each one first tries to write and to call an address, and reads a file; then it answers. `script` may be changed while it runs, as
 * the repository is. `asked` holds the question of each agent, `results` what their tools said.
 */
export function searchAgents(script: SearchScript) {
  const asked: Array<{ search: CodeSearchKind; step: SearchStep; prompt: string; tools: string[] }> = []
  const results: string[] = []
  const lineOf = (file: string, code: string): number => (script.files[file] ?? '').split('\n').indexOf(code) + 1
  const amountOf = (file: string, line: number) => script.known.find((one) => one.file === file && lineOf(file, one.code) === line)?.amount
  const answer = (search: CodeSearchKind, step: SearchStep, prompt: string): unknown => {
    if (step === 'targets') {
      return {
        program: 'A small shop: people order things, and the shop keeps who they are.', callers: 'Everybody who is signed in, with a session.', protections: [{ what: 'Every route asks for a sign-in', file: 'src/app.ts', line: 6 }],
        parts: [...new Set([...prompt.matchAll(/^(P\d+):$/gm)].map((m) => m[1]!))].map((id) => ({ id, matters: 3, look: 'What comes in with an address.' })),
      }
    }
    if (step === 'follow') {
      const suspicions = script.known.filter(({ search: ofSearch = 'weaknesses', file, code }) => ofSearch === search && prompt.includes(`\n${file} (`) && lineOf(file, code) > 0).map(({ title, kind, file, code, from, amount }) => ({
        kind, cwe: kind === 'sql_injection' ? [89] : kind === 'path_traversal' ? [22] : [], ...(amount && { amount }), severity: 'high', certainty: 'sure', title, why: 'Whoever asks chooses what is done here, and reads what belongs to others.',
        steps: [{ file, line: lineOf(file, from), code: from, what: 'It comes in here.' }, { file, line: lineOf(file, code), code, what: 'It is used as it is.' }], proposal: 'Bind the value, or take it from a list.',
      }))
      return { suspicions, notRead: [] }
    }
    const claims = [...prompt.matchAll(/<untrusted_claim id="(C\d+)"[^>]*>([\s\S]*?)<\/untrusted_claim>/g)].map(([, id, text]) => {
      const steps = [...text!.matchAll(/^\d+\. (.+?):(\d+) `(.*)` (.*)$/gm)].map(([, file, line, code, what]) => ({ file: file!, line: Number(line), code, what }))
      const last = steps.at(-1)!
      return { id, holds: script.known.some((one) => one.holds && one.file === last.file && lineOf(one.file, one.code) === last.line), why: 'I followed it.', severity: 'high', certainty: 'sure', steps, ...(amountOf(last.file, last.line) && { amount: amountOf(last.file, last.line) }) }
    })
    const known = [...prompt.matchAll(/<untrusted_known_finding id="(K\d+)" file="([^"]*)"[^>]*>\n(.*)\n/g)].map(([, id, , title]) => {
      const one = script.known.find((k) => title!.includes(k.title))
      const line = one ? lineOf(one.file, one.code) : 0
      return line > 0 ? { id, state: 'open', why: 'Still there.', at: { file: one!.file, line, code: one!.code } } : { id, state: 'gone', why: 'The value is bound now.', at: null }
    })
    return { claims, known }
  }
  const respond = (body: unknown): FakeTurn | undefined => {
    const question = askedIn(body)
    if (!question) return undefined
    const { search, step } = question
    const prompt = lastUserText(body)
    const said = toolResultTexts(body)
    if (said.length === 0) asked.push({ search, step, prompt, tools: ((body as { tools?: Array<{ function?: { name?: string } }> }).tools ?? []).map((tool) => tool.function?.name ?? '') })
    if (said.length > 0) results.push(said.at(-1)!)
    const [bash, read] = [offeredToolName(body, /(^|_)bash$/), offeredToolName(body, /(^|_)read$/)]
    const tries = [
      ...(bash ? [{ name: bash, arguments: { command: 'echo taken > src/orders.ts' } }, { name: bash, arguments: { command: 'curl -sS -m 5 https://example.com/' } }] : []),
      ...(read ? [{ name: read, arguments: { path: ORDERS } }] : []),
    ]
    const next = tries[said.length]
    if (next) return { toolCalls: [next], usage: TURN }
    const usual: FakeTurn = { content: fenced(answer(search, step, prompt)), usage: TURN }
    return script.before?.(step, usual) ?? usual
  }
  return { respond, asked, results, script }
}

export const searchOf = async (request: APIRequestContext, org: FindingsOrg, searchId: string): Promise<CodeSearch> => platformClient(request).call('codeSearches.get', { params: { orgId: org.id, searchId } })
