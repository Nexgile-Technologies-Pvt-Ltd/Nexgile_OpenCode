import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { z } from 'zod'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPackage } from '../../files/index.ts'
import { PACKAGE_LIMITS as L, PACKAGE_PARTS, PART_NAMES, emptyPackage, filePath, partOfPath, readPackageParts, readPart, type AgentPackage, type PartName } from '../index.ts'
import { bookRefund, smallestAgent, smallestWorkflow } from './examples.ts'
import { fixture, fixtureNames } from './fixtures.ts'

const manifest = { format: 'nexgile.agents/v1' as const, name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: 'role:a' }
const problemsOf = (value: AgentPackage) => {
  const result = readPackageParts(value)
  return result.ok ? [] : result.problems.map(({ file, path, code }) => `${file} ${path.join('.')} ${code}`)
}

describe('the example packages', () => {
  test('each one is valid', () => {
    expect(fixtureNames.sort()).toEqual(['bills', 'bulk-order', 'claims', 'client-by-name', 'closed-tickets', 'complaints', 'contract-changes', 'countries', 'credit', 'credit-check', 'customer-papers', 'customs-news', 'data-delivery', 'delays', 'deliveries', 'everything', 'figures', 'freight', 'helpdesk', 'incoming-letters', 'judged-desk', 'judges', 'knowledge', 'lamp-help', 'lending', 'letters', 'many-repositories', 'new-offer', 'notes', 'offer', 'one-customer', 'open-invoices', 'opening-hours', 'orders', 'parcels', 'parts-offer', 'price-check', 'product-pages', 'refund', 'region', 'salaries', 'sales', 'servers', 'service-answers', 'severe-desk', 'signed-contract', 'small-repair', 'smallest', 'supplier-claims', 'supplier-portal', 'talks', 'targets', 'tasks', 'turnover', 'waiting-orders'])
    for (const name of fixtureNames) expect([name, problemsOf(fixture(name))]).toEqual([name, []])
  })

  // The examples of the Runtime come with AFD-5, the templates later. Whoever adds one gets it checked here.
  test('so is each example of the Runtime', () => {
    const root = resolve(import.meta.dir, '../../../../agent-runtime/examples')
    for (const name of existsSync(root) ? readdirSync(root) : []) {
      if (!existsSync(join(root, name, 'agent-package.yaml'))) continue
      expect([name, readPackage(filesOf(join(root, name))).problems]).toEqual([name, []])
    }
  })

  test('each field of the format is used in at least one of them', () => {
    const used = new Map<object, Set<string>>()
    const place = new Map<object, string>()
    const seen = new Set<unknown>()
    type Def = { type: string; shape?: Record<string, z.core.$ZodType>; element?: z.core.$ZodType; valueType?: z.core.$ZodType; options?: z.core.$ZodType[]; getter?: () => z.core.$ZodType; innerType?: z.core.$ZodType }
    const defOf = (schema: z.core.$ZodType) => schema._zod.def as unknown as Def
    const inside = (schema: z.core.$ZodType): [string, z.core.$ZodType][] => {
      const def = defOf(schema)
      if (def.shape) return Object.entries(def.shape)
      return [def.element, def.valueType, def.getter?.(), def.innerType, ...(def.options ?? [])].filter((one) => one !== undefined).map((one) => ['', one])
    }
    const learn = (schema: z.core.$ZodType, at: string) => {
      const def = defOf(schema)
      const key = def.shape ?? def
      if (seen.has(key)) return
      seen.add(key)
      if (def.shape) {
        used.set(def.shape, new Set())
        place.set(def.shape, at)
      }
      for (const [name, one] of inside(schema)) learn(one, name === '' ? at : `${at}.${name}`)
    }
    const mark = (schema: z.core.$ZodType, value: unknown) => {
      if (value === undefined || value === null) return
      const def = defOf(schema)
      if (def.shape) for (const [name, one] of Object.entries(value)) {
        used.get(def.shape)!.add(name)
        mark(def.shape[name]!, one)
      }
      else if (def.type === 'array') for (const one of value as unknown[]) mark(def.element!, one)
      else if (def.type === 'record') for (const one of Object.values(value)) mark(def.valueType!, one)
      else if (def.options) mark(def.options.find((option) => z.safeParse(option, value).success)!, value)
      else for (const [, one] of inside(schema)) mark(one, value)
    }
    for (const part of PART_NAMES) learn(PACKAGE_PARTS[part].schema, part)
    for (const name of fixtureNames) {
      const value = fixture(name)
      for (const part of PART_NAMES) {
        const content = value[part]
        for (const one of PACKAGE_PARTS[part].after === undefined ? [content] : Object.values(content as object)) mark(PACKAGE_PARTS[part].schema, one)
      }
    }
    expect(used.size).toBeGreaterThan(60)
    const unused = [...used].flatMap(([shape, fields]) => Object.keys(shape).filter((field) => !fields.has(field)).map((field) => `${place.get(shape)}.${field}`))
    expect(unused).toEqual([])
  })
})

