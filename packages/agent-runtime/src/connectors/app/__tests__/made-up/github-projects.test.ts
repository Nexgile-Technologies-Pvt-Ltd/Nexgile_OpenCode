/** Projects of GitHub: finding and reading them, what is in one, putting an issue into one and taking it out, and one field of an entry. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { AtGithub, SHOP } from './github-world.ts'

const hub = new AtGithub()
const project = 'acme/1'
const board = (name = project): any => hub.state().projects.find((one: any) => one.project === name)
const entryOf = (what: string): any => board().entries.find((one: any) => one.what === what)
const list = (query?: string, more: JsonObject = {}): Promise<any[]> => hub.done('list-project-entries', { project, ...(query !== undefined && { query }), ...more })
const titles = async (query?: string): Promise<unknown[]> => (await list(query)).map(({ title }) => title)

describe('finding and reading', () => {
  test('of an organisation, by words and by state, and only what the account sees', async () => {
    const all = await hub.done('find-projects', { owner: 'acme' })
    expect(all).toMatchObject([{ project, title: 'The shop this year', about: 'What we do, and when', isPublic: false, isClosed: false, link: 'https://github.com/orgs/acme/projects/1' }, { project: 'acme/2', isClosed: true }])
    expect(await hub.done('find-projects', { owner: 'acme', isClosed: false })).toHaveLength(1)
    expect(await hub.done('find-projects', { owner: 'acme', words: 'last year' })).toMatchObject([{ project: 'acme/2' }])
    expect(await hub.done<unknown>('find-projects', { owner: 'mia' })).toEqual([])
    hub.be('mia')
    expect(await hub.done('find-projects', { owner: '@mia' })).toMatchObject([{ project: 'mia/1', link: 'https://github.com/users/mia/projects/1' }])
    await hub.refused('find-projects', { owner: 'nobody-here' }, /knows no organisation and nobody with the name "nobody-here"/)
  })
  test('one with its fields and their choices, also by its address', async () => {
    const one = await hub.done('read-project', { project: 'https://github.com/orgs/acme/projects/1/views/2?pane=issue' })
    expect(one).toMatchObject({ project, text: '# The shop\n\nWe look at it every Monday.\n', entries: 5 })
    expect(one.fields.filter(({ kind }: any) => kind !== 'fixed')).toEqual([
      { field: 'Status', kind: 'choice', choices: [{ value: 'Todo', from: null, days: null }, { value: 'In progress', from: null, days: null }, { value: 'Done', from: null, days: null }] },
      { field: 'Sprint', kind: 'iteration', choices: [{ value: 'Sprint 2', from: '2027-03-26', days: 14 }, { value: 'Sprint 3', from: '2027-04-09', days: 14 }, { value: 'Sprint 1', from: '2027-03-12', days: 14 }] },
      { field: 'Effort', kind: 'number', choices: [] }, { field: 'Ship by', kind: 'date', choices: [] }, { field: 'Remark', kind: 'text', choices: [] },
    ])
  })
  test('one that is not there, that the account may not see, or that is no number', async () => {
    expect(await hub.tried('read-project', { project: 'acme/99' })).toMatchObject({ code: 'not_found' })
    expect(await hub.tried('read-project', { project: 'mia/1' })).toMatchObject({ code: 'not_found' })
    for (const wrong of ['acme', '3', 'acme/0', 'acme/x', 'acme/1/2/3 x', 'https://github.com/acme/shop/issues/2']) expect(await hub.tried('read-project', { project: wrong })).toMatchObject({ kind: 'refused' })
    await hub.do('rights', { projects: 'none' })
    expect(await hub.tried('read-project', { project })).toMatchObject({ code: 'not_allowed' })
  })
})

describe('what is in one', () => {
  test('issues, pull requests and notes with their values, and what is hidden stays hidden', async () => {
    const all = await list()
    expect(all.map(({ kind, repo, number, title, state }) => [kind, repo, number, title, state])).toEqual([
      ['issue', SHOP, 2, 'A payment over 1,000 € fails', 'open'], ['issue', SHOP, 3, 'Pay with an invoice', 'open'], ['pull_request', SHOP, 5, 'Round the total', 'open'], ['hidden', null, null, null, null], ['note', null, null, 'Ask the bank about fees', null],
    ])
    expect(all[0]).toMatchObject({ people: ['mia'], values: [{ field: 'Status', value: 'In progress' }, { field: 'Sprint', value: 'Sprint 2' }, { field: 'Effort', value: '3' }], link: 'https://github.com/acme/shop/issues/2' })
    expect(all[3]).toMatchObject({ people: [], values: [], link: null })
  })
  test('only those that a filter wants, in the words of GitHub', async () => {
    expect(await titles('status:"In progress" is:issue')).toEqual(['A payment over 1,000 € fails'])
    expect(await titles('no:sprint status:Todo -is:draft')).toEqual(['Pay with an invoice', null])
    expect(await titles('assignee:mia')).toEqual(['A payment over 1,000 € fails'])
    expect(await titles('ship-by:2027-03-01')).toEqual(['Pay with an invoice'])
    expect(await titles('status:Never')).toEqual([])
  })
  test('more than a page', async () => {
    for (let n = 0; n < 120; n++) await hub.do('project_entry', { note: `Note ${n}` })
    expect(await hub.done('list-project-entries', { project }, { limit: 300 })).toHaveLength(125)
    expect((await hub.answered('list-project-entries', { project }, { limit: 3 })) as any).toMatchObject({ more: true, output: { length: 3 } })
  })
})

describe('putting something in and taking it out', () => {
  test('an issue goes in once', async () => {
    await hub.done('make-issue', { repo: SHOP, title: 'New prices' })
    const made = await hub.done('add-to-project', { project, repo: SHOP, issue: 6 })
    expect(made).toEqual({ project, entry: expect.stringMatching(/^PVTI_/), wasThere: false })
    const again = (await hub.answered('add-to-project', { project, repo: SHOP, issue: 6 })) as any
    expect(again).toMatchObject({ output: { entry: made.entry, wasThere: true }, notes: ['It was in this project already.'] })
    expect(board().entries.filter(({ what }: any) => what === `${SHOP}#6`)).toHaveLength(1)
  })
  test('what cannot be', async () => {
    await hub.refused('add-to-project', { project, repo: SHOP, issue: 4 }, /into the archive/)
    await hub.refused('add-to-project', { project: 'acme/2', repo: SHOP, issue: 2 }, /is closed/)
    expect(await hub.tried('add-to-project', { project, repo: SHOP, issue: 99 })).toMatchObject({ code: 'not_found' })
    expect(await hub.tried('add-to-project', { project, repo: 'acme/payroll', issue: 1 })).toMatchObject({ code: 'not_found' })
    hub.be('victor')
    await hub.refused('add-to-project', { project, repo: 'acme/tools', issue: 1 }, /does not have permission/, 'not_allowed')
  })
  test('out again, by its entry or by the issue, and the issue stays', async () => {
    await hub.done('take-out-of-project', { project, repo: SHOP, issue: 2 })
    await hub.done('take-out-of-project', { project, entry: entryOf(`${SHOP}#3`).entry })
    expect(entryOf(`${SHOP}#2`)).toBeUndefined()
    expect(entryOf(`${SHOP}#3`)).toBeUndefined()
    expect((await hub.done('read-issue', { repo: SHOP, issue: 2 })).state).toBe('open')
    await hub.refused('take-out-of-project', { project, repo: SHOP, issue: 2 }, /is not in the project/)
  })
  test('a person says yes first, and a note does not go', async () => {
    expect(hub.connector.asksFirst!({ operation: { app: 'github', action: 'take-out-of-project', version: '1' }, input: { project, repo: SHOP, issue: 2 } })).toEqual(['deletes'])
    await hub.refused('take-out-of-project', { project, entry: entryOf('Ask the bank about fees').entry }, /it would be lost/)
  })
  test('which one is meant', async () => {
    const { entry } = entryOf(`${SHOP}#2`)
    const other = (await hub.do('project', { title: 'Another', person: 'eddie' })).project
    await hub.refused('take-out-of-project', { project }, /Name the "entry", or the "repo" and the "issue"/)
    await hub.refused('take-out-of-project', { project, entry, repo: SHOP, issue: 2 }, /and not both/)
    await hub.refused('take-out-of-project', { project: other, entry }, /has to be an entry of this project/)
    await hub.refused('take-out-of-project', { project, entry: 'PVTI_1' }, /is not in the project/)
    await hub.refused('take-out-of-project', { project, entry: '"} } mutation' }, /has to be an entry of this project/)
  })
  test('lost answers', async () => {
    expect(await hub.lost('add-to-project', { project, repo: 'acme/tools', issue: 1 }, 'POST', '/graphql')).toMatchObject({ kind: 'found', output: { project, wasThere: false } })
    expect(await hub.lost('take-out-of-project', { project, repo: 'acme/tools', issue: 1 }, 'POST', '/graphql')).toMatchObject({ kind: 'found' })
    expect(await hub.lost('take-out-of-project', { project, entry: entryOf(`${SHOP}#2`).entry }, 'POST', '/graphql')).toMatchObject({ kind: 'found' })
  })
})

describe('one field of an entry', () => {
  const set = (field: string, value: string | null, more: JsonObject = {}) => hub.done('change-field-in-project', { project, repo: SHOP, issue: 2, field, value, ...more })
  test('each kind, by its name, and empty', async () => {
    expect(await set('status', 'done')).toEqual({ project, entry: entryOf(`${SHOP}#2`).entry, field: 'Status', value: 'Done', was: 'In progress' })
    await set('Effort', '8.5')
    await set('Ship by', '2027-04-30')
    await set('Remark', 'Ask "Mia" first')
    expect(await set('Sprint', '@next')).toMatchObject({ value: 'Sprint 3', was: 'Sprint 2' })
    expect(entryOf(`${SHOP}#2`).values).toEqual({ Status: 'Done', Effort: 8.5, 'Ship by': '2027-04-30', Remark: 'Ask "Mia" first', Sprint: 'Sprint 3' })
    expect((await set('Sprint', '@current')).value).toBe('Sprint 2')
    expect(await set('Remark', null)).toMatchObject({ value: null, was: 'Ask "Mia" first' })
    expect(entryOf(`${SHOP}#2`).values).not.toHaveProperty('Remark')
  })
  test('what does not fit is refused with what does', async () => {
    const no = (field: string, value: string, words: RegExp) => hub.refused('change-field-in-project', { project, repo: SHOP, issue: 2, field, value }, words)
    await no('Status', 'Finished', /"Status" has no "Finished"\. It has: "Todo", "In progress", "Done"/)
    await no('Effort', 'much', /a number, such as 12\.5/)
    await no('Effort', '1234567890123456789', /a number with fewer digits, because GitHub would keep another one/)
    await no('Ship by', '30.4.2027', /a day, such as "2027-04-30"/)
    await no('Ship by', '2027-02-30', /a day, such as "2027-04-30"/)
    await no('Sprint', 'Sprint 9', /It has: "Sprint 2", "Sprint 3", "Sprint 1"/)
    await no('Colour', 'red', /has no field "Colour"\. Its fields: "Status", "Sprint", "Effort", "Ship by", "Remark"/)
    await no('Labels', 'bug', /belongs to the issue/)
    await hub.refused('change-field-in-project', { project, repo: SHOP, issue: 4, field: 'Status', value: 'Todo', entry: 'x' }, /and not both/)
    await hub.refused('change-field-in-project', { project: 'acme/2', repo: SHOP, issue: 2, field: 'Status', value: 'Todo' }, /is closed/)
    await hub.refused('change-field-in-project', { project, repo: 'acme/tools', issue: 1, field: 'Status', value: 'Todo' }, /"add-to-project" puts it there/)
  })
  test('somebody else has changed it since it was read', async () => {
    await hub.do('project_entry', { issue: `${SHOP}#2`, values: { Status: 'Done' } })
    await hub.refused('change-field-in-project', { project, repo: SHOP, issue: 2, field: 'Status', value: 'Todo', was: 'In progress' }, /"Done" stands there now/, 'version_changed')
    await set('Status', 'Todo', { was: 'Done' })
    // "was: null" wants an empty one
    await hub.refused('change-field-in-project', { project, repo: SHOP, issue: 2, field: 'Status', value: 'Done', was: null }, /"Todo" stands there now/, 'version_changed')
    await set('Remark', 'x', { was: null })
  })
  test('the answer is lost', async () => {
    const input = { project, repo: SHOP, issue: 3, field: 'Status', value: 'Done' }
    expect(await hub.lost('change-field-in-project', input, 'POST', '/graphql')).toMatchObject({ kind: 'found', output: { value: 'Done' } })
    expect(await hub.lost('change-field-in-project', { ...input, value: null }, 'POST', '/graphql')).toMatchObject({ kind: 'found', output: { value: null } })
  })
  test('whoever may only see it', async () => {
    hub.be('victor')
    await hub.refused('change-field-in-project', { project, repo: SHOP, issue: 2, field: 'Status', value: 'Done' }, /does not have permission/, 'not_allowed')
    hub.be('eddie')
    await hub.do('rights', { projects: 'read' })
    await hub.refused('change-field-in-project', { project, repo: SHOP, issue: 2, field: 'Status', value: 'Done' }, /Resource not accessible/, 'not_allowed')
  })
})
