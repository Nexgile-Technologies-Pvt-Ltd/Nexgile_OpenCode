/**
 * NXT-1 (#2281) on PostgreSQL: the same list with a Jira of an organisation's own, Azure DevOps, GitHub, GitLab and a Confluence of an
 * organisation's own (docs/specs/outside-actions.md). What arrives in each is, letter for letter, what the person saw, with their account;
 * it can be taken back; and what nobody heard the answer of is found there, and not done again.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL. Jira Cloud and Confluence Cloud are in `outside-actions.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { jiraText } from '../../../../test/fakes/fake-jira.ts'
import { add, azureProject, boards, connect, drain, github, gitlab, own } from '../../../trackers/__tests__/trackers-world.ts'
import { agent, answer, approve, call, clearOutside, closeOutside, connectWiki, entriesOf, entryAt, look, meetingFile, nameIn, now, openOutside, own_, P, pageCopy, PAGE, refusal, server, wiki, wikiOf, work, type Entry } from './outside-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openOutside('oasy'), 180_000)
afterAll(closeOutside)
beforeEach(clearOutside)

/** A ticket as somebody reads it there. */
interface There {
  title: string
  text: string
  status: string
  comments: string[]
}
interface Place {
  name: 'own' | 'azure' | 'github' | 'gitlab'
  system: string
  /** The project there, and its two tickets, with one text: what the tracker is asked for, and the keys that people read. */
  make(): { project: string; keys: [string, string] }
  type: string
  /** Where a finished ticket goes, and where it comes from. */
  done: string
  open: string
  see(key: string): There
  /** The title of each ticket there. */
  titles(): string[]
  /** Who wrote what there through a call. */
  writes(): string[]
  /** The calls that make a ticket. */
  creates: { method: string; path?: RegExp; sent?: RegExp }
}
const OLD = 'A refund of up to 200 euros needs no approval.'
const by = (all: ReadonlyArray<{ by: string; what: string }>) => all.map((x) => `${x.by}: ${x.what}`)
/** The words of what a tracker keeps as HTML. */
const words = (html: string | null) =>
  (html ?? '').replace(/<br\s*\/?>/g, '\n').replace(/<\/(?:p|div)>\s*(?=<)/g, '\n\n').replace(/<[^>]+>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&nbsp;', ' ').replaceAll('&amp;', '&').trim()

const PLACES: Place[] = [
  {
    name: 'own', system: 'Jira', type: 'Task', done: 'Done', open: 'To Do',
    make: () => {
      const p = own.project('SHOP', 'Web shop')
      return { project: p.id, keys: [p.addTicket({ title: 'Refunds without approval', text: jiraText(OLD) }), p.addTicket({ title: 'Check the old limit', text: jiraText(OLD) })] as [string, string] }
    },
    see: (key) => ({ ...own.see(key), text: own.textOf(key)!.wiki ?? '' }) as There,
    titles: () => own.writes.filter((x) => x.what === 'create').map((x) => own.see(x.key).title),
    writes: () => by(own.writes), creates: { method: 'POST', path: /\/issue$/ },
  },
  {
    name: 'azure', system: 'Azure DevOps', type: 'Task', done: 'Closed', open: 'New',
    make: () => {
      const project = azureProject('Shop')
      const one = (title: string) => `#${boards.add('Shop', { title, type: 'Task', text: `<div>${OLD}</div>` })}`
      return { project, keys: [one('Refunds without approval'), one('Check the old limit')] }
    },
    see: (key) => { const i = boards.see(Number(key.slice(1))); return { title: i.title, text: i.text ?? '', status: i.state, comments: i.comments } },
    titles: () => boards.writes.filter((x) => x.what === 'create').map((x) => boards.see(x.id).title),
    writes: () => by(boards.writes), creates: { method: 'POST', path: /workitems\/(?:\$|%24)/i },
  },
  {
    name: 'github', system: 'GitHub', type: 'Task', done: 'Done', open: 'Ready',
    make: () => {
      const project = github.repository('fabrikam/shop', { reader: 'READ' })
      const one = (title: string) => `shop#${github.add('fabrikam/shop', { title, body: OLD, type: 'Task', status: 'Ready' })}`
      return { project, keys: [one('Refunds without approval'), one('Check the old limit')] }
    },
    see: (key) => { const i = github.view('fabrikam/shop', Number(key.split('#')[1])); return { title: i.title, text: i.body, status: i.status ?? i.state, comments: i.comments } },
    titles: () => github.all('fabrikam/shop').slice(2).map((i) => i.title),
    writes: () => by(github.writes), creates: { method: 'POST', path: /\/issues$/ },
  },
  {
    name: 'gitlab', system: 'GitLab', type: 'Issue', done: 'Done', open: 'To do',
    make: () => {
      const project = gitlab.project('fabrikam/shop', { reader: 'reporter' })
      const one = (title: string) => gitlab.key(gitlab.add('fabrikam/shop', { title, text: OLD, status: 'To do' }))
      return { project, keys: [one('Refunds without approval'), one('Check the old limit')] }
    },
    see: (key) => { const i = gitlab.view(gitlab.find(key)); return { title: i.title, text: i.text, status: i.status ?? '', comments: i.comments } },
    titles: () => gitlab.writes.filter((x) => x.what === 'create').map((x) => gitlab.view(gitlab.find(x.item)).title),
    writes: () => by(gitlab.writes), creates: { method: 'POST', sent: /workItemCreate/ },
  },
]

const TITLE = 'Report of refunds *above* 300 € <b>each</b> month'
const TEXT = 'All refunds above 300 euros:\n- one line each\n- not a list, only signs\n\n# No heading, <b>no</b> bold, *no* stars & no [link](x)'
const COMMENT = 'Decided: up to 300 euros needs no approval.\n\n<i>From</i> Monday & for all.'

async function listOf(place: Place) {
  const { project, keys } = place.make()
  const connectionId = await connect(place.name)
  const t = await add(connectionId, project)
  await drain(t.id)
  await own_(place.name, connectionId, 'editor')
  const fileId = await meetingFile()
  agent.script = (prompt) =>
    answer([
      { do: 'ticket_create', where: /<untrusted_project id="([A-Z]\d+)"/.exec(prompt)![1]!, type: place.type, title: TITLE, text: TEXT, quote: 'we want a report of all refunds above 300 euros, every month' },
      { do: 'ticket_comment', where: nameIn(prompt, 'ticket', keys[0]), text: COMMENT, quote: 'From Monday a refund of up to 300 euros needs no approval.' },
      { do: 'ticket_change', where: nameIn(prompt, 'ticket', keys[1]), status: place.done, quote: 'The ticket about the old limit can be closed.' },
      { do: 'ticket_change', where: nameIn(prompt, 'ticket', keys[0]), title: 'Refunds up to 300 euros', text: 'A refund of up to 300 euros needs no approval.', quote: 'The limit for refunds goes up.' },
    ])
  const entries = entriesOf(await look({ from: 'meeting', fileId }))
  expect(entries).toHaveLength(4)
  const find = (is: (e: Entry) => boolean) => entries.find(is)!
  return {
    keys, connectionId, entries,
    create: find((e) => e.kind === 'ticket_create'), comment: find((e) => e.kind === 'ticket_comment'),
    move: find((e) => e.kind === 'ticket_change' && e.content.status !== null), edit: find((e) => e.kind === 'ticket_change' && e.content.status === null),
  }
}

describe.each(PLACES.map((p) => [p.system + (p.name === 'own' ? ' of an own server' : ''), p] as const))('%s', (_, place) => {
  test('a ticket, a comment, a state, a title with a text: letter for letter, with the account of who said yes; and back again', async () => {
    const { keys, entries, create, comment, move, edit } = await listOf(place)
    for (const e of entries) expect(e).toMatchObject({ system: place.system, account: expect.stringMatching(/eddie/i), hindrance: null, state: 'waiting' })
    expect(place.writes()).toEqual([])
    await approve(entries)
    await work()
    for (const e of entries) expect(await now(e)).toMatchObject({ state: 'done', reason: null, result: { isAsSeen: true, url: expect.stringMatching(/^https:/) } })

    const made = (await now(create)).result!
    const there = place.see(made.key!)
    expect(there.title).toBe(TITLE)
    const plain = place.name === 'azure' ? words : (text: string) => text.replaceAll('{*}', '*').replace(/\\([^\w\s])/g, '$1')
    for (const line of TEXT.split('\n').filter(Boolean)) expect(plain(there.text)).toContain(line)
    for (const line of COMMENT.split('\n').filter(Boolean)) expect(plain(place.see(keys[0]).comments.join('\n'))).toContain(line)
    expect(place.see(keys[1]).status).toBe(place.done)
    expect(place.see(keys[0])).toMatchObject({ title: 'Refunds up to 300 euros' })
    expect(plain(place.see(keys[0]).text)).toBe('A refund of up to 300 euros needs no approval.')
    // all with Eddie's own account, and nothing besides
    expect(new Set(place.writes().map((x) => x.split(': ')[0]!.toLowerCase().includes('eddie')))).toEqual(new Set([true]))
    expect(place.titles()).toEqual([TITLE])

    for (const e of [move, edit]) expect((await call(P.editor, 'POST', entryAt(e, '/back'))).status).toBe(200)
    await work({ later: true })
    for (const e of [move, edit]) expect(await now(e)).toMatchObject({ state: 'back' })
    expect(place.see(keys[1]).status).toBe(place.open)
    expect(place.see(keys[0]).title).toBe('Refunds without approval')
    expect(plain(place.see(keys[0]).text)).toBe(OLD)
    for (const e of [create, comment]) expect(refusal(await call(P.editor, 'POST', entryAt(e, '/back')))).toEqual([409, 'conflict', 'entry_state'])
  })

  test('nobody heard the answer: the ticket is found there, and not made again', async () => {
    const { create } = await listOf(place)
    server.fail(place.creates, { kind: 'cut', afterBytes: 0 })
    await approve(create)
    await work()
    expect(place.titles()).toEqual([TITLE])
    expect(await now(create)).toMatchObject({ state: 'unsure', reason: 'looking_there' })
    await work({ later: true })
    expect(await now(create)).toMatchObject({ state: 'done', result: { isAsSeen: true } })
    expect(place.titles()).toEqual([TITLE])
  })

  test('changed there meanwhile, an account that only reads, and one that is over: nothing is written', async () => {
    const { connectionId, entries, edit } = await listOf(place)
    const change: Record<Place['name'], () => void> = {
      own: () => own.change('SHOP-1', { title: 'Another title' }),
      azure: () => boards.change(Number(edit.target.key!.slice(1)), { title: 'Another title' }),
      github: () => github.change('fabrikam/shop', 1, { title: 'Another title' }),
      gitlab: () => gitlab.change(gitlab.find(edit.target.key!), { title: 'Another title' }),
    }
    change[place.name]()
    await approve(edit)
    await work()
    expect(await now(edit)).toMatchObject({ state: 'waiting', reason: 'changed_there', there: { title: 'Another title' } })
    await own_(place.name, connectionId, 'editor', { reads: true })
    await approve(await Promise.all(entries.map((e) => now(e))))
    await work({ later: true })
    for (const e of entries) expect((await now(e)).state).toBe('failed')
    expect(place.writes()).toEqual([])
  })
})

describe('Confluence of an own server', () => {
  test('a sentence of a page: changed with the person’s account, and back again', async () => {
    wikiOf('datacenter')
    const connectionId = await connectWiki()
    const { page } = await pageCopy(connectionId, 'Refunds', PAGE)
    await own_('wiki', connectionId, 'editor')
    const was = 'A refund of up to 200 euros needs no approval.'
    agent.script = (prompt) => answer([{ do: 'page_change', where: nameIn(prompt, 'page', 'Refunds'), was, text: 'Up to 300 € <b>needs</b> no approval & no form.', quote: 'Then the handbook has to say 300 as well' }])
    const [e] = entriesOf(await look({ from: 'meeting', fileId: await meetingFile() }))
    expect(e).toMatchObject({ system: 'Confluence', account: 'Eddie Editor' })
    await approve(e!)
    await work()
    expect(await now(e!)).toMatchObject({ state: 'done', result: { isAsSeen: true } })
    expect(wiki.see(page).body).toBe(PAGE.replace(was, 'Up to 300 € &lt;b&gt;needs&lt;/b&gt; no approval &amp; no form.'))
    await call(P.editor, 'POST', entryAt(e!, '/back'))
    await work({ later: true })
    expect(await now(e!)).toMatchObject({ state: 'back' })
    expect(wiki.see(page).body).toBe(PAGE)
  })
})