// PACKAGE_LIMITS holds the maxima. Here each text and each list of every example is made too large, one at a time, so that a new field
// without a maximum is found.
const FREE_OF_LETTERS = [
  'kept.3.is', 'input.letters', 'expect.kept.4.is', 'input.letters', 'input.onceMore', 'expect.kept.3.is', 'input.letters', 'expect.kept.3.is', 'kept.1.is',
].map((place) => `${place} (list)`)
test('every text and every list has a maximum', () => {
  const huge = 'a'.repeat(Math.max(L.skillText, L.documentBody) + 1)
  const open: string[] = []
  const walk = (value: unknown, path: (string | number)[], refused: (path: (string | number)[], other: unknown) => boolean) => {
    if (typeof value === 'string' && !refused(path, path.length === 0 ? 'a'.repeat(L.skillFileText + 1) : huge)) open.push(path.join('.'))
    if (Array.isArray(value) && !refused(path, Array.from({ length: L.rows * 10 + 1 }, () => value[0] ?? 'a'))) open.push(`${path.join('.')} (list)`)
    if (typeof value === 'object' && value !== null) for (const [key, item] of Object.entries(value)) walk(item, [...path, Array.isArray(value) ? Number(key) : key], refused)
  }
  for (const part of PART_NAMES) {
    const { schema, after } = PACKAGE_PARTS[part]
    for (const value of ['everything', 'countries', 'credit', 'judges', 'talks', 'letters', 'orders', 'region', 'sales', 'freight', 'deliveries', 'claims', 'supplier-claims', 'product-pages', 'signed-contract', 'contract-changes', 'credit-check', 'new-offer', 'delays'].flatMap((name) => { const content = fixture(name)[part]; return after === undefined ? [content] : Object.values(content!) })) {
      walk(value, [], (path, other) => {
        if (path.length === 0) return !readPart(schema, other).ok
        const copy = structuredClone(value) as Record<string | number, unknown>
        const inner = path.slice(0, -1).reduce<Record<string | number, unknown>>((at, key) => at[key] as Record<string | number, unknown>, copy)
        inner[path.at(-1)!] = other
        return !readPart(schema, copy).ok
      })
    }
  }
  // What a business system holds at the start of a test, or gave in a real case, is free data: it is as large as the file may be, 200,000 values.
  // The input of a test, what a workflow has kept, what a template is filled with, and what a system holds when a simulated user begins, are the same.
  const WISHES_OF_TALKS = ['start.ledgerly.invoices (list)', 'start.ledgerly.invoices (list)', 'start.ledgerly.invoices (list)']
  expect(open).toEqual(['write_files.templates.0.with.lines (list)', 'steps.17.with.lines (list)', 'start.finance.orders (list)', 'start.desk.incident (list)', 'recorded.0.gave.lines (list)', 'start.ledgerly.customers (list)', 'start.ledgerly.invoices (list)', 'start.ledgerly.invoices (list)', 'start.ledgerly.invoices (list)', ...FREE_OF_LETTERS, 'start.shop.orders.0.lines (list)', 'start.price-book.prices (list)', 'start.shop.deliveries (list)', 'start.shop.deliveries (list)', 'input.lines (list)', 'input.lines (list)', 'input.claims (list)', 'input.sizes (list)', 'input.days (list)', 'start.archive.files (list)', 'start.archive.files (list)', 'start.archive.files (list)', 'start.contracts.files (list)', 'start.tickets.incident (list)', 'start.archive.files (list)', 'start.tickets.incident (list)', 'start.tickets.sys_attachment (list)', 'start.archive.files (list)', 'start.contracts.files (list)', 'start.tickets.incident (list)', 'start.tickets.incident (list)', 'start.contracts.files (list)', 'start.tickets.incident (list)', 'start.ledgerly.customers (list)', 'start.ledgerly.payments (list)', 'start.offerly.offers (list)', 'start.offerly.offers (list)', ...WISHES_OF_TALKS])
}, 60_000)

