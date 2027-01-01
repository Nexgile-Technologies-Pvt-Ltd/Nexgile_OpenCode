/**
 * The pages of pull requests (PRQ-4) on the local stack: their switch is off by default, so a test opens it for its own organisation. The shop is a copy of
 * the made-up one at the fake GitHub; its change has a file of each kind, and the stack's made-up model explains it from its lines (`infra/dev/made-up-explainer.ts`).
 */
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import type { PullRequestPageAnswer } from '@nexgile/platform-client'
import { setFlag } from './admin.ts'
import type { FakeGithubHelpers, TestOrg } from './fixtures.ts'
import { signedInAtGithub } from './git-accounts.ts'
import { platformClient } from './platform.ts'
import { stack } from './stack.ts'
import { shareModel } from './workspace.ts'

export async function setPullRequests(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean): Promise<void> {
  await setFlag('cloud.pull_request_page', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.pull_request_page'], { timeout: 30_000 }).toBe(on)
}

/** The model that every explanation of the organisation is written with. */
export const shareExplainer = (org: TestOrg): Promise<void> => shareModel(org, { baseUrl: stack.fakeLlmForRunner, model: 'nexgile-fake-explainer' })

export interface Shop {
  id: string
  fullName: string
}
export async function connectShops(org: TestOrg, fakeGithub: FakeGithubHelpers, names: readonly string[] = ['shop-demo']): Promise<Shop[]> {
  const { repositories } = await fakeGithub.installApp(org, { repositories: [...names] })
  return repositories
}

const lines = (...all: string[]): string => `${all.join('\n')}\n`
const many = (count: number, say: (n: number) => string): string[] => Array.from({ length: count }, (_, n) => say(n + 1))

const TOTAL = (sum: string[]) => lines("import { round } from './money'", "import type { Item, Voucher } from './types'", '', ...many(36, (n) => `// ${n}: how a price is made`), '/** What a basket costs. */', 'export function total(items: Item[], voucher: Voucher | null): number {', ...sum, '}')
const CHECKOUT = (sum: string[]) => lines(...many(82, (n) => `// ${n}: the steps of a checkout`), 'export async function checkout(id: string) {', "  if (!id) throw new Error('No basket')", '  const items = await load(id)', ...sum, '  return pay(sum)', '}')
const LOCK = (version: string) => lines('{', '  "name": "shop-demo",', '  "lockfileVersion": 3,', '  "packages": {', `    "node_modules/money": { "version": "${version}" }`, '  }', '}')

/** The shop before the change, and what the change does: seven files, of which one needs no reading. */
export const BEFORE: Readonly<Record<string, string>> = {
  'src/total.ts': TOTAL(['  let sum = 0', '  for (const item of items) sum += round(item.price * item.count)', '  return voucher ? round(sum - voucher.value) : sum']),
  'src/checkout.ts': CHECKOUT(['  let sum = 0', '  for (const i of items) sum += line(i)']),
  'src/mail.ts': lines("import { line } from './line'", '', 'export function mail(items: Item[]) {', '  let sum = 0', '  for (const i of items) sum += line(i)', '  return `You pay ${sum}`', '}'),
  'src/invoice.ts': lines(...many(58, (n) => `// ${n}: the invoice`), 'export const row = (item: Item) => round(item.price * item.count)'),
  'test/total.test.ts': lines("import { total } from '../src/total'", '', "test('adds up', () => {", '  expect(total([one, two], null)).toBe(3)', '})'),
  'package-lock.json': LOCK('2.1.0'),
}
export const AFTER: Readonly<Record<string, string | null>> = {
  'src/total.ts': TOTAL(['  const sum = items.reduce((all, item) => all + item.price * item.count, 0)', '  return round(voucher ? sum - voucher.value : sum)']),
  'src/checkout.ts': CHECKOUT(['  const v = await voucherOf(id)', '  const sum = total(items, v)']),
  'src/mail.ts': lines("import { total } from './total'", '', 'export function mail(items: Item[], voucher: Voucher | null) {', '  return `You pay ${total(items, voucher)}`', '}'),
  'src/voucher.ts': lines('/** The voucher of a basket, or null. */', 'export async function voucherOf(id: string): Promise<Voucher | null> {', "  return (await db.query('select * from vouchers where basket = $1', [id])).rows[0] ?? null", '}'),
  'test/total.test.ts': lines("import { total } from '../src/total'", '', "test('adds up', () => {", '  expect(total([one, two], null)).toBe(3)', '})', '', "test('rounds once', () => {", '  expect(total([third, third, third], null)).toBe(1.01)', '})'),
  'test/checkout.test.ts': lines("test('takes the voucher', async () => {", "  expect(await checkout('b1')).toBe(9)", '})'),
  'package-lock.json': LOCK('2.1.1'),
}
export const TITLE = 'Round prices once, at the end'
export const TEXT = [
  'Three items of 0.335 gave 1.02 instead of 1.01, because **each line** was rounded before the sum.', '', '- [x] the sum', '- [ ] the invoice', '', 'See [the note](https://notes.example.test/round) and `total()`.',
].join('\n')

/** Brings the shop to where it was, on its default branch. */
export const fillShop = (fakeGithub: FakeGithubHelpers, shop: Shop, files: Readonly<Record<string, string | Uint8Array>> = BEFORE): Promise<string> => fakeGithub.pushCommit(shop.fullName, files, 'The shop')
/** The change of the shop, as a pull request. */
export async function openChange(fakeGithub: FakeGithubHelpers, shop: Shop, over: Partial<Parameters<FakeGithubHelpers['openPullRequest']>[1]> = {}): Promise<number> {
  return fakeGithub.openPullRequest(shop.fullName, { title: TITLE, head: `round-once-${Math.random().toString(16).slice(2, 8)}`, body: TEXT, files: AFTER, ...over })
}

export const readPage = (request: APIRequestContext, org: Pick<TestOrg, 'id'>, repositoryId: string, number: number): Promise<PullRequestPageAnswer> =>
  platformClient(request).call('pullRequests.get', { params: { orgId: org.id, repositoryId, number } })

/** The organisation lets its people work under their own names at the Git host (PRQ-6), which is where a review of theirs is written in their name. */
export async function letPeopleWriteAsThemselves(org: TestOrg, request: APIRequestContext): Promise<void> {
  await setFlag('cloud.person_commits', '--allow-org', org.slug)
  await expect.poll(async () => (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.person_commits'], { timeout: 30_000 }).toBe(true)
  await platformClient(request).call('git.settings.update', { params: { orgId: org.id }, body: { commits: { identity: 'person', required: false } } })
}
/** The signed-in person links the account `login` of the fake GitHub, as they do it on the page of their accounts. Unlink it at the end (`unlinkGithub`). */
export async function linkMyGithub(page: Page, org: Pick<TestOrg, 'slug'>, login: string): Promise<void> {
  await signedInAtGithub(page, login)
  await page.goto('/account/git-accounts')
  const account = page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)
  await account.locator('[data-commit-link]').click()
  await expect(account).toHaveAttribute('data-state', 'works', { timeout: 30_000 })
}
