/** What Jira wants of a new ticket, and what it gets: by the documented answers of Cloud and of Data Center, against the made-up Jiras. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createFakeJira, type FakeJira, type JiraPerson } from '../../../../test/fakes/fake-jira.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { openSession } from '../../../knowledge/connections/session.ts'
import type { FieldValues, WantedField } from '../../new-fields.ts'
import type { TicketWriter } from '../../writer.ts'
import { jiraWriter } from '../writer.ts'

const TYPES = 'com.atlassian.jira.plugin.system.customfieldtypes:'
let server: SourceServer
let shop: Record<'cloud' | 'own', string>
let cloud: FakeJira
let own: FakeJira
afterEach(() => server?.stop())

let who: Record<'cloud' | 'own', JiraPerson>
beforeEach(() => {
  cloud = createFakeJira({})
  own = createFakeJira({ product: 'datacenter' })
  who = { cloud: cloud.person('Mia', 'mia@fabrikam.test', { editor: true }), own: own.person('Mia', 'mia@fabrikam.test', { editor: true, username: 'mia.m' }) }
  for (const jira of [cloud, own]) {
    jira.field({ id: 'customfield_10101', name: 'Cost centre', type: 'option', custom: `${TYPES}select` })
    jira.field({ id: 'customfield_10102', name: 'Teams', type: 'array', items: 'option', custom: `${TYPES}multicheckboxes` })
    jira.field({ id: 'customfield_10103', name: 'Reason', type: 'string', custom: `${TYPES}textarea` })
    jira.field({ id: 'customfield_10104', name: 'Reference', type: 'string', custom: `${TYPES}textfield` })
    jira.field({ id: 'customfield_10105', name: 'Effort', type: 'number', custom: `${TYPES}float` })
    jira.field({ id: 'customfield_10106', name: 'Go live', type: 'date', custom: `${TYPES}datepicker` })
    jira.field({ id: 'customfield_10107', name: 'Window', type: 'datetime', custom: `${TYPES}datetime` })
    jira.field({ id: 'customfield_10108', name: 'Tags', type: 'array', items: 'string', custom: `${TYPES}labels` })
    jira.field({ id: 'customfield_10109', name: 'Approver', type: 'user', custom: `${TYPES}userpicker` })
    jira.field({ id: 'customfield_10110', name: 'System', type: 'option-with-child', custom: `${TYPES}cascadingselect` })
    jira.field({ id: 'customfield_10111', name: 'Assets', type: 'array', items: 'cmdb-object-field', custom: 'com.atlassian.jira.plugins.cmdb:cmdb-object-cftype' })
  }
  shop = { cloud: cloud.project('SHOP', 'Shop').id, own: own.project('SHOP', 'Shop').id }
})
async function writerOf(jira: FakeJira): Promise<TicketWriter> {
  const token = 'writes'
  jira.token(token, jira === cloud ? { account: who.cloud, scopes: ['read:jira-work', 'write:jira-work'] } : { account: who.own })
  server = await serveSources([jira])
  return jiraWriter(openSession(jira === cloud ? 'jira_cloud' : 'jira_datacenter', { address: jira.address, credential: 'token', places: [] }, { token }, { version: '1', now: Date.now, rules: { resolve: async () => ['93.184.215.14'], fetch: (input, init) => server.ask(input, init) } }))
}
const typeId = (jira: FakeJira, name: string) => jira.typeId(name)
const said = (fields: readonly WantedField[]) => fields.map((f) => [f.name, f.kind, f.required, f.options.map((o) => o.name)])
const optionId = (fields: readonly WantedField[], field: string, option: string) => fields.find((f) => f.name === field)!.options.find((o) => o.name === option)!.id

const ALL = [
  { id: 'customfield_10101', required: true, options: ['4100 Sales', '4200 Service'] },
  { id: 'customfield_10102', required: true, options: ['Web', 'Billing'] },
  { id: 'customfield_10103', required: true },
  { id: 'customfield_10104', required: true },
  { id: 'customfield_10105', required: true },
  { id: 'customfield_10106', required: true },
  { id: 'customfield_10107', required: true },
  { id: 'customfield_10108', required: true },
  { id: 'customfield_10109', required: true },
  { id: 'customfield_10110', required: true, options: [{ name: 'SAP', below: ['Finance', 'Stock'] }] },
  { id: 'components', options: ['Checkout', 'Search'] },
]

describe('what a project wants', () => {
  for (const product of ['cloud', 'own'] as const) {
    test(`${product}: the mandatory fields without a default, each by its kind, and the components; nothing that Nexgile or Jira fills in`, async () => {
      const jira = product === 'cloud' ? cloud : own
      jira.createScreen('SHOP', [...ALL, { id: 'duedate' }, { id: 'priority', required: true, hasDefault: true }])
      const project = shop[product]
      const to = await writerOf(jira)
      const fields = await to.wants(project, typeId(jira, 'Story'))
      expect(said(fields)).toEqual([
        ['Cost centre', 'choice', true, ['4100 Sales', '4200 Service']], ['Teams', 'choices', true, ['Web', 'Billing']], ['Reason', 'text', true, []], ['Reference', 'text', true, []], ['Effort', 'number', true, []],
        ['Go live', 'date', true, []], ['Window', 'date', true, []], ['Tags', 'words', true, []], ['Approver', 'person', true, []], ['System', 'choice', true, ['SAP', 'SAP – Finance', 'SAP – Stock']], ['Components', 'choices', false, ['Checkout', 'Search']],
      ])
      // an epic of Data Center wants its name too, and a sub-task its story: both are known here
      expect(said(await to.wants(project, typeId(jira, 'Epic')))).toHaveLength(ALL.length)
      expect(said(await to.wants(project, typeId(jira, 'Sub-task')))).toHaveLength(ALL.length)
    })

    test(`${product}: a ticket with a value for each field, in the form of the product`, async () => {
      const jira = product === 'cloud' ? cloud : own
      jira.createScreen('SHOP', ALL)
      const project = shop[product]
      const to = await writerOf(jira)
      const story = typeId(jira, 'Story')
      const bare = await to.create({ project, type: story, title: 'Pay', purpose: 'By card.' })
      expect(bare).toMatchObject({ gone: false, words: expect.stringContaining('Cost centre is required.'), wants: ALL.filter((f) => f.required).map((f) => f.id) })
      const fields = await to.wants(project, story)
      const values: FieldValues = {
        customfield_10101: [optionId(fields, 'Cost centre', '4200 Service')], customfield_10102: [optionId(fields, 'Teams', 'Web'), optionId(fields, 'Teams', 'Billing')], customfield_10103: ['Law\n\nand order'], customfield_10104: ['REF-1'],
        customfield_10105: ['3.5'], customfield_10106: ['2027-01-31'], customfield_10107: ['2027-01-31'], customfield_10108: ['pay, card'], customfield_10109: [product === 'cloud' ? who.cloud.accountId : who.own.key],
        customfield_10110: [optionId(fields, 'System', 'SAP – Stock')], components: [optionId(fields, 'Components', 'Search')], customfield_99999: ['of another project'],
      }
      const made = await to.create({ project, type: story, title: 'Pay', purpose: 'By card.', fields: values })
      expect(made).toEqual({ id: expect.any(String), key: 'SHOP-1' })
      const [parent, child] = optionId(fields, 'System', 'SAP – Stock').split('/')
      expect(jira.fieldsOf('SHOP-1')).toEqual({
        components: ['Search'],
        customfield_10101: { id: values.customfield_10101![0] }, customfield_10102: values.customfield_10102!.map((id) => ({ id })),
        customfield_10103: product === 'cloud' ? { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Law' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'and order' }] }] } : 'Law\n\nand order',
        customfield_10104: 'REF-1', customfield_10105: 3.5, customfield_10106: '2027-01-31', customfield_10107: '2027-01-31T10:00:00.000+0000', customfield_10108: ['pay', 'card'],
        customfield_10109: product === 'cloud' ? { accountId: who.cloud.accountId } : { name: 'mia.m' }, customfield_10110: { id: parent, child: { id: child } },
      })
    })
  }

  test('a field that only a rule of the workflow wants is asked for once a ticket was refused for it; one that cannot be filled in here is named', async () => {
    cloud.createScreen('SHOP', [{ id: 'customfield_10104', byRule: true }, { id: 'customfield_10111', required: true, types: ['Bug'] }])
    const to = await writerOf(cloud)
    const story = typeId(cloud, 'Story')
    expect(await to.wants(shop.cloud, story)).toEqual([])
    const refused = await to.create({ project: shop.cloud, type: story, title: 'Pay', purpose: '' })
    expect(refused).toMatchObject({ words: 'Reference is required.', wants: ['customfield_10104'] })
    expect(said(await to.wants(shop.cloud, story, ['customfield_10104']))).toEqual([['Reference', 'text', true, []]])
    expect(await to.create({ project: shop.cloud, type: story, title: 'Pay', purpose: '', fields: { customfield_10104: ['REF-1'] } })).toMatchObject({ key: 'SHOP-1' })
    expect(said(await to.wants(shop.cloud, typeId(cloud, 'Bug')))).toEqual([['Assets', 'other', true, []]])
    // refused for what was said: nothing new to ask for
    const wrong = await to.create({ project: shop.cloud, type: story, title: 'x'.repeat(300), purpose: '', fields: { customfield_10104: ['REF-1'] } })
    expect(wrong).not.toHaveProperty('wants')
  })

  for (const product of ['cloud', 'own'] as const) {
    test(`${product}: a project that wants a text in each ticket gets the title as text of an item that says no more`, async () => {
      const jira = product === 'cloud' ? cloud : own
      jira.createScreen('SHOP', [{ id: 'description', required: true }])
      const [to, project, type] = [await writerOf(jira), shop[product], typeId(jira, 'Story')]
      expect(await to.create({ project, type, title: 'Pay by card', purpose: '' })).toMatchObject({ key: 'SHOP-1' })
      expect(jira.see('SHOP-1')).toMatchObject({ title: 'Pay by card', text: 'Pay by card' })
      expect(await to.create({ project, type, title: 'Pay by card', purpose: 'For the shop.' })).toMatchObject({ key: 'SHOP-2' })
      expect(jira.see('SHOP-2').text).toBe('For the shop.')
      // a field that a person has to say something for is still named
      jira.createScreen('SHOP', [{ id: 'description', required: true }, { id: 'customfield_10104', required: true }])
      expect(await to.create({ project, type, title: 'Pay', purpose: '' })).toMatchObject({ words: 'Reference is required.', wants: ['customfield_10104'] })
    })
  }

  test('nothing is asked for without values, and a Jira that does not tell its fields wants none', async () => {
    const to = await writerOf(own)
    await to.create({ project: shop.own, type: typeId(own, 'Task'), title: 'Pay', purpose: '' })
    expect(server.seen.filter((r) => r.path.includes('createmeta'))).toEqual([])
    server.fail({ path: 'createmeta' }, { kind: 'status', status: 404 })
    expect(await to.wants(shop.own, typeId(own, 'Task'))).toEqual([])
  })
})
