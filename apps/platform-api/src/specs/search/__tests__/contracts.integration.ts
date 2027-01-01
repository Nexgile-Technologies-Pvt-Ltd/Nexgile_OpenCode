/**
 * API contracts in SPC-14's search (DSI-1): the file, its routes and its components are found by what is written there
 * and by their names, each result opens at its part, a comment on a contract is found like others, a rename and a
 * deletion are followed, a file that is no contract is found by its text, and another organisation finds nothing. Run
 * by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, type JobQueue } from '@nexgile/db'
import { SpecContract, type SpecsSearchPage, type SpecsSearchResult } from '@nexgile/platform-client'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createLogger } from '../../../observability/logger.ts'
import { registerSpecsActivityJobs, specsActivityJobKind } from '../../activity.ts'
import { contractsWorld, type ContractsWorld } from '../../contracts/__tests__/world.ts'
import { SEARCH_HANDLER, startSearchIndex } from '../index.ts'
import { indexDocument, indexEach, indexing } from '../indexer.ts'
import { verifySearchIndex } from '../jobs.ts'
import { reindexSearch } from '../reindex.ts'

setDefaultTimeout(60_000)

const PAYMENTS = `openapi: 3.1.0
info:
  title: Lift passes
  version: 2.0.0
  description: Sells and refunds passes for the valley.
tags:
  - { name: Refunds, description: Money back to the guest. }
paths:
  /api/passes/{passId}/refund:
    post:
      operationId: refundPass
      tags: [Refunds]
      summary: Give the rest of a pass back
      parameters:
        - { name: passId, in: path, required: true, schema: { type: string } }
        - { name: reason, in: query, description: Why the guest wants the money, schema: { type: string } }
      responses:
        "200":
          description: The refund that was made
          content: { application/json: { schema: { $ref: "#/components/schemas/RefundReceipt" } } }
  /api/passes:
    get:
      summary: Lists passes
      responses: { "200": { description: ok } }
components:
  schemas:
    RefundReceipt:
      type: object
      description: What the guest gets on paper.
      properties:
        voucherNumber: { type: string, description: Printed below the barcode }
        amount: { type: number }
        state: { type: string, enum: [waiting, paidOut] }
`

let x: ContractsWorld
let queue: JobQueue
let stopIndex: () => void
const registry = new JobRegistry()
const quiet = createLogger({ env: 'test', version: 'test', level: 'fatal', format: 'json', write: () => {} })
const KIND = specsActivityJobKind(SEARCH_HANDLER)

beforeAll(async () => {
  x = await contractsWorld('csr')
  queue = createJobQueue(x.w.t.db)
  stopIndex = startSearchIndex({ db: x.w.t.db, logger: quiet })
  registerSpecsActivityJobs(registry)
}, 120_000)

afterAll(async () => {
  stopIndex?.()
  await x?.close()
})

// one person may search so often in a minute: all these tests together came to the limit when a minute began at the wrong moment
beforeEach(() => {
  x.w.clock.now += 60_000
})

/** The jobs that wait, as the worker runs them. */
async function runJobs(): Promise<void> {
  for (const job of await queue.claim('test-worker', [KIND], 100, 60)) {
    const ctx: JobContext = { jobId: job.id, kind: KIND, orgId: job.orgId, attempt: job.attempt, maxAttempts: job.maxAttempts, log: quiet, signal: new AbortController().signal, db: x.w.t.db, queue, now: () => new Date() }
    await registry.get(KIND)!.handler(job.payload, ctx)
    await queue.complete(job.id, 'test-worker')
  }
}

async function find(q: string, who = x.owner): Promise<SpecsSearchResult[]> {
  const res = await x.call(who, 'GET', `/specs-search?q=${encodeURIComponent(q)}`)
  expect({ status: res.status, q }).toEqual({ status: 200, q })
  return (res.body as SpecsSearchPage).items
}

const add = async (specId: string, name: string, text: string) => {
  const res = await x.call(x.owner, 'POST', `/specs/${specId}/contracts`, { name, text })
  expect(res.status).toBe(201)
  await runJobs()
  return SpecContract.parse(res.body)
}

