/**
 * Large test data for the features and designs of a project (BIG-1): a made-up shop with up to {@link SEED_FEATURES_MAX}
 * features in five levels, each with 12 requirements, one design for every feature (services, modules and decisions among
 * them), specs that change features, comment threads and suggestions; the same for the same numbers.
 *
 * The documents are written in sets (a thousand calls of `createProjectDoc` would take minutes and make a thousand rows of
 * activity); everything that is read out of a text is made by the program itself, as after an edit: the rules of the features, the
 * links and blocks of the designs, the words of the search and the facts of each document. So a page reads here what it
 * reads of a project that people filled.
 *
 * `scripts/seed-large-product.ts` runs it on the local stack, `scripts/seed-specs-load.ts --features=…` and the tests in process.
 * Development and test only: the script refuses any other `NEXGILE_ENV`.
 */
import type { Db } from '@nexgile/db'
import { FEATURE_TREE_MAX_DEPTH } from '@nexgile/platform-client'
import { spreadKeys } from '@nexgile/spec-model/order-key'
import { MAX_FEATURES_PER_PROJECT } from '@nexgile/spec-model/features'
import { ApiError } from '../http/errors.ts'
import { rebuildDocumentLinks } from './design-docs/store.ts'
import { catchUpDocumentFacts } from './document-facts.ts'
import { syncFeatureRules } from './feature-rules.ts'
import { indexDocument } from './search/indexer.ts'
import { newWorkflow } from './store.ts'

export const SEED_FEATURES_MAX = MAX_FEATURES_PER_PROJECT

/** How the features stand in the tree: the shop's; all at the top; one under the other, five levels deep; or with titles that begin the same. */
export const LARGE_SHAPES = ['shop', 'flat', 'chains', 'same_words'] as const
export type LargeShape = (typeof LARGE_SHAPES)[number]

export interface LargeProductInput {
  orgId: string
  projectId: string
  /** Who made it all: an owner of the project. */
  ownerId: string
  /** Who wrote the comments; without them nobody did, and nothing is unread. */
  otherId?: string
  features: number
  designs: number
  specs: number
  shape?: LargeShape
  /**
   * Each requirement as the agent writes it in full depth: with its number, `REQ-F12-003`, its story, and its criteria below their own heading.
   * Only so are its requirements and criteria counted, and a source or a line of code can be named for them.
   */
  numbered?: boolean
  /** The last part of every name, for a second set in one project. */
  suffix?: string
}

export interface LargeProduct {
  featureIds: string[]
  designIds: string[]
  specIds: string[]
  requirements: number
  criteria: number
  seconds: number
}

const FAMILIES = ['Accounts', 'Baskets', 'Billing', 'Catalogue', 'Checkout', 'Customer service', 'Delivery', 'Finance', 'Marketing', 'Partners', 'Returns', 'Stores'] as const
const SUBJECTS = ['Invoice by mail', 'Pay later', 'Reminders', 'Tax by country', 'Credit notes', 'Payment plans', 'Company accounts', 'Opening hours', 'Price lists', 'Saved searches', 'Gift cards', 'Loyalty points', 'Address book', 'Printed labels', 'Weekly report', 'Stock alerts'] as const
const PLACES = ['', ' in the app', ' for companies', ' abroad', ' in the stores', ' by phone', ' for guests', ' at night'] as const
export const REQUIREMENTS_PER_FEATURE = 12
const WHAT = ['The usual way', 'Who may do it', 'Nothing there yet', 'Entered twice', 'Too much of it', 'A wrong entry', 'The line breaks', 'Two people at once', 'What is kept', 'What is said', 'How long it takes', 'What is written down'] as const

export const seedNameOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

export interface PlannedFeature {
  title: string
  name: string
  /** The place of its parent in the plan; null at the top. */
  parent: number | null
  level: number
}

