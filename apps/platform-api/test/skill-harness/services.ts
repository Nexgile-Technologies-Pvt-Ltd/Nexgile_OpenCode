/**
 * RPO-5.2: a made-up shop of twelve services, each in a repository of its own, for the runs of **Reverse engineering**
 * over many repositories. Each service has one rule (`src/rules.ts`), what it answers and publishes (`src/server.ts`) and
 * what it calls and listens to (`src/calls.ts`); `SERVICE_LINKS` are the links between them, as the lines of both ends
 * hold them. One service calls an address that none of them answers. The texts are made here: no folder holds them.
 */
import type { ServiceLink } from '@nexgile/spec-model/skills/rubric-checks'
import type { ReFeature, ReRule } from './reverse-engineering.ts'
import { FIXTURE_REPOSITORY_OWNER, fixtureId, loadSkillFixture, type FixtureRepository, type SkillFixture } from './fixtures.ts'

interface Service {
  name: string
  title: string
  does: string
  rule: string
  /** The line of code that decides the rule. */
  code: string
  /** Addresses it answers (`POST /charges`) and topics it publishes (`order.placed`). */
  serves?: string[]
  /** What it calls or listens to of another service. */
  calls?: string[]
}

const SERVICES: Service[] = [
  { name: 'storefront', title: 'Storefront', does: 'shows the shop to customers', rule: 'A page shows 24 products.', code: 'export const perPage = 24', calls: ['GET /products', 'POST /orders'] },
  { name: 'catalogue', title: 'Catalogue', does: 'keeps the products', rule: 'A product without a price is not listed.', code: 'export const listed = (p: { price: number | null }) => p.price !== null', serves: ['GET /products', 'product.changed'] },
  { name: 'orders', title: 'Orders', does: 'takes orders', rule: 'An order holds at most 50 lines.', code: 'export const accepts = (lines: unknown[]) => lines.length <= 50', serves: ['POST /orders', 'GET /order-export', 'order.placed'], calls: ['POST /charges', 'POST /reservations'] },
  { name: 'payments', title: 'Payments', does: 'charges cards', rule: 'A charge over 500 euros is checked for fraud first.', code: 'export const checksFraud = (cents: number) => cents > 50_000', serves: ['POST /charges'], calls: ['POST /risk-scores'] },
  { name: 'stock', title: 'Stock', does: 'counts what is in the warehouse', rule: 'A reservation ends after 30 minutes.', code: 'export const reservedFor = 30 * 60', serves: ['POST /reservations'] },
  { name: 'shipping', title: 'Shipping', does: 'sends parcels', rule: 'Orders placed after 2 pm leave the next day.', code: 'export const leavesToday = (hour: number) => hour < 14', calls: ['order.placed', 'GET /postcodes'] },
  { name: 'addresses', title: 'Addresses', does: 'checks addresses', rule: 'A postcode has five digits.', code: 'export const isPostcode = (v: string) => /^\\d{5}$/.test(v)', serves: ['GET /postcodes'] },
  { name: 'notifications', title: 'Notifications', does: 'writes to customers', rule: 'A customer gets at most three mails a day.', code: 'export const mayMail = (today: number) => today < 3', calls: ['order.placed'] },
  { name: 'search', title: 'Search', does: 'finds products', rule: 'A search of one letter finds nothing.', code: 'export const searches = (q: string) => q.length > 1', calls: ['product.changed'] },
  { name: 'reviews', title: 'Reviews', does: 'collects reviews', rule: 'A review has one to five stars.', code: 'export const isRating = (n: number) => n >= 1 && n <= 5' },
  { name: 'loyalty', title: 'Loyalty', does: 'counts points', rule: 'Each full euro gives one point.', code: 'export const points = (cents: number) => Math.floor(cents / 100)', calls: ['order.placed'] },
  { name: 'reports', title: 'Reports', does: 'counts the sales', rule: 'A report covers at most 366 days.', code: 'export const covers = (days: number) => days <= 366', calls: ['GET /order-export'] },
]

const fullName = (s: Service) => `${FIXTURE_REPOSITORY_OWNER}/${s.name}`
const isTopic = (what: string) => !what.includes('/')

const textsOf = (s: Service): Record<string, string> => ({
  'README.md': `# ${s.title}\n\nThis service ${s.does}.\n`,
  'src/rules.ts': `/** What ${s.title} decides. */\n${s.code}\n`,
  ...(s.serves
    ? { 'src/server.ts': ["import { answer, publish } from './http.ts'", '', ...s.serves.map((w, i) => (isTopic(w) ? `export const changed${i} = (body: unknown) => publish('${w}', body)` : `answer('${w.split(' ')[0]}', '${w.split(' ')[1]}', (body) => body)`)), ''].join('\n') }
    : {}),
  ...(s.calls
    ? { 'src/calls.ts': ["import { listen, request } from './http.ts'", '', ...s.calls.map((w, i) => (isTopic(w) ? `listen('${w}', (body) => body)` : `export const call${i} = (body: unknown) => request('${w.split(' ')[0]}', \`\${process.env.API_URL}${w.split(' ')[1]}\`, body)`)), ''].join('\n') }
    : {}),
})

/** `owner/name//path#L4` of the line of `file` that holds `what`: an address without its method, or a topic. */
function placeOf(s: Service, file: string, what: string): string {
  const line = textsOf(s)[file]!.split('\n').findIndex((l) => l.includes(what.split(' ').at(-1)!)) + 1
  return `${fullName(s)}//${file}#L${line}`
}

/** The links between the twelve, each with the line at both ends; the one that no service answers has none. */
export const SERVICE_LINKS: ServiceLink[] = SERVICES.flatMap((s) =>
  (s.calls ?? []).map((what) => {
    const other = SERVICES.find((o) => o.serves?.includes(what))
    return { from: placeOf(s, 'src/calls.ts', what), to: other ? placeOf(other, 'src/server.ts', what) : null, what }
  }),
)

/** What the code of a service calls, for a scripted model that reads its `src/calls.ts`. */
export const callsOfService = (repository: string) => SERVICE_LINKS.filter((l) => l.from.startsWith(`${repository}//`))

/** A feature for each service, with the line that decides its rule. */
export const SERVICE_FEATURES: Array<ReFeature & { repository: string; does: string }> = SERVICES.map((s) => {
  const rule: ReRule = { says: s.rule, code: [{ file: 'src/rules.ts', from: 2 }] }
  return { title: s.title, name: s.name, repository: fullName(s), does: s.does, paths: [`${fullName(s)}//src`], requirements: [rule], files: Object.keys(textsOf(s)).filter((f) => f.startsWith('src/')) }
})

/** The project `SHP` with the first `count` of the twelve repositories connected, in their order, and no knowledge file. */
export function servicesFixture(count = SERVICES.length): SkillFixture {
  const base = loadSkillFixture('brownfield-shop')
  const repositories: FixtureRepository[] = SERVICES.slice(0, count).map((s) => {
    const texts = textsOf(s)
    return { id: fixtureId('services', s.name), fullName: fullName(s), files: Object.keys(texts).sort(), texts }
  })
  const [first, ...others] = repositories
  return { ...base, repository: first!.fullName, repositoryId: first!.id, repositoryFiles: first!.files, repositoryOverlay: { ...first!.texts }, otherRepositories: others, knowledge: [], pushes: [] }
}
