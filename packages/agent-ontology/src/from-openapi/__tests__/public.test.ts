/** The drafts of three large public files. public/README.md says where they are from, with their versions and licences. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { describe, expect, test } from 'bun:test'
import type { ObjectLink } from '@nexgile/agent-spec/schema'
import { processorTime } from '../../__tests__/processor-time.ts'
import { EMPTY_MAP, mergeDrafts } from '../../entry/index.ts'
import { draftFromOpenApi, operationsIn, type OpenApiDrafts } from '../index.ts'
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
    const places = drafts.finds.filter(({ kind }) => kind === 'read' || kind === 'action').map(({ content }) => (content['source'] as { place: string }).place)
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

/** For each thing, the fields that name it. */
function linksOf(drafts: OpenApiDrafts): Record<string, string> {
  const links = drafts.finds.filter(({ kind }) => kind === 'link').map(({ content }) => content as unknown as ObjectLink).map(({ from, to }) => ({ from: `${from.object}.${from.fields.join()}`, to: to.object }))
  return Object.fromEntries([...Map.groupBy(links, ({ to }) => to)].map(([to, all]) => [to, all.map(({ from }) => from).join(' ')]))
}

test('links of the payment service, whose fields end in `_id`: each was held against the words of the file for this field', async () => {
  const drafts = await draftsOf(unpacked('square'))
  expect(linksOf(drafts)).toEqual({
    'bank-account': 'v1-settlement.bank_account_id',
    'card': 'subscription.card_id',
    'catalog-object': 'inventory-count.catalog_object_id inventory-adjustment.catalog_object_id inventory-transfer.catalog_object_id',
    'customer': 'booking.customer_id card.customer_id loyalty-account.customer_id order.customer_id payment.customer_id subscription.customer_id',
    'dispute': 'dispute-evidence.dispute_id',
    'employee': 'shift.employee_id payment.employee_id cash-drawer-shift.closing_employee_id cash-drawer-shift.ending_employee_id cash-drawer-shift.opening_employee_id cash-drawer-shift-event.employee_id inventory-adjustment.employee_id inventory-transfer.employee_id employee-wage.employee_id',
    'gift-card': 'gift-card-activity.gift_card_id',
    'location': 'refund.location_id booking.location_id device-code.location_id dispute.location_id gift-card-activity.location_id inventory-count.location_id invoice.location_id break-type.location_id shift.location_id transaction.location_id order.location_id payment.location_id payment-refund.location_id subscription.location_id terminal-checkout.location_id terminal-refund.location_id bank-account.location_id inventory-adjustment.location_id inventory-transfer.from_location_id inventory-transfer.to_location_id merchant.main_location_id',
    'loyalty-account': 'loyalty-reward.loyalty_account_id',
    'loyalty-program': 'loyalty-account.program_id',
    'merchant': 'location.merchant_id v1-payment.merchant_id',
    'order': 'invoice.order_id transaction.order_id loyalty-reward.order_id payment.order_id payment-refund.order_id terminal-refund.order_id',
    'payment': 'payment-refund.payment_id terminal-refund.payment_id',
    'payment-refund': 'terminal-refund.refund_id',
    'site': 'snippet.site_id',
    'subscription': 'invoice.subscription_id',
    'team-member': 'shift.team_member_id team-member-booking-profile.team_member_id team-member-wage.team_member_id',
    'transaction': 'refund.transaction_id inventory-adjustment.transaction_id',
    'v1-payment': 'v1-order.payment_id',
  })
  // `refund_id` can be the "Refund" of a transaction or the "Payment refund" that a read finds by it
  expect(drafts.open.filter(({ code }) => code === 'two_targets').map(({ entry, text }) => [entry!.id, /`(\w+)`/.exec(text)![1]])).toEqual([['inventory-adjustment', 'refund_id']])
})

test('few links in the files of GitHub and Jira, whose fields hold whole things in place of numbers, and each is right', async () => {
  expect(linksOf(await draftsOf(unpacked('github'), { choose: 'all' }))).toEqual({
    'check-suite': 'workflow-run.check_suite_id',
    'installation': 'hook-delivery.installation_id',
    'integration': 'installation.app_slug user-stat.integration_id',
    'issue': 'issue-suggestion.issue_id',
    'issue-event': 'issue-suggestion.issue_event_id',
    'issue-field': 'projects-v2-field.issue_field_id',
    'network-configuration': 'runner-groups-org.network_configuration_id network-setting.network_configuration_id',
    'pull-request-review': 'pull-request-review-comment.pull_request_review_id review-comment.pull_request_review_id',
    'runner': 'job-2.runner_id',
    'workflow': 'workflow-run.workflow_id',
    'workflow-run': 'job-2.run_id concurrency-group.run_id',
  })
  expect(linksOf(await draftsOf(unpacked('jira'), { choose: 'all' }))).toEqual({
    'issue': 'worklog.issueId',
    'project': 'project-component.project component-with-issue-count.project',
  })
}, 20_000)