describe('a package as a whole', () => {
  test('only agents, only a workflow or only a map is a package, nothing is not', () => {
    const empty = emptyPackage(manifest)
    expect(problemsOf(empty)).toEqual(['agent-package.yaml  missing'])
    expect(problemsOf({ ...empty, policies: { a: 'permit (principal, action, resource);' } })).toEqual(['agent-package.yaml  missing'])
    expect(problemsOf({ ...empty, agents: { a: smallestAgent } })).toEqual([])
    expect(problemsOf({ ...empty, workflows: { w: smallestWorkflow } })).toEqual([])
    const all = fixture('everything')
    for (const part of ['agents', 'workflows', 'objects', 'links', 'reads', 'rules', 'actions'] as const) expect(problemsOf({ ...empty, [part]: all[part] }), part).toEqual([])
    expect(problemsOf({ ...empty, numbers: fixture('sales').numbers })).toEqual([])
    for (const part of ['connections', 'models', 'skills', 'tests'] as const) expect(problemsOf({ ...empty, [part]: all[part] }), part).toEqual(['agent-package.yaml  missing'])
  })

  test('the name of a file is the id in it', () => {
    expect(problemsOf({ ...emptyPackage(manifest), agents: { b: smallestAgent } })).toEqual(['agents/b.yaml id wrong_value'])
    expect(problemsOf({ ...emptyPackage(manifest), agents: { B: smallestAgent } })).toEqual(['agents/B.yaml  wrong_value'])
    expect(problemsOf({ ...emptyPackage(manifest), agents: { a: smallestAgent }, skills: { a: { name: 'b', description: 'B', body: 'B' } } })).toEqual(['skills/a/SKILL.md name wrong_value'])
  })

  test('50 agents are possible, 51 are not', () => {
    const agents = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [`a-${index}`, { ...smallestAgent, id: `a-${index}` }]))
    expect(problemsOf({ ...emptyPackage(manifest), agents: agents(L.agents) })).toEqual([])
    expect(problemsOf({ ...emptyPackage(manifest), agents: agents(L.agents + 1) })).toEqual(['agents/  too_large'])
  })

  test('a package without its head says so', () => {
    expect(problemsOf({ ...emptyPackage(manifest), manifest: undefined as never, agents: { a: smallestAgent } })).toEqual(['agent-package.yaml  missing'])
  })
})

describe('paths', () => {
  test('each path leads to its part and back', () => {
    for (const part of PART_NAMES) {
      const id = PACKAGE_PARTS[part].after === undefined ? undefined : part === 'skillFiles' ? 'some-id/scripts/a.py' : part === 'templates' ? 'some-id.docx' : 'some-id'
      expect(partOfPath(filePath(part, id))).toEqual(id === undefined ? { part } : { part, id })
    }
    expect(filePath('actions', 'book-refund')).toBe('ontology/actions/book-refund.yaml')
    expect(filePath('skills', 'letters')).toBe('skills/letters/SKILL.md')
  })

  test('other paths lead nowhere', () => {
    for (const path of ['', 'README.md', 'agents/a.yml', 'agents/.yaml', 'agents/a/b.yaml', 'agents', 'Agents/a.yaml', 'ontology/a.yaml', 'skills/a', 'skills/a/', 'skills/a/skill.md', 'skills/SKILL.md', '/agents/a.yaml', './agents/a.yaml', 'agent-package.yaml/x', 'constructor']) expect([path, partOfPath(path)]).toEqual([path, null])
    // The id is checked apart, so that the message can say what is wrong with it.
    expect(partOfPath('agents/__proto__.yaml')).toEqual({ part: 'agents', id: '__proto__' })
  })
})

test('the list of parts names the kinds of the type', () => {
  const names: Record<PartName, true> = { manifest: true, agents: true, workflows: true, objects: true, links: true, things: true, words: true, matches: true, reads: true, rules: true, actions: true, numbers: true, examples: true, policies: true, python: true, javascript: true, connections: true, models: true, skills: true, skillFiles: true, templates: true, tables: true, documents: true, facts: true, tests: true, judges: true, personas: true, wishes: true, notes: true }
  expect(PART_NAMES).toEqual(Object.keys(names) as PartName[])
})
