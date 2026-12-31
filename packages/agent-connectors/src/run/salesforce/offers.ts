/**
 * What a deal offers: price books, products and their prices, the products of a deal, a copy of a deal with them, and which stages it has been through.
 *
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_opportunitylineitem.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_pricebookentry.htm
 * - https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_opportunityhistory.htm
 *
 * All products of a deal come from one price book, in the currency of the deal, and its amount is their sum.
 */
import { BadInput, ChangedThere, NotYet } from '../../calls/fill.ts'
import type { Json, JsonObject } from '../../json.ts'
import { filled, inAnswer, isText, stillComing, textOrNull } from '../common.ts'
import type { AppFunction, FunctionParts, Prepare, PrepareParts } from '../index.ts'
import { seenOf } from './letters.ts'
import { many, MOST_AT_ONCE } from './many.ts'
import { asked, CURRENCY, idOf, isSameId, ITEM, like, quoted, rowsOf, saidIn, withMoney, written } from './records.ts'

const wordsIn = (value: Json | undefined): string[] => (isText(value) ? value.trim().split(/\s+/).slice(0, 20) : [])
const isIn = (names: readonly string[]) => (name: string): boolean => names.includes(name)

// ── Price books and products ────────────────────────────────────────────────────────────────

const listBooks: AppFunction = async (parts) => {
  const { input, limit } = parts
  const where = [...(input.alsoInactive === true ? [] : ['IsActive = true']), ...wordsIn(input.words).map((word) => `Name LIKE ${like(word)}`)]
  return { found: await rowsOf(parts, asked(await seenOf(parts, 'Pricebook2', ['Id', 'Name', 'Description', 'IsActive', 'IsStandard']), 'Pricebook2', where, ` ORDER BY IsStandard DESC, Name ASC, Id ASC LIMIT ${limit + 1}`)) }
}

interface Deal { id: string; name: string; book: string | null; currency: string | null }
async function dealAt(parts: Pick<PrepareParts, 'ask' | 'fields'>, value: Json | undefined): Promise<Deal> {
  const id = idOf(value, 'opportunity')
  const [row] = await rowsOf(parts, asked(await seenOf(parts, 'Opportunity', ['Id', 'Name', 'Pricebook2Id', CURRENCY]), 'Opportunity', [`Id = ${quoted(id)}`], ''))
  if (!row) {
    await parts.ask({ method: 'GET', path: '/sobjects/Opportunity/{id}', query: { fields: 'Id' } }, { id })
    throw new TypeError('a deal that is there and cannot be found')
  }
  return { id: textOrNull(row.Id) ?? id, name: isText(row.Name) ? row.Name : id, book: isText(row.Pricebook2Id) ? row.Pricebook2Id : null, currency: isText(row[CURRENCY]) ? row[CURRENCY] : null }
}
/** The one price book that counts. A deal has chosen one with its first product, and then it stays. */
async function bookFor(parts: Pick<PrepareParts, 'ask' | 'fields'>, { book, name }: Deal, value: Json | undefined): Promise<string> {
  const wanted = value === undefined ? null : idOf(value, 'priceBook')
  if (book !== null) {
    if (wanted !== null && !isSameId(wanted, book)) throw new BadInput(`"${name}" has another price book already, ${book}, and all products of a deal come from one. Leave "priceBook" out.`)
    return book
  }
  if (wanted !== null) return wanted
  const all = await rowsOf(parts, `SELECT Id, Name FROM Pricebook2 WHERE IsActive = true ORDER BY Name ASC LIMIT ${MOST_NAMED + 1}`)
  if (all.length === 1) return String(inAnswer(all[0]!.Id, 'the number of the price book'))
  throw new BadInput(`"${name}" has no price book yet. Name one in "priceBook"${all.length === 0 ? '.' : `: ${all.slice(0, MOST_NAMED).flatMap((one) => filled`"${one.Name}" is ${one.Id}` ?? []).join(', ')}${all.length > MOST_NAMED ? ' and others' : ''}.`}`)
}
const MOST_NAMED = 10