/** The tree of `count` features (pure, so that tests check it alone). Every parent stands before its children. */
export function planFeatures(count: number, shape: LargeShape = 'shop', suffix = ''): PlannedFeature[] {
  const out: PlannedFeature[] = []
  const names = new Set<string>()
  const add = (title: string, parent: number | null) => {
    let name = `${seedNameOf(title)}${suffix}`
    for (let n = 2; names.has(name); n++) name = `${seedNameOf(title)}-${n}${suffix}`
    names.add(name)
    out.push({ title, name, parent, level: parent === null ? 1 : out[parent]!.level + 1 })
  }
  const families = Math.min(FAMILIES.length, count)
  /** The features of each family, by their place in the plan. */
  const members: number[][] = Array.from({ length: families }, () => [])
  for (let i = 0; i < count; i++) {
    if (shape === 'same_words') {
      add(`Rules for the invoice of a customer, case ${i + 1}`, i < 10 ? null : i % 10)
      continue
    }
    if (shape === 'flat') {
      add(`${SUBJECTS[i % SUBJECTS.length]} ${i + 1}`, null)
      continue
    }
    if (shape === 'chains') {
      add(`Step ${(i % FEATURE_TREE_MAX_DEPTH) + 1} of way ${Math.floor(i / FEATURE_TREE_MAX_DEPTH) + 1}`, i % FEATURE_TREE_MAX_DEPTH === 0 ? null : i - 1)
      continue
    }
    if (i < families) {
      add(FAMILIES[i]!, null)
      members[i]!.push(i)
      continue
    }
    const own = members[i % families]!
    const k = own.length
    // two under each of the first ones, which reaches the fifth level with 16 of a family; the rest goes to those above it
    const half = own[(k - 1) >> 1]!
    const parent = out[half]!.level < FEATURE_TREE_MAX_DEPTH ? half : own[k % 15]!
    const nth = Math.floor(i / families) - 1
    add(`${SUBJECTS[nth % SUBJECTS.length]}${PLACES[Math.floor(nth / SUBJECTS.length) % PLACES.length]}, ${FAMILIES[i % families]!.toLowerCase()}`, parent)
    own.push(i)
  }
  return out
}

/** The number of a requirement, from 0, of the feature at a place: `REQ-F12-003`. */
export const largeRequirementId = (at: number, r: number): string => `REQ-F${at + 1}-${String(r + 1).padStart(3, '0')}`

/** A page with a story and four numbered criteria for each of its 12 requirements. */
export function largeFeatureText(title: string, at: number, numbered = false): string {
  const requirements = WHAT.slice(0, REQUIREMENTS_PER_FEATURE).map((what, r) =>
    [
      `### ${numbered ? `${largeRequirementId(at, r)}: ` : ''}${what}`,
      '',
      ...(numbered ? [`**User Story:** As a customer, I want ${title.toLowerCase()} to do this for me, so that I need not call the shop.`, '', '#### Acceptance Criteria', ''] : []),
      `1. WHEN a customer opens ${title.toLowerCase()} THE SYSTEM SHALL answer within ${1 + ((at + r) % 9)} seconds (${what.toLowerCase()})`,
      `2. WHEN there are more than ${10 * (1 + ((at + r) % 20))} entries THE SYSTEM SHALL show them in pages`,
      `3. IF the entry was changed by somebody else THEN THE SYSTEM SHALL say so, and keep what was typed`,
      `4. THE SYSTEM SHALL keep each entry for ${30 * (1 + ((at * 7 + r) % 12))} days`,
      '',
    ].join('\n'),
  )
  return [
    `# ${title}`,
    '',
    '## Overview',
    '',
    `The shop does this for customers with and without an account, and a person of customer service sees the same as the customer. This is page ${at + 1} of the shop.`,
    '',
    '## Terminology',
    '',
    '- **Entry**: one line that a customer made here.',
    '',
    '## Requirements',
    '',
    ...requirements,
    '## Behaviour and rules',
    '',
    `- BR-${at + 1}: Only the customer and customer service see an entry.`,
    '- Nothing is lost when the connection breaks.',
    '',
    '## Out of scope',
    '',
    'Business customers with a contract of their own.',
    '',
  ].join('\n')
}
export const CRITERIA_PER_FEATURE = REQUIREMENTS_PER_FEATURE * 4

type Scope = 'overview' | 'service' | 'module' | 'decision' | 'feature'
export interface PlannedDesign {
  title: string
  name: string
  scope: Scope
  /** The place of the feature that it describes. */
  feature: number | null
  markdown: string
}

const front = (scope: Scope) => `---\ninclusion: manual\nkind: system-design\nscope: ${scope}\n---\n\n`
const component = (name: string, lines: readonly string[]) => ['```component', `name: ${name}`, ...lines, '```'].join('\n')

