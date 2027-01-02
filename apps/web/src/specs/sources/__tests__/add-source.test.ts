/** TRC-1.3: what **Add source** checks before it sends anything, the request it makes, and what a person can choose from. */
import { describe, expect, test } from 'bun:test'
import { CreateRequirementSourceBody } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { comment, thread } from '../../comments/__tests__/fixtures'
import { ADD_KINDS, bodyOf, checkAdd, emptyValues, kindsToAdd, webAddress, type AddKind, type AddValues } from '../add-source'
import { commentChoices, documentChoices, fileChoices, quoteChoices, workItemChoices } from '../choices'
import type { SourcesClient } from '../store'
import { FILE, ORG, PROJECT } from './fixtures'

const t = (key: string, values?: Record<string, unknown>) => en(key, values)
const values = (kind: AddKind, over: Partial<AddValues> = {}): AddValues => ({ ...emptyValues('1.1', kind), ...over })
const FILE_CHOICE = { id: FILE, text: 'Refund policy.pdf', note: '', version: 3 }
const QUOTE = { id: 'q', text: 'A refund is paid within 14 days.', note: '', headingPath: ['Refunds', 'Periods'], version: 3 }

describe('the check of the form', () => {
  const missing = (v: AddValues) => Object.keys(checkAdd(v))
  test('what each kind needs, the place first', () => {
    expect(missing(emptyValues(null, 'knowledge'))).toEqual(['place', 'file'])
    expect(missing(values('knowledge', { file: FILE_CHOICE }))).toEqual(['quote'])
    expect(missing(values('knowledge', { file: FILE_CHOICE, quote: QUOTE }))).toEqual([])
    expect(missing(values('work_item'))).toEqual(['item'])
    expect(missing(values('comment'))).toEqual(['comment'])
    expect(missing(values('statement', { statement: '  a ' }))).toEqual(['statement'])
    expect(missing(values('statement', { statement: '決定した' }))).toEqual([])
    // JSY-3: the words are always asked for: without them nobody could say later whether the ticket still says it
    expect(missing(values('ticket'))).toEqual(['ticket', 'ticketQuote'])
    expect(missing(values('ticket', { ticket: 'our ticket', ticketQuote: 'x'.repeat(1001) }))).toEqual(['ticket', 'ticketQuote'])
    expect(missing(values('ticket', { ticket: 'https://fabrikam.atlassian.net/jira/your-work', ticketQuote: 'Yes.' }))).toEqual(['ticket'])
    expect(missing(values('ticket', { ticket: ' shop-14 ', ticketQuote: ' 決定 ' }))).toEqual([])
  })
  test('a web address: https is added, other schemes and nonsense are refused; characters are counted as people see them', () => {
    expect([webAddress(' example.com/a '), webAddress('http://example.com'), webAddress('')]).toEqual(['https://example.com/a', 'http://example.com', ''])
    for (const url of ['', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'not a page']) expect([url, missing(values('web', { url }))]).toEqual([url, ['url']])
    expect(missing(values('web', { url: 'example.com/regeln?a=ä' }))).toEqual([])
    expect(missing(values('statement', { statement: '🧾'.repeat(1000) }))).toEqual([])
    expect(missing(values('statement', { statement: '🧾'.repeat(1001) }))).toEqual(['statement'])
    expect(missing(values('web', { url: 'example.com', title: 'x'.repeat(5000), webQuote: 'x'.repeat(1001) }))).toEqual(['title', 'webQuote'])
  })
  test('the request says the version and the section the words were read in, and is one the service takes', () => {
    const bodies = [
      values('knowledge', { file: FILE_CHOICE, quote: QUOTE }),
      values('web', { url: 'example.com/law', title: ' The law ', webQuote: ' ' }),
      values('work_item', { item: { id: ORG, text: 'x', note: '' }, place: '1.2~1' }),
      values('comment', { comment: { id: ORG, text: 'x', note: '' }, place: '#introduction' }),
      values('statement', { statement: ' Decided on Monday ' }),
      values('ticket', { ticket: ' shop-14 ', ticketQuote: ' Refunds need an approval. ' }),
      values('ticket', { ticket: 'https://fabrikam.atlassian.net/browse/SHOP-14?focusedCommentId=10203&x=1#comment-10203', ticketQuote: 'Only over €500.' }),
    ].map(bodyOf)
    expect(bodies.map((b) => b.target)).toEqual([
      { kind: 'knowledge', fileId: FILE, version: 3, quote: QUOTE.text, section: 'Refunds > Periods' },
      { kind: 'web', url: 'https://example.com/law', title: 'The law' },
      { kind: 'work_item', workItemId: ORG },
      { kind: 'comment', commentId: ORG },
      { kind: 'statement', statement: 'Decided on Monday' },
      { kind: 'ticket', ticket: 'shop-14', quote: 'Refunds need an approval.' },
      { kind: 'ticket', ticket: 'SHOP-14', commentId: '10203', quote: 'Only over €500.' },
    ])
    for (const body of bodies) expect(CreateRequirementSourceBody.safeParse(body).success).toBe(true)
    // headings longer than the service takes: the last one, or none
    const long = bodyOf(values('knowledge', { file: FILE_CHOICE, quote: { ...QUOTE, headingPath: ['x'.repeat(700), 'Periods'] } })).target
    expect(long).toMatchObject({ section: 'Periods' })
    expect(bodyOf(values('knowledge', { file: FILE_CHOICE, quote: { ...QUOTE, headingPath: ['x'.repeat(700)] } })).target).not.toHaveProperty('section')
  })
})

