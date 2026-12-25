/** The drafts of three large public files. public/README.md says where they are from, with their versions and licences. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import { processorTime } from '../../__tests__/processor-time.ts'
import { EMPTY_MAP, mergeDrafts } from '../../entry/index.ts'
import { draftFromOpenApi, operationsIn } from '../index.ts'
import { action, BY, draftsOf, object, pointsOf, problemsOf, read, READ_AT } from './api.ts'

const unpacked = (name: string) => brotliDecompressSync(readFileSync(new URL(`./public/${name}.json.br`, import.meta.url))).toString('utf8')

const FILES = [
  { name: 'github', version: '24.0.0', sha256: '711f6171fc1095c572ee485dfaffd85888b890e19648dba786ebb7dc2fd157c2', operations: 1_234, reads: 625, actions: 567, objects: 100 },
  { name: 'jira', version: '1001.0.0-SNAPSHOT', sha256: 'a71ac344c9adad322517f851f9eaf7aa0dddced557851a07ec32cf74263d252c', operations: 499, reads: 219, actions: 267, objects: 70 },
  { name: 'square', version: '2.0', sha256: 'df62a7de9b684dd4b78843aff20db92aea9bf6787ea84705a80a3fd2f9c83a37', operations: 200, reads: 84, actions: 115, objects: 40 },
]

describe.each(FILES)('$name $version', ({ name, version, sha256, operations, reads, actions, objects }) => {
  const file = unpacked(name)

  test('is the file that public/README.md names', () => { expect(createHash('sha256').update(file).digest('hex')).toBe(sha256) })

  test('is read in under 5 seconds, every operation is a draft or left out with a reason, and every draft is valid and careful', async () => {
    const begun = processorTime()
    const drafts = await draftsOf(file, { choose: 'all' })
    expect(processorTime() - begun).toBeLessThan(5_000)
    expect(drafts.service.version).toBe(version)
    expect(drafts.counts).toMatchObject({ operations, reads, actions })
    expect(drafts.counts.objects).toBeGreaterThan(objects)
    const list = operationsIn(file)
    const places = drafts.finds.filter(({ kind }) => kind !== 'object').map(({ content }) => (content['source'] as { place: string }).place)
    expect([...places, ...drafts.leftOut.map(({ place }) => place)].sort()).toEqual((list.ok ? list.operations : []).map(({ place }) => place).sort())
    for (const { text } of drafts.leftOut) expect(text).not.toBe('')
    expect(problemsOf(drafts.finds)).toEqual([])
    for (const { kind, content } of drafts.finds) if (kind === 'action') expect([content['effect'], content['undo'], content['limit'], content['approval']]).toEqual(['final', null, { count_of: 'actions', max: 1, per: 'month', for: 'area' }, { when: 'always' }])
  }, 20_000)

  test('gives the same drafts a second time, and a map takes all of them at once', async () => {
    const [first, second] = [await draftsOf(file, { choose: 'all' }), await draftsOf(file, { choose: 'all' })]
    expect(JSON.stringify(second)).toBe(JSON.stringify(first))
    const { map } = await mergeDrafts(EMPTY_MAP, first.finds, BY, READ_AT)
    // Nothing was drafted twice: no find met an entry that another one had made.
    expect(map.entries).toHaveLength(first.finds.length)
    expect((await mergeDrafts(map, second.finds, BY, '2027-01-11T09:00:00Z')).map).toEqual(map)
  }, 30_000)
})

test('GitHub and Jira have so many operations that a person has to choose, and Square just fits', async () => {
  for (const name of ['github', 'jira']) expect(await draftFromOpenApi({ text: unpacked(name), ref: name, connection: name, readAt: READ_AT })).toMatchObject({ ok: false, code: 'choose_first' })
  expect(await draftFromOpenApi({ text: unpacked('square'), ref: 'square', connection: 'square', readAt: READ_AT })).toMatchObject({ ok: true })
})

test('a service for payments: the key against repeats, cents, an answer with errors, the way back, and the right object', async () => {
  const drafts = await draftsOf(unpacked('square'))
  const pay = action(drafts, 'POST /v2/payments')
  expect(pay).toMatchObject({ id: 'create-payment', title: 'Create payment', object: 'payment', key_sent_as: { field: 'idempotency_key' }, call: { is_error: 'not is_missing(${output.errors})' } })
  expect(pay.input.properties).not.toHaveProperty('idempotency_key')
  expect(pointsOf(drafts, 'create-payment', 'way_back')[0]!.value).toBe('cancel-payment')
  expect(pointsOf(drafts, 'create-payment', 'smallest_unit')[0]!.text).toContain('`amount_money.amount`')
  expect(pointsOf(drafts, 'create-payment', 'limit')[0]!.text).toContain('`amount_money.amount`')
  // The answer is `{ "errors": […], "refund": {…} }`: the refund is the record, and not the error.
  expect(action(drafts, 'POST /v2/refunds').object).toBe('payment-refund')
  expect(object(drafts, 'error')).toBeUndefined()
  expect(read(drafts, 'GET /v2/payments').object).toBe('payment')
})

test('GitHub: what belongs together is found by the paths', async () => {
  const drafts = await draftsOf(unpacked('github'), { choose: ['PUT /repos/{owner}/{repo}/issues/{issue_number}/lock', 'DELETE /repos/{owner}/{repo}/issues/{issue_number}/lock', 'DELETE /repos/{owner}/{repo}', 'PUT /repos/{owner}/{repo}/collaborators/{username}', 'PATCH /repos/{owner}/{repo}/issues/{issue_number}'] })
  expect(drafts.finds.filter(({ kind }) => kind === 'action').map(({ content }) => content['id'])).toEqual(['repos-delete', 'repos-add-collaborator', 'issues-update', 'issues-lock', 'issues-unlock'])
  expect(pointsOf(drafts, 'issues-lock', 'way_back')[0]!.value).toBe('issues-unlock')
  expect(pointsOf(drafts, 'repos-delete', 'effect')[0]!.reason).toBe('What is deleted is gone.')
  expect(pointsOf(drafts, 'repos-add-collaborator', 'rights')[0]!.text).toContain('`permission`')
})
