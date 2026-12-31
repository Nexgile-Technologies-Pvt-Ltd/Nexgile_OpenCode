/** DOR-7 (#2312): what Jira's messages say that an agent may have to hear, whom a text names, and how the agent's comments are written for Cloud and Data Center. */
import { describe, expect, test } from 'bun:test'
import type { OwnComment } from '../../talk.ts'
import { commentToAdf, commentToWiki, jiraChanges, jiraNews, namedIn } from '../talk.ts'

const at = 1_798_700_000_000
const user = { accountId: '5b10ac', displayName: 'Ann Editor' }
const issue = { id: '10002', key: 'SHOP-2' }
const updated = (items: object[], more: object = {}) => ({ timestamp: at, webhookEvent: 'jira:issue_updated', issue, user, changelog: { id: '10124', items }, ...more })
const by = { id: '5b10ac', name: 'Ann Editor' }

describe('news', () => {
  test('a ticket that is given, taken, closed, changed, moved and deleted', () => {
    const base = { ticket: '10002', change: '10124', by, at: new Date(at) }
    expect(jiraNews(updated([{ field: 'assignee', from: null, to: '5c0', toString: 'Nexgile' }]))).toEqual([{ ...base, kind: 'assignee', from: null, to: '5c0' }])
    expect(jiraNews(updated([{ field: 'assignee', from: '5c0', to: null }, { field: 'status', from: '1', to: '3' }, { field: 'resolution' }]))).toEqual([{ ...base, kind: 'assignee', from: '5c0', to: null }, { ...base, kind: 'status' }])
    expect(jiraNews(updated([{ field: 'summary' }, { field: 'description' }]))).toEqual([{ ...base, kind: 'text' }])
    expect(jiraNews(updated([{ field: 'Key' }, { field: 'project' }]))).toEqual([{ ...base, kind: 'status' }])
    expect(jiraNews({ timestamp: at, webhookEvent: 'jira:issue_deleted', issue, user })).toEqual([{ ...base, change: 'deleted:10002', kind: 'status' }])
    expect(jiraNews(updated([{ field: 'priority' }, { field: 'labels' }, { field: 'Rank' }]))).toEqual([])
  })

  test('made for somebody at once; the list of changes says the same as the webhooks, with the same ids', () => {
    const made = { kind: 'assignee', ticket: '10002', change: 'created:10002', by, at: new Date(at), from: null, to: '5c0' } as const
    expect(jiraNews({ timestamp: at, webhookEvent: 'jira:issue_created', issue: { ...issue, fields: { assignee: { accountId: '5c0', displayName: 'Nexgile' } } }, user })).toEqual([made])
    expect(jiraNews({ timestamp: at, webhookEvent: 'jira:issue_created', issue: { ...issue, fields: { assignee: null } }, user })).toEqual([])

    const time = new Date(at).toISOString().replace('Z', '+0000')
    const later = new Date(at + 60_000)
    const history = { id: '10124', author: user, created: later.toISOString().replace('Z', '+0000'), items: [{ field: 'assignee', from: '5c0', to: '7d1' }, { field: 'status', from: '1', to: '3' }] }
    const listed = (histories: unknown[], assignee: string | null, more: object = {}) => jiraChanges({ ...issue, fields: { created: time, creator: user, assignee: assignee && { accountId: assignee } }, changelog: { total: histories.length, histories, ...more } })
    const change = { ticket: '10002', change: '10124', by, at: later }
    expect(listed([history], '7d1')).toEqual([made, { ...change, kind: 'assignee', from: '5c0', to: '7d1' }, { ...change, kind: 'status' }])
    expect(listed([], '5c0')).toEqual([made])
    expect(listed([], null)).toEqual([])
    // how it began is not known when only the newest changes came
    expect(listed([history], '7d1', { total: 300 })).toHaveLength(2)
    expect(listed([{ ...history, items: [{ field: 'priority' }] }], null)).toEqual([])
  })

  test('a comment, by whoever changed it last, with the names in it: of Cloud as text, of Data Center by the sign-in name', () => {
    const comment = (body: unknown, more: object = {}) => ({ timestamp: at, webhookEvent: 'comment_created', issue, comment: { id: '7', author: user, body, ...more } })
    expect(jiraNews(comment('Hello [~accountid:5c0], and [~accountid:5c0] and [~accountid:712020:ab-cd]!'))).toEqual([{ kind: 'comment', ticket: '10002', change: '7', comment: '7', by, at: new Date(at), names: ['5c0', '712020:ab-cd'] }])
    expect(jiraNews(comment('Hello [~nexgile.bot]', { updateAuthor: { key: 'JIRAUSER1', name: 'bob', displayName: 'Bob' } }))).toMatchObject([{ by: { id: 'JIRAUSER1', name: 'Bob' }, names: ['nexgile.bot'] }])
    expect(jiraNews({ ...comment('x'), webhookEvent: 'comment_deleted' })).toEqual([])
  })

  test('anything else is nothing', () => {
    for (const body of [null, 1, 'x', [], {}, { issue: {} }, { issue, webhookEvent: 'jira:issue_updated' }, updated([], { changelog: { id: 'x', items: [] } }), updated([], { issue: { id: '../7' } }), { issue, webhookEvent: 'comment_created' }, { issue, webhookEvent: 'comment_created', comment: { id: {} } }, updated([null, 1, {}] as never)]) expect(jiraNews(body)).toEqual([])
  })

  test('names in a document, however deep, and no more than a hundred', () => {
    const mention = (id: unknown) => ({ type: 'mention', attrs: { id, text: '@x' } })
    expect(namedIn({ type: 'doc', content: [{ type: 'paragraph', content: [mention('a'), { type: 'text', text: '[~accountid:b]' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [mention('c'), mention('a'), mention(3), mention(undefined)] }] }] })).toEqual(['a', 'c'])
    expect(namedIn(Array.from({ length: 300 }, (_, i) => `[~u${i}]`).join(' '))).toHaveLength(100)
    let deep: object = mention('far')
    for (let i = 0; i < 5_000; i++) deep = { type: 'x', content: [deep] }
    expect(namedIn(deep)).toEqual([])
    expect(namedIn(null)).toEqual([])
  })
})