const OF_PRODUCT = ['Id', 'Name', 'ProductCode', 'Family', 'Description', 'IsActive']
/** With a price book or a deal, each product with its price there. Without one, a product has no price, because it can have many. */
const findProducts: AppFunction = async (parts) => {
  const { input, limit, own } = parts
  const deal = input.opportunity === undefined ? null : await dealAt(parts, input.opportunity)
  const book = deal ? await bookFor(parts, deal, input.priceBook) : input.priceBook === undefined ? null : idOf(input.priceBook, 'priceBook')
  const columns = [...(await seenOf(parts, 'Product2', OF_PRODUCT)), ...(await seenOf(parts, 'Product2', own))]
  const at = book === null ? '' : 'Product2.'
  const where = [
    ...(book === null ? [] : [`Pricebook2Id = ${quoted(book)}`]),
    ...(input.alsoInactive === true ? [] : [...(book === null ? [] : ['IsActive = true']), `${at}IsActive = true`]),
    ...wordsIn(input.words).map((word) => `(${at}Name LIKE ${like(word)} OR ${at}ProductCode LIKE ${like(word)})`),
    ...(isText(input.code) ? [`${at}ProductCode = ${quoted(input.code.trim())}`] : []),
    ...(isText(input.family) ? [`${at}Family = ${quoted(input.family.trim())}`] : []),
  ]
  const order = ` ORDER BY ${at}Name ASC, Id ASC LIMIT ${limit + 1}`
  if (book === null) return { found: await rowsOf(parts, asked(columns, 'Product2', where, order)) }
  const seen = await seenOf(parts, 'PricebookEntry', ['UnitPrice', 'IsActive', CURRENCY])
  const [currency, isMany] = [isText(input.currency) ? input.currency : (deal?.currency ?? null), seen.includes(CURRENCY)]
  if (isMany && currency !== null) where.push(`${CURRENCY} = ${quoted(currency)}`)
  const rows = await rowsOf(parts, asked(['Pricebook2Id', 'Pricebook2.Name', ...seen, ...columns.map((name) => `Product2.${name}`)], 'PricebookEntry', where, order))
  // nothing is in it, or there is no such price book
  if (rows.length === 0) await parts.ask({ method: 'GET', path: '/sobjects/Pricebook2/{book}', query: { fields: 'Id' } }, { book })
  const flat = rows.map(({ Product2: product, Pricebook2: named, IsActive: isOn, ...one }): JsonObject => ({ ...one, ...(product as JsonObject), BookName: (named as JsonObject | null)?.Name ?? null, IsActive: isOn === true && (product as JsonObject).IsActive !== false }))
  return { found: await withMoney(parts, ITEM, flat) }
}

// ── The products of a deal ──────────────────────────────────────────────────────────────────

const ITEM_COLUMNS = ['Id', 'OpportunityId', 'Product2Id', 'PricebookEntryId', 'ProductCode', 'Quantity', 'UnitPrice', 'ListPrice', 'Discount', 'TotalPrice', 'ServiceDate', 'Description', 'SortOrder', 'HasSchedule', CURRENCY]
async function itemsWhere(parts: PrepareParts, where: string, more = ''): Promise<JsonObject[]> {
  const columns = [...(await seenOf(parts, 'OpportunityLineItem', ITEM_COLUMNS)), 'Product2.Name', ...(await seenOf(parts, 'OpportunityLineItem', parts.own))]
  const rows = await rowsOf(parts, asked([...new Set(columns)], 'OpportunityLineItem', [where], ` ORDER BY SortOrder ASC NULLS LAST, CreatedDate ASC, Id ASC${more}`))
  return withMoney(parts, ITEM, rows)
}
const listItems: AppFunction = async (parts) => {
  const opportunity = idOf(parts.input.opportunity, 'opportunity')
  const found = await itemsWhere(parts, `OpportunityId = ${quoted(opportunity)}`, ` LIMIT ${parts.limit + 1}`)
  if (found.length === 0) await dealAt(parts, opportunity)
  return { found }
}
async function itemAt(parts: PrepareParts): Promise<JsonObject | null> {
  const id = idOf(parts.input.item, 'item')
  const [found] = await itemsWhere(parts, `Id = ${quoted(id)}`)
  return found ?? null
}

