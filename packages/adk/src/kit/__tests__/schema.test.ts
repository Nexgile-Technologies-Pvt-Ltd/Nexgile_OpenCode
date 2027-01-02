/**
 * Every field of the format can be written with the kit (ADK-1). The format publishes its schema as JSON Schema
 * (packages/agent-spec/json-schema). This test lists every place of it: each field, each form that a value can have, and each fixed
 * value. Then it looks for each place in packages that are written with the kit. A field that the format gets and the kit cannot write
 * makes this test fail with the name of the place, until one of the packages in ./packages writes it.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import refund from '../../../examples/refund/src/index.ts'
import claims from './packages/claims.ts'
import countries from './packages/countries.ts'
import credit from './packages/credit.ts'
import creditCheck from './packages/credit-check.ts'
import dataDelivery from './packages/data-delivery.ts'
import delays from './packages/delays.ts'
import customerPapers from './packages/customer-papers.ts'
import eachKind from './packages/each-kind.ts'
import bills from './packages/bills.ts'
import bulkOrder from './packages/bulk-order.ts'
import clientByName from './packages/client-by-name.ts'
import oneCustomer from './packages/one-customer.ts'
import orders from './packages/orders.ts'
import { languagesFirst, languagesThen } from './packages/each-language.ts'
import eachValue from './packages/each-value.ts'
import everything from './packages/everything.ts'
import figures from './packages/figures.ts'
import freight from './packages/freight.ts'
import contractChanges from './packages/contract-changes.ts'
import signedContract from './packages/signed-contract.ts'
import smallRepair from './packages/small-repair.ts'
import helpdesk from './packages/helpdesk.ts'
import judgedDesk from './packages/judged-desk.ts'
import severeDesk from './packages/severe-desk.ts'
import judges from './packages/judges.ts'
import talks from './packages/talks.ts'
import lending from './packages/lending.ts'
import closedTickets from './packages/closed-tickets.ts'
import salaries from './packages/salaries.ts'
import letters from './packages/letters.ts'
import newOffer from './packages/new-offer.ts'
import offer from './packages/offer.ts'
import priceCheck from './packages/price-check.ts'
import openingHours from './packages/opening-hours.ts'
import customsNews from './packages/customs-news.ts'
import openInvoices from './packages/open-invoices.ts'
import serviceAnswers from './packages/service-answers.ts'
import parcels from './packages/parcels.ts'
import region from './packages/region.ts'
import sales from './packages/sales.ts'
import servers from './packages/servers.ts'
import knowledge from './packages/knowledge.ts'
import targets from './packages/targets.ts'
import tasks from './packages/tasks.ts'
import productPages from './packages/product-pages.ts'
import turnover from './packages/turnover.ts'
import lampHelp from './packages/lamp-help.ts'
import waitingOrders from './packages/waiting-orders.ts'

type Schema = { [word: string]: any }
type Schemas = Map<string, Schema>

const FOLDER = resolve(import.meta.dir, '../../../../agent-spec/json-schema')
/** People write notes on the picture in Studio (docs/agents/notes.md). No code makes one, and a release has none, so the kit has no function for them. */
const BY_PEOPLE = 'notes.schema.json'
const published = (): Schemas => new Map(readdirSync(FOLDER).filter((name) => name.endsWith('.schema.json') && name !== BY_PEOPLE).sort().map((name) => [name.replace('.schema.json', ''), withoutNumbers(JSON.parse(readFileSync(join(FOLDER, name), 'utf8')) as Schema)]))

/** A definition with a number for a name (`__schema0`) is one that the program made, in each file at another place of the same data. It goes back where it was. */
function withoutNumbers(root: Schema): Schema {
  const numbered = /^#\/\$defs\/(__schema\d+)$/
  const back = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(back)
    if (typeof node !== 'object' || node === null) return node
    const { $ref, ...beside } = node as Schema
    const [, name] = (typeof $ref === 'string' && numbered.exec($ref)) || []
    return name === undefined ? Object.fromEntries(Object.entries(node).map(([word, value]) => [word, back(value)])) : back({ ...root.$defs[name], ...beside })
  }
  const $defs = Object.fromEntries(Object.entries(root.$defs ?? {}).filter(([name]) => !name.startsWith('__schema')))
  return back({ ...root, $defs }) as Schema
}

/** A fixed value counts once for each list of values with the same name: "per" is the same list at each of the four places of a limit. */
const valueOf = (at: string, values: unknown[], value: unknown) => `value ${at.split('/').at(-1)} of [${values.join(' ')}] = ${String(value)}`
const UNIONS = ['anyOf', 'oneOf'] as const