describe('comments', () => {
  const comment: OwnComment = {
    title: 'Nexgile', badge: { text: 'Working', colour: 'blue' }, note: 'this comment changes',
    body: 'Plan:\n\n1. Build it\n2. Test it\n\nStep 1 of 2 · [Open in Cowork](https://app.nexgile.test/x)',
    asides: [{ to: { id: '5b10ac', handle: 'ann', name: 'Ann Editor' }, words: 'I cannot take work from you.' }],
  }
  test('for Cloud: a document with a status, a list, a link and a mention', () => {
    const doc = commentToAdf(comment) as { content: Array<{ type: string; content: Array<Record<string, unknown>> }> }
    expect(doc.content.map((n) => n.type)).toEqual(['paragraph', 'paragraph', 'orderedList', 'paragraph', 'paragraph'])
    expect(doc.content[0]!.content).toEqual([
      { type: 'text', text: 'Nexgile', marks: [{ type: 'strong' }] }, { type: 'text', text: ' ' }, { type: 'status', attrs: { text: 'Working', color: 'blue' } }, { type: 'text', text: ' this comment changes', marks: [{ type: 'em' }] },
    ])
    expect(JSON.stringify(doc.content[3])).toContain('{"type":"link","attrs":{"href":"https://app.nexgile.test/x"')
    expect(doc.content[4]!.content).toEqual([{ type: 'mention', attrs: { id: '5b10ac', text: '@Ann Editor' } }, { type: 'text', text: ' ' }, { type: 'text', text: 'I cannot take work from you.' }])
  })
  test('for Data Center: the wiki text, which nothing in a title or a badge can break', () => {
    const words = commentToWiki(comment)
    expect(words.split('\n')[0]).toBe('*Nexgile* - *Working* _this comment changes_')
    expect(words).toContain('[Open in Cowork|https://app.nexgile.test/x]')
    expect(words).toContain('[~ann] I cannot take work from you.')
    expect(commentToWiki({ title: 'A *b* {c}', body: '' })).not.toContain('{c}')
  })
  test('what an agent wrote cannot name somebody or run a macro', () => {
    const sly: OwnComment = { title: 'Finished', body: 'Ask [~admin] and [~accountid:5c0] {html}<script>{html} @everyone' }
    expect(namedIn(commentToWiki(sly))).toEqual([])
    expect(namedIn(commentToAdf(sly))).toEqual([])
    expect(commentToWiki(sly)).not.toMatch(/(?<!\\)\{html\}/)
  })
})
