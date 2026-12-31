/**
 * EAS-1: features with their numbers as rows of the database: pages of a hundred criteria, with cases that an agent and people went through, would take
 * minutes to write by the way that people go. Each page has its text; what is counted on it stands beside it, as the save of a page puts it there.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { REQUIREMENT_CASE_IDS } from '@nexgile/spec-model/requirement-cases'
import { literal, systemSql } from './chat-turns.ts'
import type { SpecsTeam } from './specs-fixtures.ts'

export interface FeatureRow {
  title: string
  /** `title` in small letters with lines, unless said. */
  name?: string
  /** The letters of its numbers; without them it has no requirement. */
  letters?: string
  sentence?: string
  /** The title of the feature it stands under; that one comes before it. */
  under?: string
  requirements?: number
  criteria?: number
  /** Cases without an answer. */
  open?: number
  /** Cases that nobody looked at. */
  unchecked?: number
  /** Comments that say what is wrong. */
  flags?: number
  /** Places in the code. */
  code?: readonly string[]
  /** How long ago it was changed. */
  days?: number
}

export const nameOfRow = ({ title, name }: Pick<FeatureRow, 'title' | 'name'>): string => name ?? title.toLowerCase().replaceAll(' ', '-')

function textOf({ title, letters, sentence, requirements = 0, criteria = 0 }: FeatureRow): string {
  const each = requirements > 0 ? Math.floor(criteria / requirements) : 0
  const one = (_: unknown, i: number) => {
    const many = i === requirements - 1 ? criteria - each * (requirements - 1) : each
    return `### REQ-${letters}-${String(i + 1).padStart(3, '0')}: Part ${i + 1}\n\n**User Story:** As a customer, I want part ${i + 1}, so that I get what I need.\n\n#### Acceptance Criteria\n\n${Array.from({ length: many }, (_, n) => `${n + 1}. WHEN a customer does step ${n + 1} THE SYSTEM SHALL answer.`).join('\n')}\n`
  }
  return `# ${title}\n\n${sentence ? `${sentence}\n\n` : ''}## Requirements\n\n${Array.from({ length: requirements }, one).join('\n')}`
}

/** One statement stays shorter than what a command line may hold. */
const AT_ONCE = 40
const batches = <T>(rows: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size))

/** Makes them in this order; the answer has the id of each by its name. `repository`: where their code is, when that is connected. */
export async function putFeatures(team: Pick<SpecsTeam, 'orgId' | 'owner'>, project: Pick<SpecProjectDetail, 'id'>, rows: readonly FeatureRow[], repository: { fullName: string } | null = null): Promise<Record<string, string>> {
  const [org, projectId, owner] = [team.orgId, project.id, team.owner.userId].map(literal)
  const ids = new Map(rows.map((f) => [f.title, randomUUID()]))
  const values = (f: FeatureRow, i: number) => {
    const text = textOf(f)
    const [requirements, criteria] = [f.requirements ?? 0, f.criteria ?? 0]
    // each case is open or not looked at for as many of its requirements as there are left to spread
    let [open, unchecked] = [f.open ?? 0, f.unchecked ?? 0]
    const cases = Object.fromEntries(REQUIREMENT_CASE_IDS.map((id) => {
      const missing = Math.min(open, requirements)
      open -= missing
      const left = Math.min(unchecked, requirements - missing)
      unchecked -= left
      return [id, [requirements - missing - left, 0, missing]]
    }))
    const at = `now() - interval '${Math.round((f.days ?? 0) * 1440) + 5} minutes'`
    return `(${literal(ids.get(f.title)!)}, ${org}, ${projectId}, 'feature', ${literal(nameOfRow(f))}, ${literal(f.title)}, ${literal(text)}, ${literal(createHash('sha256').update(text).digest('hex'))}, ${Buffer.byteLength(text)}, ${f.under ? literal(ids.get(f.under)!) : 'null'}, ${literal(`a${String(i).padStart(5, '0')}m`)}, 1, 1, true, '{}', 1, ${requirements}, ${criteria}, ${literal(JSON.stringify(cases))}::jsonb, ${f.letters ? literal(f.letters) : 'null'}, ${f.sentence ? literal(f.sentence) : 'null'}, ${at}, ${at})`
  }
  const columns = 'id, org_id, project_id, kind, name, title, markdown, markdown_sha256, size_bytes, parent_id, position, revision, facts_revision, is_written, criterion_ids, depth_revision, requirement_count, criterion_count, case_counts, id_letters, opening_sentence, created_at, updated_at'
  for (const [n, batch] of batches(rows, AT_ONCE).entries()) await systemSql([`insert into spec_documents (${columns}) values ${batch.map((f, i) => values(f, n * AT_ONCE + i)).join(', ')}`])
  const beside = rows.flatMap((f) => {
    const id = literal(ids.get(f.title)!)
    const flags = Array.from({ length: f.flags ?? 0 }, (_, i) => `insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, status, created_by, created_at, updated_at, kind) values (gen_random_uuid(), ${org}, ${projectId}, ${id}, '{"type":"document"}', 'open', ${owner}, now(), now(), ${literal(['contradicts', 'missing', 'unclear'][i % 3]!)})`)
    const code = (f.code ?? []).map((path) => `with s as (insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at) values (gen_random_uuid(), ${org}, ${projectId}, ${id}, 'REQ-${f.letters}-001', 'Part 1', 'code', repeat('b', 64), 'agent', now(), now()) returning id)
      insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at) select id, ${org}, ${projectId}, ${repository ? `(select id from spec_project_repositories where project_id = ${projectId} limit 1)` : 'null'}, ${literal(repository?.fullName ?? 'octo/shop')}, ${literal(path)}, 1, 2, repeat('a', 40), 'x', 'checked', now() from s`)
    return [...flags, ...code]
  })
  for (const batch of batches(beside, 60)) await systemSql(batch)
  return Object.fromEntries(rows.map((f) => [nameOfRow(f), ids.get(f.title)!]))
}