/** Which deal, and at which price of which book: that comes from the rest of the input. */
const BY_US = ['OpportunityId', 'PricebookEntryId']
const addItem: Prepare = async (parts) => {
  const { input } = parts
  saidIn(ITEM, input, BY_US)
  const deal = await dealAt(parts, input.opportunity)
  const [book, product] = [await bookFor(parts, deal, input.priceBook), idOf(input.product, 'product')]
  if (isText(input.currency) && deal.currency !== null && input.currency !== deal.currency) throw new BadInput(`"${deal.name}" is in ${deal.currency}, and not in ${input.currency}.`)
  const seen = await seenOf(parts, 'PricebookEntry', ['UnitPrice', 'IsActive', CURRENCY])
  const entries = await rowsOf(parts, `SELECT ${['Id', ...seen, 'Product2.Name'].join(', ')} FROM PricebookEntry WHERE Pricebook2Id = ${quoted(book)} AND Product2Id = ${quoted(product)}`)
  const mine = entries.filter((one) => deal.currency === null || !isText(one[CURRENCY]) || one[CURRENCY] === deal.currency)
  const entry = mine.find((one) => one.IsActive === true) ?? mine[0]
  if (!entry) throw new BadInput(entries.length > 0 ? `This product has no price in ${deal.currency} in the price book of "${deal.name}".` : `The price book of "${deal.name}" has no such product, or the account of the connection may not see it. "find-products" with "opportunity" shows which it has.`)
  const name = String((entry.Product2 as JsonObject | null)?.Name ?? product)
  if (entry.IsActive !== true) throw new BadInput(`"${name}" is not sold any more: its price in the price book of "${deal.name}" is off.`)
  const { currency: _, price, ...others } = input
  // the price of the price book, unless somebody has said another one
  const values = await written(ITEM, { ...parts, input: { ...others, opportunity: deal.id, price: price ?? entry.UnitPrice ?? null } }, true, BY_US)
  return { fields: { ...values, OpportunityId: deal.id, PricebookEntryId: entry.Id! } }
}

const AMOUNTS = ['quantity', 'price', 'discount'] as const
const BEFORE = { quantity: 'Quantity', price: 'UnitPrice', discount: 'Discount', serviceOn: 'ServiceDate', about: 'Description' } as const
const before = (row: JsonObject): JsonObject => Object.fromEntries(Object.entries(BEFORE).map(([name, field]) => [name, row[field] ?? null]))
const changeItem: AppFunction = async (parts) => {
  const { input, ask, known, writeDown } = parts
  const wanted = await written(ITEM, parts, false)
  if (Object.keys(wanted).length === 0) throw new BadInput('Say what to change: the input has nothing beside the number of the item.')
  const row = await itemAt(parts)
  if (!row) return gone(parts)
  if (row.HasSchedule === true && AMOUNTS.some((name) => input[name] !== undefined)) throw new BadInput('This product comes in parts over time (a schedule), and then Salesforce ignores another amount. Change the schedule in Salesforce.')
  // with a new quantity alone, Salesforce would keep the sum and change the price
  if (wanted.Quantity !== undefined && wanted.UnitPrice === undefined) wanted.UnitPrice = row.UnitPrice!
  const was = (known?.before as JsonObject | undefined) ?? before(row)
  if (known === null) await writeDown({ before: was })
  await ask({ method: 'PATCH', path: '/sobjects/OpportunityLineItem/{item}', body: '${input.fields}' }, { item: inAnswer(row.Id, 'the number of the item'), fields: wanted }, { mayRepeat: true })
  const now = await itemAt(parts)
  if (!now) throw new ChangedThere('Somebody has taken this product out of the deal at the same moment.')
  return { ...now, before: was }
}
/** Salesforce says it itself: there is no such item, or the account may not see it. */
async function gone({ ask, input }: Pick<FunctionParts, 'ask' | 'input'>): Promise<never> {
  await ask({ method: 'GET', path: '/sobjects/OpportunityLineItem/{id}', query: { fields: 'Id' } }, { id: idOf(input.item, 'item') })
  throw new TypeError('an item that is there and cannot be found')
}
/** The answer has all that is needed to put it in again. */
const takeItemOut: AppFunction = async (parts) => {
  const { known, ask, writeDown } = parts
  const row = await itemAt(parts)
  if (!row) return (known?.was as JsonObject | undefined) ?? gone(parts)
  const was = Object.fromEntries(['Id', 'OpportunityId', 'Product2Id', 'Quantity', 'UnitPrice', 'Discount', 'ServiceDate', 'Description', CURRENCY].flatMap((name): Array<[string, Json]> => (row[name] === undefined || row[name] === null ? [] : [[name, row[name]]])))
  await writeDown({ was })
  await ask({ method: 'DELETE', path: '/sobjects/OpportunityLineItem/{item}' }, { item: inAnswer(row.Id, 'the number of the item') }, { mayRepeat: true, takes: [404] })
  return was
}