/** Every place of one schema file: "<part>#<path>/properties/<field>" for a field, "…/anyOf/<n>" for a form of a value, and each fixed value. */
function placesOf(part: string, root: Schema): Set<string> {
  const found = new Set<string>()
  const walk = (node: unknown, at: string): void => {
    if (Array.isArray(node)) return node.forEach((item, index) => walk(item, `${at}/${index}`))
    if (typeof node !== 'object' || node === null) return
    const here = node as Schema
    if (Array.isArray(here.enum)) for (const value of here.enum) found.add(valueOf(at, here.enum, value))
    for (const union of UNIONS) if (Array.isArray(here[union])) here[union].forEach((_: unknown, index: number) => found.add(`${part}#${at}/${union}/${index}`))
    for (const [word, value] of Object.entries(here)) {
      // "properties" and "$defs" hold names, not words of JSON Schema
      if (word === 'properties' || word === '$defs') {
        for (const [name, inner] of Object.entries(value as Schema)) {
          if (word === 'properties') found.add(`${part}#${at}/properties/${name}`)
          walk(inner, `${at}/${word}/${name}`)
        }
      } else walk(value, `${at}/${word}`)
    }
  }
  walk(root, '')
  return found
}

/** The places of one schema file that one value of a package uses. */
function placesIn(part: string, root: Schema, value: unknown): Set<string> {
  const seen = new Set<string>()
  const follow = (schema: Schema, at: string): [Schema, string] => {
    if (typeof schema.$ref !== 'string') return [schema, at]
    const name = schema.$ref.replace('#/$defs/', '')
    return follow(root.$defs[name], `/$defs/${name}`)
  }
  // whether a value has the form of one branch of a union. Deep inside, the look stops: the branches of the format differ near the top.
  const fits = (given: Schema, value: unknown, depth = 0): boolean => {
    const [schema] = follow(given, '')
    const union = schema.anyOf ?? schema.oneOf
    if (union) return union.some((branch: Schema) => fits(branch, value, depth))
    if ('const' in schema) return value === schema.const
    if (schema.enum) return schema.enum.includes(value)
    switch (schema.type) {
      case 'object': {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
        if (!schema.properties) return true
        if (schema.additionalProperties === false && !Object.keys(value).every((key) => key in schema.properties)) return false
        if (!(schema.required ?? []).every((key: string) => key in value)) return false
        return depth > 3 || Object.entries(value).every(([key, inner]) => !(key in schema.properties) || fits(schema.properties[key], inner, depth + 1))
      }
      case 'array':
        return Array.isArray(value) && (depth > 3 || !schema.items || value.every((item) => fits(schema.items, item, depth + 1)))
      case 'string':
        return typeof value === 'string' && (schema.pattern === undefined || new RegExp(schema.pattern, 'u').test(value)) && value.length >= (schema.minLength ?? 0) && value.length <= (schema.maxLength ?? Infinity)
      case 'integer':
        return Number.isInteger(value)
      case 'number':
        return typeof value === 'number'
      case 'boolean':
        return typeof value === 'boolean'
      case 'null':
        return value === null
      default:
        return true
    }
  }
  const visit = (given: Schema, from: string, value: unknown): void => {
    const [schema, at] = follow(given, from)
    const union = UNIONS.find((word) => Array.isArray(schema[word]))
    if (union) {
      schema[union].forEach((branch: Schema, index: number) => {
        if (!fits(branch, value)) return
        seen.add(`${part}#${at}/${union}/${index}`)
        visit(branch, `${at}/${union}/${index}`, value)
      })
      return
    }
    if (Array.isArray(schema.enum) && schema.enum.includes(value)) seen.add(valueOf(at, schema.enum, value))
    if (Array.isArray(value)) return value.forEach((item) => schema.items && visit(schema.items, `${at}/items`, item))
    if (typeof value !== 'object' || value === null) return
    // the names of a record can be fixed values too: the questions of a law stand under its name
    if (typeof schema.propertyNames === 'object') for (const key of Object.keys(value)) visit(schema.propertyNames, `${at}/propertyNames`, key)
    for (const [key, inner] of Object.entries(value)) {
      if (schema.properties && key in schema.properties) {
        seen.add(`${part}#${at}/properties/${key}`)
        visit(schema.properties[key], `${at}/properties/${key}`, inner)
      } else if (typeof schema.additionalProperties === 'object') visit(schema.additionalProperties, `${at}/additionalProperties`, inner)
    }
  }
  visit(root, '', value)
  return seen
}

/**
 * A definition with the same fields in several files is one definition: the data of an input is the same thing in a read and in a
 * rule. Its places lose the name of the file, so a field of it is written when one of the files has it.
 */
function sharedBy(schemas: Schemas): (place: string) => string {
  const kinds = new Map<string, Set<string>>()
  for (const [part, root] of schemas) {
    for (const [name, definition] of Object.entries(root.$defs ?? {})) {
      const fields = [...placesOf(part, definition as Schema)].filter((place) => !place.startsWith('value ')).map((place) => place.slice(part.length)).sort().join(' ')
      kinds.set(name, (kinds.get(name) ?? new Set()).add(fields))
    }
  }
  return (place) => {
    const [, name, rest] = /^[a-z]+#\/\$defs\/([A-Za-z0-9_]+)(.*)$/.exec(place) ?? []
    return name !== undefined && kinds.get(name)!.size === 1 ? `${name}${rest}` : place
  }
}