/** The designs: an overview, a service for each family, up to 60 modules and 20 decisions, and for the rest one for each feature. */
export function planDesigns(count: number, features: readonly PlannedFeature[], suffix = ''): PlannedDesign[] {
  const out: PlannedDesign[] = []
  const room = () => count - out.length
  const services = FAMILIES.map((family) => `${family} service`)
  const file = (name: string) => `design-${name}${suffix}.md`
  if (room() > 0) {
    const markdown = `${front('overview')}# The shop as a whole\n\nThe web shop and the app, and what works behind them.\n\n## Services\n\n${services.map((s) => `- [${s}](${file(seedNameOf(s))})`).join('\n')}\n`
    out.push({ title: 'The shop as a whole', name: `the-shop${suffix}`, scope: 'overview', feature: null, markdown })
  }
  // small projects get fewer of them, so that features have designs of their own too
  const parts = Math.min(services.length, Math.ceil(count / 4))
  for (const [i, title] of services.slice(0, parts).entries()) {
    if (room() === 0) break
    const next = services[(i + 1) % parts]!
    const block = component(title.replace(/ /g, ''), ['kind: service', `responsibility: ${FAMILIES[i]} of the shop`, `depends_on: [${next.replace(/ /g, '')}]`])
    out.push({
      title,
      name: `${seedNameOf(title)}${suffix}`,
      scope: 'service',
      feature: null,
      markdown: `${front('service')}# ${title}\n\nKeeps the data of ${FAMILIES[i]!.toLowerCase()} and answers in under 200 ms.\n\n${block}\n\n## Depends on\n\n- [${next}](${file(seedNameOf(next))}) for its events.\n`,
    })
  }
  const modules = Math.min(60, Math.floor(count / 10))
  for (let i = 0; i < modules && room() > 0; i++) {
    const title = `${SUBJECTS[i % SUBJECTS.length]} module ${i + 1}`
    const of = services[i % parts]!
    const block = component(`Module${i + 1}`, ['kind: piece', `part_of: ${of.replace(/ /g, '')}`, `responsibility: ${SUBJECTS[i % SUBJECTS.length]} inside`])
    out.push({ title, name: `${seedNameOf(title)}${suffix}`, scope: 'module', feature: null, markdown: `${front('module')}# ${title}\n\nA piece of [${of}](${file(seedNameOf(of))}).\n\n${block}\n` })
  }
  const decisions = Math.min(20, Math.floor(count / 25))
  for (let i = 0; i < decisions && room() > 0; i++) {
    const title = `Decision ${i + 1}: ${SUBJECTS[i % SUBJECTS.length]!.toLowerCase()}`
    out.push({
      title,
      name: `${seedNameOf(title)}${suffix}`,
      scope: 'decision',
      feature: null,
      markdown: `${front('decision')}# ${title}\n\n## Context\n\nCustomers asked for it.\n\n## Decision\n\nWe build it ourselves.\n\n## Consequences\n\nOne more thing to look after.\n\n## Status\n\nAccepted\n\n## Date\n\n2026-11-${String((i % 28) + 1).padStart(2, '0')}\n`,
    })
  }
  const pieces = out.filter((d) => d.scope === 'module' || d.scope === 'service')
  for (let i = 0; room() > 0 && i < features.length; i++) {
    const feature = features[i]!
    const title = `How ${feature.title} works`.slice(0, 200)
    const uses = [0, 1, 2].map((n) => pieces[(i * 7 + n * 13) % Math.max(1, pieces.length)]).filter((p, n, all) => p !== undefined && all.indexOf(p) === n)
    const steps = ['takes the request', 'checks who asks', 'keeps the entry'].map((does, n) => `${n + 1}. ${uses[n % Math.max(1, uses.length)]?.title ?? 'The shop'} ${does}.`)
    out.push({
      title,
      name: `f-${feature.name}`.slice(0, 64).replace(/-+$/, ''),
      scope: 'feature',
      feature: i,
      markdown: `${front('feature')}# ${title}\n\n## How it works\n\n${steps.join('\n')}\n\n## Parts it uses\n\n${uses.map((p) => `- [${p!.title}](design-${p!.name}.md)`).join('\n')}\n\n## Data\n\nOne row for each entry, for a year.\n`,
    })
  }
  return out
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')
const sizeOf = (text: string) => Buffer.byteLength(text, 'utf8')
const ROWS_AT_ONCE = 100
const DERIVED_AT_ONCE = 20
/** Transactions beside each other: the scripts' pools have four connections. */
const BESIDE = 4

/** Runs `work` for portions of `all`, up to {@link BESIDE} at a time. */
async function portions<T>(all: readonly T[], size: number, work: (some: readonly T[], from: number) => Promise<void>, beside = BESIDE): Promise<void> {
  let next = 0
  const lane = async () => {
    while (next < all.length) {
      const from = next
      next += size
      await work(all.slice(from, from + size), from)
    }
  }
  await Promise.all(Array.from({ length: beside }, lane))
}

interface NewDocument {
  id: string
  kind: 'feature' | 'system_design' | 'requirements' | 'design' | 'tasks'
  spec_id: string | null
  name: string | null
  title: string
  markdown: string
  parent_id: string | null
  position: string | null
  design_scope: Scope | null
  design_feature_id: string | null
}

/** Fills a project. The caller made it, and `ownerId` is an owner of it. */
export async function seedLargeProduct(db: Db, input: LargeProductInput): Promise<LargeProduct> {
  if (input.features > SEED_FEATURES_MAX) throw new ApiError('limit_reached', `At most ${SEED_FEATURES_MAX} features.`)
  const started = performance.now()
  const { orgId, projectId, ownerId, suffix = '' } = input
  const as = { userId: ownerId }
  const planned = planFeatures(input.features, input.shape, suffix)
  const featureIds = planned.map(() => Bun.randomUUIDv7())
  const siblings = Map.groupBy(planned.map((f, i) => ({ i, parent: f.parent })), (f) => f.parent)
  const positions = new Map([...siblings.values()].flatMap((all) => spreadKeys(all.length).map((key, n) => [all[n]!.i, key] as const)))
  const features = planned.map((f, i): NewDocument => ({
    id: featureIds[i]!, kind: 'feature', spec_id: null, name: f.name, title: f.title, markdown: largeFeatureText(f.title, i, input.numbered),
    parent_id: f.parent === null ? null : featureIds[f.parent]!, position: positions.get(i)!, design_scope: null, design_feature_id: null,
  }))
  const plannedDesigns = planDesigns(input.designs, planned, suffix)
  const designs = plannedDesigns.map((d): NewDocument => ({
    id: Bun.randomUUIDv7(), kind: 'system_design', spec_id: null, name: d.name, title: d.title, markdown: d.markdown,
    parent_id: null, position: null, design_scope: d.scope, design_feature_id: d.feature === null ? null : featureIds[d.feature]!,
  }))
  const specs = Array.from({ length: input.specs }, (_, i) => ({ id: Bun.randomUUIDv7(), title: `Change ${i + 1} of the shop`, slug: `change-${i + 1}${suffix}`, features: planned.length === 0 ? [] : [...new Set([(i * 11) % planned.length, (i * 17 + 5) % planned.length])] }))
  const specDocuments = specs.flatMap((s, i) =>
    (['requirements', 'design', 'tasks'] as const).map((kind): NewDocument => ({
      id: Bun.randomUUIDv7(), kind, spec_id: s.id, name: null, title: kind[0]!.toUpperCase() + kind.slice(1), parent_id: null, position: null, design_scope: null, design_feature_id: null,
      markdown: kind === 'requirements'
        ? `# Requirements Document\n\n## Introduction\n\n${s.title}.\n\n## Requirements\n\n### Requirement 1: The new way\n\n**User Story:** As a customer, I want the new way, so that I am faster.\n\n#### Acceptance Criteria\n\n1. WHEN a customer asks THE SYSTEM SHALL answer within ${2 + (i % 5)} seconds\n2. THE SYSTEM SHALL keep the old way for 30 days\n`
        : kind === 'design' ? `# Design Document\n\n## Overview\n\n${s.title}: one more step in the service.\n` : `# Implementation Plan\n\n- [ ] 1. Build it\n  - _Requirements: 1.1_\n`,
    })),
  )

  const at = new Date()
  const write = (rows: readonly NewDocument[], from: number) =>
    db.withOrg(orgId, async (tx) => {
      const v = rows.map((r, n) => ({ ...r, sha: sha256Hex(r.markdown), size: sizeOf(r.markdown), version: Bun.randomUUIDv7(), at: new Date(at.getTime() - (from + n) * 60_000).toISOString() }))
      await tx.named('specs.seed_product.documents')`
        insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, parent_id, position, design_scope, design_feature_id, created_at, updated_at)
        select r.id, ${orgId}, ${projectId}, r.spec_id, r.kind, r.name, r.title, r.markdown, r.sha, r.size, r.parent_id, r.position, r.design_scope, r.design_feature_id, r.at, r.at
        from jsonb_to_recordset((${{ v }}::jsonb) -> 'v') as r(id uuid, spec_id uuid, kind text, name text, title text, markdown text, sha text, size int, parent_id uuid, position text, design_scope text, design_feature_id uuid, at timestamptz)`
      await tx.named('specs.seed_product.versions')`
        insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
        select r.version, ${orgId}, r.id, ${projectId}, 'auto', r.markdown, r.sha, ${ownerId}, r.at
        from jsonb_to_recordset((${{ v }}::jsonb) -> 'v') as r(id uuid, version uuid, markdown text, sha text, at timestamptz)`
    }, { ...as, name: 'specs.seed_product.write' })
  // a parent is there before its children, so one portion after the other
  await portions(features, ROWS_AT_ONCE, write, 1)
  await portions(designs, ROWS_AT_ONCE, write)
  if (specs.length > 0) {
    await db.withOrg(orgId, async (tx) => {
      await tx.named('specs.seed_product.specs')`
        insert into specs (id, org_id, project_id, slug, title, type, workflow, created_by, created_at, updated_at)
        select r.id, ${orgId}, ${projectId}, r.slug, r.title, 'feature', ${newWorkflow('feature', {}, at.getTime())}::jsonb, ${ownerId}, ${at}, ${at}
        from jsonb_to_recordset((${{ v: specs }}::jsonb) -> 'v') as r(id uuid, slug text, title text)`
      if (planned.length > 0) {
        await tx.named('specs.seed_product.spec_features')`
          insert into spec_feature_links (org_id, project_id, spec_id, document_id, created_by, created_at)
          select ${orgId}, ${projectId}, r.spec, r.feature, ${ownerId}, ${at}
          from jsonb_to_recordset((${{ v: specs.flatMap((s) => s.features.map((f) => ({ spec: s.id, feature: featureIds[f] }))) }}::jsonb) -> 'v') as r(spec uuid, feature uuid)`
      }
    }, { ...as, name: 'specs.seed_product.specs' })
    await portions(specDocuments, ROWS_AT_ONCE, write)
  }
  // a thread at every tenth feature, and a suggestion at every twentieth
  const { otherId } = input
  if (otherId && featureIds.length > 0) {
    const threads = featureIds.filter((_, i) => i % 10 === 3).map((document) => ({ id: Bun.randomUUIDv7(), comment: Bun.randomUUIDv7(), document }))
    await db.withOrg(orgId, async (tx) => {
      await tx.named('specs.seed_product.threads')`
        insert into spec_comment_threads (id, org_id, project_id, document_id, anchor, created_by, created_at)
        select r.id, ${orgId}, ${projectId}, r.document, '{"type": "document"}'::jsonb, ${otherId}, ${at} from jsonb_to_recordset((${{ v: threads }}::jsonb) -> 'v') as r(id uuid, document uuid)`
      await tx.named('specs.seed_product.comments')`
        insert into spec_comments (id, org_id, thread_id, author_user_id, source, body, created_at)
        select r.comment, ${orgId}, r.id, ${otherId}, 'person', 'Does this hold for companies too?', ${at} from jsonb_to_recordset((${{ v: threads }}::jsonb) -> 'v') as r(id uuid, comment uuid)`
    }, { userId: otherId, name: 'specs.seed_product.threads' })
  }

  // what the program reads out of a text after an edit
  await portions(featureIds, DERIVED_AT_ONCE, (some) => db.withOrg(orgId, async (tx) => {
    for (const id of some) await syncFeatureRules(tx, id, at)
  }, { ...as, name: 'specs.seed_product.rules' }))
  const everything = [...features, ...designs, ...specDocuments].map((d) => d.id)
  await portions(everything, DERIVED_AT_ONCE, (some) => db.withOrg(orgId, async (tx) => {
    for (const id of some) {
      await rebuildDocumentLinks(tx, id)
      await indexDocument(tx, id)
    }
  }, { ...as, name: 'specs.seed_product.links_and_words' }))
  await catchUpDocumentFacts(db, orgId, { projectId }, everything.length + 1_000)
  return {
    featureIds,
    designIds: designs.map((d) => d.id),
    specIds: specs.map((s) => s.id),
    requirements: features.length * REQUIREMENTS_PER_FEATURE,
    criteria: features.length * CRITERIA_PER_FEATURE,
    seconds: (performance.now() - started) / 1000,
  }
}