// ── A copy ──────────────────────────────────────────────────────────────────────────────────

interface Described { name: string; type: string; createable?: boolean; unique?: boolean; externalId?: boolean; calculated?: boolean; autoNumber?: boolean }
/** What a copy takes over: all that an account may write into a new one, and that may be there twice. */
async function copied({ ask }: Pick<PrepareParts, 'ask'>, object: string, without: readonly string[]): Promise<string[]> {
  const { fields } = (await ask({ method: 'GET', path: '/sobjects/{object}/describe' }, { object })).value as unknown as { fields: Described[] }
  return fields.filter(({ name, type, createable, unique, externalId, calculated, autoNumber }) => createable === true && unique !== true && externalId !== true && calculated !== true && autoNumber !== true && !['address', 'location', 'base64'].includes(type) && !isIn(without)(name)).map(({ name }) => name)
}
const given = (row: JsonObject): JsonObject => Object.fromEntries(Object.entries(row).filter(([name, value]) => value !== null && name !== 'attributes' && name !== 'Id'))
/** How far a deal has come does not go over, and what follows from its stage neither. */
const NOT_OF_DEAL = ['Name', 'CloseDate', 'StageName', 'Probability', 'ForecastCategory', 'ForecastCategoryName', 'ExpectedRevenue', 'TotalOpportunityQuantity', 'SyncedQuoteId', 'ContactId']
/** The total is counted from the price, and only one of the two may be there. */
const NOT_OF_ITEM = ['OpportunityId', 'TotalPrice', 'Product2Id', 'ProductCode', 'ListPrice', CURRENCY]
const sameItem = (row: JsonObject): string => JSON.stringify(['PricebookEntryId', 'Quantity', 'UnitPrice', 'Discount', 'ServiceDate', 'Description'].map((name) => row[name] ?? null))