/** Where a word stands in the index: without a request, of which a person has 60 a minute. */
const placesOf = async (documentId: string, word: string) =>
  ((await x.w.t.admin`select heading_path from spec_search_chunks where document_id = ${documentId} and text like ${`%${word}%`} order by chunk_index`) as { heading_path: string | null }[]).map((row) => row.heading_path)

describe('API contracts in the search', () => {
  test('its name, its routes, their parameters and its fields are found, and each result opens at its part', async () => {
    const spec = await x.aSpec('Passes')
    const contract = await add(spec.specId, 'Passes.API.yaml', PAYMENTS)
    const [org] = (await x.w.t.admin`select slug from organizations where id = ${x.A}`) as { slug: string }[]
    const page = `/o/${org!.slug}/specs/CCSR/s/${spec.slug}/contract/${contract.id}`
    const refund = 'POST /api/passes/{passId}/refund'
    const atRoute = `${page}?view=read&route=${encodeURIComponent(refund)}`
    const atReceipt = `${page}?component=${encodeURIComponent('schemas/RefundReceipt')}`

    // the whole path, a part of it, its words, its operation, a parameter's description
    for (const q of ['/api/passes/{passId}/refund', 'passes refund', '"rest of a pass"', 'refundPass', 'guest wants money'])
      expect({ q, found: (await find(q)).filter((r) => r.documentId === contract.id && r.headingPath === refund).map((r) => [r.url, r.anchor]) }).toEqual({ q, found: [[atRoute, { route: refund }]] })
    // a schema by its name, a field, a field's words, an allowed value; the route that answers with it names it too
    for (const q of ['voucherNumber', 'barcode', 'paidOut']) expect({ q, found: (await find(q)).map((r) => [r.headingPath, r.url]) }).toEqual({ q, found: [['RefundReceipt', atReceipt]] })
    expect((await find('RefundReceipt')).map((r) => r.headingPath)).toEqual(['RefundReceipt', refund])
    // the file: by its name, whole or in part, by its title and what it says of itself
    for (const q of ['Passes.API.yaml', 'passes.api', 'kind:contract passes', 'refunds valley']) {
      const first = (await find(q)).find((r) => r.documentId === contract.id)!
      expect({ q, first: [first?.title, first?.documentKind, first?.specSlug, first?.headingPath, first?.url] }).toEqual({ q, first: ['Passes.API.yaml', 'contract', spec.slug, undefined, page] })
    }
    // the keys of the format are no words of the file, and neither are its marks
    for (const q of ['openapi', 'schema', 'required', 'object'].map((word) => `kind:contract ${word}`)) expect({ q, found: await find(q) }).toEqual({ q, found: [] })
    expect((await find('voucherNumber'))[0]!.snippet).toEqual({ text: 'RefundReceipt What the guest gets on paper. Printed below the barcode voucherNumber, amount, state, waiting, paidOut', marks: [[70, 83]] })

    // only who may see the project
    expect(await x.call(x.stranger, 'GET', '/specs-search?q=voucherNumber').then((r) => r.status)).toBe(404)
    expect(await find('voucherNumber', x.editor)).toHaveLength(1)
  })

  test('follows a change, another name and a deletion; what was there before is indexed by the reindex', async () => {
    const spec = await x.aSpec('Lockers')
    const contract = await add(spec.specId, 'lockers.yaml', PAYMENTS.replaceAll('voucherNumber', 'lockerDigits'))
    expect(await find('lockerDigits')).toHaveLength(1)

    const put = await x.call(x.owner, 'PUT', `/contracts/${contract.id}/text`, { text: PAYMENTS.replaceAll('voucherNumber', 'cabinetDigits'), revision: contract.revision })
    expect(put.status).toBe(200)
    await x.until(async () => (await find('cabinetDigits')).length === 1)
    expect(await find('lockerDigits')).toEqual([])

    expect((await x.call(x.owner, 'PATCH', `/contracts/${contract.id}`, { name: 'cabinets.yaml' })).status).toBe(200)
    await runJobs()
    expect((await find('kind:contract cabinets')).map((r) => r.title)).toContain('cabinets.yaml')
    expect(await find('"lockers.yaml"')).toEqual([])

    // an index of before contracts were in it
    await x.w.t.admin`delete from spec_search_chunks where document_id = ${contract.id}`
    expect(await find('cabinetDigits')).toEqual([])
    await reindexSearch({ db: x.w.t.db, auditSink: x.w.deps.auditSink }, { projectId: x.projectId })
    expect(await find('cabinetDigits')).toHaveLength(1)

    expect((await x.call(x.owner, 'DELETE', `/contracts/${contract.id}`)).status).toBeLessThan(300)
    expect(await find('cabinetDigits')).toEqual([])
    expect((await find('cabinets')).filter((r) => r.documentId === contract.id)).toEqual([])
  })

  test('a comment on a contract is found, and opens its thread', async () => {
    const spec = await x.aSpec('Rental')
    const contract = await add(spec.specId, 'rental.yaml', PAYMENTS)
    const made = await x.call(x.editor, 'POST', `/documents/${contract.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Does the snowboard count as a ski here?' })
    expect(made.status).toBe(201)
    await runJobs()
    // contracts and comments of before they were searched: the next catch-up brings them, once
    await x.w.t.admin`delete from spec_search_chunks where document_id = ${contract.id}`
    expect(await find('snowboard')).toEqual([])
    // tomorrow, when nothing changed in the last hour
    const tomorrow = Date.now() + 86_400_000
    expect((await verifySearchIndex(x.w.t.db, tomorrow)).fixed).toBe(2)
    expect((await verifySearchIndex(x.w.t.db, tomorrow)).objects).toBe(0)

    const found = await find('snowboard')
    expect(found.map((r) => [r.objectType, r.documentKind, r.title])).toEqual([['comment', 'contract', 'rental.yaml']])
    expect(found[0]!.url).toEndWith(`/s/${spec.slug}/contract/${contract.id}?thread=${found[0]!.anchor.threadId}`)
    expect((await find('kind:contract snowboard')).length).toBe(1)
  })

  test('a contract that changes while a thread reads it is indexed as it is then, and one that never rests as it is written', async () => {
    const spec = await x.aSpec('Lessons')
    const contract = await add(spec.specId, 'lessons.yaml', PAYMENTS.replaceAll('voucherNumber', 'lessonDigits'))
    let runs = 0
    const index = (edits: number) => indexing(async (contracts) => {
      // an edit for each run: the text that a thread has read is an old one
      if (++runs <= edits) await x.w.t.admin`update spec_documents set markdown = ${PAYMENTS.replaceAll('voucherNumber', `lessonDigits${runs}`)} where id = ${contract.id}`
      return x.w.t.db.withOrg(x.A, (tx) => indexDocument(tx, contract.id, contracts))
    })
    await index(3)
    expect(runs).toBe(4)
    expect(await placesOf(contract.id, 'lessonDigits3')).toEqual(['RefundReceipt'])
    expect(await placesOf(contract.id, 'lessonDigits2')).toEqual([])

    runs = 10
    await index(1_000)
    expect(runs).toBe(17)
    expect((await placesOf(contract.id, 'lessonDigits17')).length).toBeGreaterThan(0)
  })

  test('several contracts of one transaction are read together, and nothing is written twice', async () => {
    const spec = await x.aSpec('Boots')
    const ids: string[] = []
    for (const name of ['a', 'b', 'c']) ids.push((await add(spec.specId, `boots-${name}.yaml`, PAYMENTS.replaceAll('voucherNumber', `bootDigits${name}`))).id)
    await x.w.t.admin`delete from spec_search_chunks where spec_id = ${spec.specId}`
    let runs = 0
    const write = await indexing((contracts) => x.w.t.db.withOrg(x.A, (tx) => {
      runs++
      return indexEach(ids, (id) => indexDocument(tx, id, contracts))
    }))
    expect(runs).toBe(2)
    const [{ count }] = (await x.w.t.admin`select count(*)::int as count from spec_search_chunks where spec_id = ${spec.specId}`) as { count: number }[]
    expect(write).toEqual({ inserted: count, updated: 0, deleted: 0 })
    expect(await placesOf(ids[1]!, 'bootDigitsb')).toEqual(['RefundReceipt'])
  })
})