const code = (name: string, count: number) => Array.from({ length: count }, (_, i) => `apps/shop/src/${name}/part-${i + 1}.ts`)

/** The made-up shop of the drawing (`docs/depth/EAS-1.webp`) with 26 features: 20 complete, 7 flags, something open on four pages. */
export const SHOP: readonly FeatureRow[] = [
  { title: 'Catalogue', sentence: 'Find something to buy.', days: 2 },
  { title: 'Browse and filter', letters: 'BRO', sentence: 'See what there is, by kind, size and price.', under: 'Catalogue', requirements: 11, criteria: 92, days: 2, code: code('browse', 5) },
  { title: 'Search by meaning', letters: 'SEA', sentence: 'Find a thing without knowing its name.', under: 'Catalogue', requirements: 8, criteria: 49, days: 2, code: code('search', 2) },
  { title: 'Product page', letters: 'PRO', sentence: 'Everything about one product, with its pictures and sizes.', under: 'Catalogue', requirements: 9, criteria: 70, days: 3, code: code('product', 4) },
  { title: 'Reviews', letters: 'REV', sentence: 'What other customers say about a product.', under: 'Catalogue', requirements: 5, criteria: 31, days: 6, code: code('reviews', 1) },
  { title: 'Basket and checkout', sentence: 'From the first product to a paid order.' },
  { title: 'Basket', letters: 'BAS', sentence: 'Keeps what a customer wants to buy, also on another device.', under: 'Basket and checkout', requirements: 9, criteria: 61, open: 1, flags: 1, code: code('basket', 3) },
  { title: 'Place an order', letters: 'ORD', sentence: 'Address, way of delivery, and the last look before paying.', under: 'Basket and checkout', requirements: 14, criteria: 128, code: code('order', 7) },
  { title: 'Pay for an order', letters: 'PAY', sentence: 'By card, by invoice or with a voucher.', under: 'Basket and checkout', requirements: 12, criteria: 108, open: 2, flags: 2, code: code('pay', 6) },
  { title: 'Failed payment retry', letters: 'RET', sentence: 'Tries a failed payment again, and tells the customer.', under: 'Pay for an order', requirements: 14, criteria: 163, open: 6, flags: 3 },
  { title: 'Vouchers', letters: 'VOU', sentence: 'Take a part of the price away.', under: 'Basket and checkout', requirements: 6, criteria: 40, days: 5, code: code('vouchers', 1) },
  { title: 'Orders', sentence: 'After the order is paid.' },
  { title: 'Cancel an order', letters: 'CAN', sentence: 'Until it has left the warehouse.', under: 'Orders', requirements: 9, criteria: 61, open: 1, flags: 1, code: code('cancel', 2) },
  { title: 'Order list', letters: 'OLI', sentence: 'All orders of a customer, the newest first.', under: 'Orders', requirements: 6, criteria: 44, days: 1, code: code('list', 1) },
  { title: 'Returns', letters: 'RTN', sentence: 'Send something back and get the money.', under: 'Orders', requirements: 8, criteria: 55, days: 8, code: code('returns', 2) },
  { title: 'Delivery', letters: 'DEL', sentence: 'Where a parcel is now.', under: 'Orders', requirements: 5, criteria: 29, days: 9, code: code('delivery', 1) },
  { title: 'Accounts', sentence: 'Who a customer is.', days: 7 },
  { title: 'Sign in', letters: 'SIG', sentence: 'With an address and a code, without a password.', under: 'Accounts', requirements: 10, criteria: 77, days: 7, code: code('sign-in', 3) },
  { title: 'Addresses', letters: 'ADR', sentence: 'Where parcels go.', under: 'Accounts', requirements: 6, criteria: 38, days: 7, code: code('addresses', 1) },
  { title: 'Wish list', letters: 'WIS', sentence: 'What a customer wants to buy later.', under: 'Accounts', requirements: 5, criteria: 30, days: 8, code: code('wishes', 1) },
  { title: 'Letters to customers', letters: 'LET', sentence: 'What the shop writes, in the language of the customer.', under: 'Accounts', requirements: 7, criteria: 45, days: 12, code: code('letters', 1) },
  { title: 'Partners', sentence: 'Shops that sell for us.', days: 7 },
  { title: 'Partner login', letters: 'PLO', sentence: 'People of a partner and what they may do.', under: 'Partners', requirements: 9, criteria: 66, days: 7, code: code('partners', 2) },
  { title: 'Stock', letters: 'STO', sentence: 'How many of each size there are, at each partner.', under: 'Partners', requirements: 12, criteria: 98, days: 10, code: code('stock', 4) },
  { title: 'Prices', letters: 'PRI', sentence: 'What a partner pays, by contract.', under: 'Partners', requirements: 8, criteria: 52, days: 14, code: code('prices', 2) },
  { title: 'Monthly bill', letters: 'BIL', sentence: 'What we owe each other at the end of a month.', under: 'Partners', requirements: 7, criteria: 43, days: 20, code: code('bill', 1) },
]

/** As many as somebody likes: 40 at the top, the others below them; every fifth has something open. */
export const manyFeatures = (count: number): FeatureRow[] =>
  Array.from({ length: count }, (_, i) => ({ title: `Feature ${i + 1}`, letters: `F${i + 1}`, sentence: `What part ${i + 1} is for.`, requirements: 4, criteria: 6, ...(i >= 40 ? { under: `Feature ${(i % 40) + 1}` } : {}), ...(i % 5 === 0 ? { open: 2 } : {}) }))