describe('what can be chosen', () => {
  type Call = { id: string; input: { query?: Record<string, unknown> } }
  const answering = (answers: Record<string, unknown>) => {
    const calls: Call[] = []
    const client = {
      call: async (id: string, input: Call['input']) => {
        calls.push({ id, input })
        const answer = answers[id]
        if (answer instanceof Error) throw answer
        return answer
      },
    } as unknown as SourcesClient
    return { client, calls }
  }
  const file = (id: string, name: string, projectId: string | null, status = 'ready') => ({ id, name, projectId, status, currentVersion: 2 })
  const at = { orgId: ORG, projectId: PROJECT }

  test("the project's ready files before the organisation's; one list that fails leaves the other, both failing is a failure", async () => {
    const answers: Record<string, unknown> = {
      'specs.knowledge.project.list': { items: [file('a', 'Policy.pdf', PROJECT), file('b', 'Being read.pdf', PROJECT, 'processing')], nextCursor: null },
      'specs.knowledge.org.list': { items: [file('c', 'Policy.pdf', null)], nextCursor: 'x' },
    }
    const { client, calls } = answering(answers)
    const found = await fileChoices(client, at, ' policy ', t)
    expect([found.items.map((f) => f.id), found.more, new Set(found.items.map((f) => f.note)).size]).toEqual([['a', 'c'], true, 2])
    expect(calls.map((c) => c.input.query?.query)).toEqual(['policy', 'policy'])
    // SRC-8: of the organisation's files only those that count in this project
    expect(calls.map((c) => [c.id, c.input.query?.inProject])).toEqual([['specs.knowledge.project.list', undefined], ['specs.knowledge.org.list', PROJECT]])
    // for a list of the organisation, which every project may use: only those that count in all of them (#1692)
    calls.length = 0
    await fileChoices(client, { orgId: ORG, projectId: null }, '', t)
    expect(calls.map((c) => [c.id, c.input.query?.inProject])).toEqual([['specs.knowledge.org.list', 'every']])
    // SGN-10: the organisation's files are its members'
    calls.length = 0
    expect((await fileChoices(client, { ...at, isGuest: true }, '', t)).items.map((f) => f.id)).toEqual(['a'])
    expect(calls.map((c) => c.id)).toEqual(['specs.knowledge.project.list'])
    const down = new Error('down')
    answers['specs.knowledge.project.list'] = down
    expect((await fileChoices(client, at, '', t)).items.map((f) => f.id)).toEqual(['c'])
    // the files that are missing are said; those of a part that is switched off, or that the person may not see, are none
    expect((await fileChoices(client, at, '', t)).unread).toBe(down)
    answers['specs.knowledge.project.list'] = Object.assign(new Error('forbidden'), { status: 403, code: 'forbidden' })
    expect('unread' in (await fileChoices(client, at, '', t))).toBe(false)
    // with nothing in the other list nobody is told that there are none
    answers['specs.knowledge.project.list'] = down
    answers['specs.knowledge.org.list'] = { items: [], nextCursor: null }
    await expect(fileChoices(client, at, '', t)).rejects.toThrow('down')
    answers['specs.knowledge.org.list'] = new Error('down')
    await expect(fileChoices(client, at, '', t)).rejects.toThrow('down')
  })
  test('a file that fits is found behind pages of others that do not; a list without an end is not read to its end', async () => {
    const wiki = (f: { name: string }) => f.name.endsWith('.html')
    const uploads = (n: number) => Array.from({ length: n }, (_, i) => file(`u${i}`, `Upload ${i}.pdf`, PROJECT))
    const cursors: Array<string | undefined> = []
    const pages: Record<string, unknown> = {
      first: { items: uploads(25), nextCursor: 'second' },
      second: { items: [...uploads(99), file('w', 'Wiki page.html', PROJECT)], nextCursor: 'third' },
      third: { items: uploads(3), nextCursor: null },
    }
    let endless = false
    const client = {
      call: async (id: string, input: { query: { cursor?: string } }) => {
        if (id === 'specs.knowledge.org.list') return { items: [], nextCursor: null }
        cursors.push(input.query.cursor)
        return endless ? { items: uploads(100), nextCursor: 'again' } : pages[input.query.cursor ?? 'first']
      },
    } as unknown as SourcesClient
    const found = await fileChoices(client, at, '', t, wiki)
    expect([found.items.map((f) => f.id), found.more, cursors]).toEqual([['w'], false, [undefined, 'second', 'third']])
    // without a rule the first page is enough
    cursors.length = 0
    expect((await fileChoices(client, at, '', t)).items).toHaveLength(25)
    expect(cursors).toEqual([undefined])
    cursors.length = 0
    endless = true
    expect(await fileChoices(client, at, '', t, wiki)).toEqual({ items: [], more: true })
    expect(cursors.length).toBeLessThan(20)
  })
  test('the sentences of a file, two with the same words apart; a file without text has none', async () => {
    const answers: Record<string, unknown> = { 'specs.knowledge.quotes': { version: 3, more: false, items: [{ text: 'Ten days.', headingPath: ['A'] }, { text: 'Ten days.', headingPath: ['B'] }] } }
    const { client, calls } = answering(answers)
    const found = await quoteChoices(client, ORG, FILE, ' ten ')
    expect(new Set(found.items.map((q) => q.id)).size).toBe(2)
    expect([found.items.map((q) => q.note), found.version, calls[0]!.input.query]).toEqual([['A', 'B'], 3, { q: 'ten' }])
    // a narrower search that still shows the sentence shows the same choice, so it stays chosen
    answers['specs.knowledge.quotes'] = { version: 3, more: false, items: [{ text: found.items[1]!.text, headingPath: found.items[1]!.headingPath }] }
    expect((await quoteChoices(client, ORG, FILE, 'ten days')).items.map((q) => q.id)).toEqual([found.items[1]!.id])
    answers['specs.knowledge.quotes'] = { version: null, more: false, items: [] }
    expect(await quoteChoices(client, ORG, FILE, '')).toEqual({ version: null, more: false, items: [] })
  })
  test('work items only once something is searched for', async () => {
    const { client, calls } = answering({ 'specs.search.query': { items: [{ objectType: 'work_item', objectId: 'w', title: 'Ask the bank', anchor: { key: 'SHOP-7' } }, { objectType: 'document', objectId: 'd', title: 'x', anchor: {} }], nextCursor: null } })
    expect(await workItemChoices(client, at, '  ')).toEqual({ items: [], more: false })
    expect(calls).toHaveLength(0)
    expect((await workItemChoices(client, at, 'bank')).items).toEqual([{ id: 'w', text: 'SHOP-7 Ask the bank', note: '' }])
    expect(calls[0]!.input.query).toMatchObject({ q: 'bank', projectId: PROJECT, type: 'work_item' })
  })
  test('a document is found by its words and by the name of its spec', async () => {
    const spec = (slug: string, title: string, ids: string[]) => ({ slug, title, documents: ids.map((id) => ({ id, kind: 'requirements', title: `Title of ${id}` })) })
    const answers: Record<string, unknown> = {
      'specs.specs.list': { items: [spec('telemetry-gaps', 'Gaps in the telemetry', ['r', 'd']), spec('orders', 'Orders', ['o'])], nextCursor: null },
      'specs.search.query': { items: [{ objectType: 'document', documentId: 'd', title: 'Entwurf', specSlug: 'telemetry-gaps' }, { objectType: 'document', documentId: 'x', title: 'Rules', specSlug: null, documentName: 'rules' }], nextCursor: null },
    }
    const { client, calls } = answering(answers)
    expect(await documentChoices(client, at, ' ')).toEqual({ items: [], more: false })
    expect(calls).toHaveLength(0)
    // a skill is no document of the project's own, and Nexgile's skills hold many words
    ;(answers['specs.search.query'] as { items: object[] }).items.push({ objectType: 'document', documentId: 's', documentKind: 'skill', title: 'Draft test cases', specSlug: null, documentName: 'draft-test-cases' })
    const both = [{ id: 'r', text: 'Title of r', note: 'telemetry-gaps' }, { id: 'd', text: 'Entwurf', note: 'telemetry-gaps' }, { id: 'x', text: 'Rules', note: 'rules' }]
    expect(await documentChoices(client, at, 'Telemetry')).toEqual({ items: both, more: false })
    expect((await documentChoices(client, at, 'telemetry-gaps')).items.map((d) => d.id)).toEqual(['r', 'd', 'x'])
    expect((await documentChoices(client, at, 'telemetry orders')).items.map((d) => d.id)).toEqual(['d', 'x'])
    answers['specs.search.query'] = new Error('down')
    expect((await documentChoices(client, at, 'orders')).items.map((d) => d.id)).toEqual(['o'])
    answers['specs.specs.list'] = new Error('down')
    await expect(documentChoices(client, at, 'orders')).rejects.toThrow('down')
  })
  test('a spec whose name fits behind the first thousand: the list says that there can be more', async () => {
    const spec = (slug: string) => ({ slug, title: slug, documents: [{ id: slug, kind: 'requirements', title: slug }] })
    /** So many pages of specs; only the last one has the name. */
    const choices = (pages: number) => {
      let page = 0
      const client = { call: async (route: string) => (route !== 'specs.specs.list' ? { items: [], nextCursor: null } : ++page < pages ? { items: [spec(`orders-${page}`)], nextCursor: `${page}` } : { items: [spec('telemetry')], nextCursor: null }) }
      return documentChoices(client as never, at, 'telemetry')
    }
    expect(await choices(3)).toMatchObject({ items: [{ id: 'telemetry' }], more: false })
    expect(await choices(60)).toEqual({ items: [], more: true })
  })
  test('comments by their words or author, the newest first, none that was deleted', () => {
    const threads = [
      thread({ comments: [comment({ body: 'Ten days is **the law**.', createdAt: '2026-12-01T10:00:00.000Z' }), comment({ body: 'Gone', deletedAt: '2026-12-02T10:00:00.000Z' })] }),
      thread({ comments: [comment({ body: 'Twenty days?', authorName: 'Ben Lee', createdAt: '2026-12-03T10:00:00.000Z' })] }),
    ]
    expect(commentChoices(threads, '', t).items.map((c) => c.text)).toEqual(['Twenty days?', 'Ten days is the law.'])
    expect(commentChoices(threads, 'DAYS ben', t).items.map((c) => c.note)).toEqual(['Ben Lee'])
    expect(commentChoices(threads, 'nothing', t)).toEqual({ items: [], more: false })
  })
})

describe('the kinds that are offered', () => {
  const all = { comment: true, frame: true, configRow: true, ticket: true }
  test('all of them where the organisation has everything', () => {
    expect(kindsToAdd(all)).toEqual([...ADD_KINDS])
  })
  test('a ticket only where tickets are copied, a comment only where the comments are listed: in the document and in Sources to check', () => {
    expect(kindsToAdd({ ...all, ticket: false })).not.toContain('ticket')
    expect(kindsToAdd({ comment: false, frame: false, configRow: false, ticket: false })).toEqual(['knowledge', 'web', 'work_item', 'statement'])
  })
  test('nothing of the project on a document that is only shared', () => {
    expect(kindsToAdd({ ...all, shared: true })).toEqual(['web', 'comment', 'statement'])
  })
})