const copyDeal: AppFunction = async (parts) => {
  const { input, ask, writeDown, known, now } = parts
  const id = idOf(input.opportunity, 'opportunity')
  // all its fields at once: their names alone can be too long for a question
  const row = (await ask({ method: 'GET', path: '/sobjects/Opportunity/{id}' }, { id })).value as JsonObject
  const columns = await copied(parts, 'Opportunity', NOT_OF_DEAL)
  if (row.IsClosed === true && input.stage === undefined) throw new BadInput('This deal is closed. Say in "stage" where the copy begins, or it would count as won or lost once more.')
  const isWhole = input.withoutProducts !== true
  const items = isWhole ? await rowsOf(parts, asked([...new Set(['Id', 'Product2.Name', ...(await copied(parts, 'OpportunityLineItem', NOT_OF_ITEM))])], 'OpportunityLineItem', [`OpportunityId = ${quoted(id)}`], ' ORDER BY SortOrder ASC NULLS LAST, CreatedDate ASC, Id ASC')) : []
  const fields = {
    ...Object.fromEntries(Object.entries(given(row)).filter(([name]) => columns.includes(name))), Name: input.name!, CloseDate: input.closesOn!, StageName: input.stage ?? row.StageName!, ...(input.owner !== undefined && { OwnerId: idOf(input.owner, 'owner') }), ...(input.company !== undefined && { AccountId: idOf(input.company, 'company') }),
  }
  const { value } = await ask({ method: 'POST', path: '/ui-api/records', headers: { 'Idempotency-Key': '${run.uuid4}' }, body: { apiName: 'Opportunity', fields: '${input.fields}' } }, { fields })
  const copy = idOf((value as JsonObject).id, 'id')
  // the first try has made it, and maybe some of its products
  let there = known === null ? [] : (await rowsOf(parts, `SELECT PricebookEntryId, Quantity, UnitPrice, Discount, ServiceDate, Description FROM OpportunityLineItem WHERE OpportunityId = ${quoted(copy)}`)).map(sameItem)
  const missing = items.filter((one) => {
    const at = there.indexOf(sameItem(one))
    if (at >= 0) there = there.toSpliced(at, 1)
    return at < 0
  })
  // what was sent a moment ago can still arrive, and then the copy would have it twice
  const comes = isText(known?.since) ? stillComing(now(), known.since) : 0
  if (missing.length > 0 && comes > 0) throw new NotYet('The copy is there, and nobody can say yet which products have come into it.', comes)
  const refused: Array<{ name: string; why: string }> = []
  for (let from = 0; from < missing.length; from += MOST_AT_ONCE) {
    const some = missing.slice(from, from + MOST_AT_ONCE)
    await writeDown({ copy, since: now().toISOString() })
    const results = await many(parts, 'POST', some.map(({ Product2: _product, ...one }) => ({ attributes: { type: 'OpportunityLineItem' }, ...given(one), OpportunityId: copy })))
    for (const [at, { isDone, why }] of results.entries()) if (!isDone) refused.push({ name: String((some[at]!.Product2 as JsonObject | null)?.Name ?? 'A product'), why: why || 'Salesforce does not say why.' })
  }
  return { opportunity: copy, products: items.length - refused.length, refused }
}

// ── The way of a deal ───────────────────────────────────────────────────────────────────────

/** Salesforce writes one down whenever the stage, the amount, the day or the probability changes. */
const readHistory: AppFunction = async (parts) => {
  const id = idOf(parts.input.opportunity, 'opportunity')
  const columns = await seenOf(parts, 'OpportunityHistory', ['StageName', 'Amount', 'CloseDate', 'Probability', CURRENCY, 'CreatedDate'])
  const rows = await rowsOf(parts, asked([...columns, 'CreatedBy.Name'], 'OpportunityHistory', [`OpportunityId = ${quoted(id)}`, ...(isText(parts.input.since) ? [`CreatedDate >= ${new Date(parts.input.since).toISOString()}`] : [])], ` ORDER BY CreatedDate ASC, Id ASC LIMIT ${parts.limit + 1}`))
  if (rows.length === 0) await dealAt(parts, id)
  return { found: (await withMoney(parts, ITEM, rows)).map((one, at) => ({ ...one, Until: rows[at + 1]?.CreatedDate ?? null })) }
}

export const PREPARE: Readonly<Record<string, Prepare>> = { 'add-line-item': addItem }
export const RUN: Readonly<Record<string, AppFunction>> = {
  'list-price-books': listBooks, 'find-products': findProducts, 'list-line-items': listItems, 'change-line-item': changeItem, 'take-line-item-out': takeItemOut, 'copy-opportunity': copyDeal, 'read-stage-history': readHistory,
}