type Description = Parameters<typeof build>[0]

/** The models of packages that the kit has written and the format has read again. */
function modelsOf(descriptions: readonly Description[]): Record<string, any>[] {
  return descriptions.map((description) => {
    const built = build(description)
    if (!built.ok) throw new Error(`The package does not build: ${JSON.stringify(built.problems)}`)
    const read = readPackage(built.files)
    if (!read.ok) throw new Error('The format cannot read what the kit has written.')
    return read.package.model as Record<string, any>
  })
}

const ONE_FILE = ['manifest', 'connections', 'models']

/** The places of the schema that none of the models uses. */
function open(schemas: Schemas, models: Record<string, any>[]): string[] {
  const shared = sharedBy(schemas)
  const all = new Set<string>()
  const written = new Set<string>()
  for (const [part, root] of schemas) {
    for (const place of placesOf(part, root)) all.add(shared(place))
    for (const model of models) {
      const values = ONE_FILE.includes(part) ? [model[part]] : Object.values(model[part] ?? {})
      for (const value of values) for (const place of placesIn(part, root, value)) written.add(shared(place))
    }
  }
  // a place that is used and not in the list would be a mistake of this test
  for (const place of written) if (!all.has(place)) throw new Error(`"${place}" is used and is no place of the schema.`)
  return [...all].filter((place) => !written.has(place))
}

const isField = (place: string) => /\/properties\/[^/]+$/.test(place)
const PACKAGES = [everything, clientByName, productPages, claims, credit, creditCheck, customerPapers, dataDelivery, smallRepair, countries, delays, newOffer, eachKind, eachValue, languagesFirst, languagesThen, figures, freight, helpdesk, lampHelp, judgedDesk, judges, severeDesk, talks, lending, bills, bulkOrder, letters, closedTickets, salaries, offer, oneCustomer, openInvoices, openingHours, customsNews, orders, refund, region, sales, knowledge, servers, serviceAnswers, tasks, parcels, signedContract, contractChanges, waitingOrders, targets, turnover, priceCheck]

describe('the kit and the schema of the format', () => {
  const schemas = published()
  const models = modelsOf(PACKAGES)

  test('the schema is the one of the format: twenty-two files, hundreds of fields', () => {
    expect([...schemas.keys()]).toEqual(['actions', 'agents', 'connections', 'documents', 'examples', 'facts', 'judges', 'links', 'manifest', 'matches', 'models', 'numbers', 'objects', 'personas', 'reads', 'rules', 'skills', 'tests', 'things', 'wishes', 'words', 'workflows'])
    const shared = sharedBy(schemas)
    const fields = new Set([...schemas].flatMap(([part, root]) => [...placesOf(part, root)].map(shared)).filter(isField))
    expect(fields.size).toBeGreaterThan(600)
    // the data of an input is one definition, although six files have it
    expect([...fields].filter((place) => place.includes('/$defs/Data/'))).toEqual([])
    expect(fields.has('Data/oneOf/0/properties/currency_field')).toBe(true)
  })

  test('every field of the format, at every place of the schema, is written by a package that is made with the kit', () => {
    expect(open(schemas, models).filter(isField)).toEqual([])
  })

  test('every form that a value can have, and every fixed value, is written by one of them', () => {
    expect(open(schemas, models).filter((place) => !isField(place))).toEqual([])
  })

  test('a field that the format gets and no package writes is named', () => {
    const next = structuredClone(schemas)
    next.get('workflows')!.$defs.Workflow.properties.fresh = { type: 'string' }
    next.get('agents')!.$defs.Agent.properties.mode.enum.push('watch')
    expect(open(next, models).sort()).toEqual(['Workflow/properties/fresh', 'value mode of [read act watch] = watch'])
  })

  test('the package with each kind of step is a sensible one: the checks of the format find nothing in it', () => {
    const built = build(eachKind)
    if (!built.ok) throw new Error(JSON.stringify(built.problems))
    expect(checkPackage(built.files).findings).toEqual([])
    expect([...built.files.keys()]).toContain('workflows/each-kind.yaml')
  })

  test('the look is exact: without the package that says the same at each kind of step, the places of the other kinds are open', () => {
    const fewer = open(schemas, modelsOf([everything, refund]))
    expect(fewer.length).toBeGreaterThan(20)
    expect(fewer.filter((place) => /^Step\/oneOf\/\d+\/properties\/on_failure\/anyOf\/1\/properties\/(steps|then)$/.test(place)).length).toBeGreaterThanOrEqual(10)
    expect(fewer).toContain('Trigger/oneOf/3/properties/limit/properties/per_hour')
    expect(fewer).toContain('value format of [decimal date date-time time email uri file sql openapi iban bic routing-number vat-id gtin] = time')
  })
})
