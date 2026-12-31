/**
 * EAS-5: nobody finds, counts or reads a word of something that they may not open. 43 people of every kind, guests of a project too, and 52 things in 10 projects are
 * 2,236 pairs; whether a person may open a thing is asked at the route that opens it, not worked out here.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { SearchTab } from '@nexgile/platform-client'
import { guestRows } from '../../../../../test/helpers/guests.ts'
import { readByOnly } from '../../../../../test/helpers/knowledge-file.ts'
import { addMember, type Person } from '../../../../../test/helpers/two-orgs.ts'
import { indexWorkItem } from '../../indexer.ts'
import { countOf, idOf, searchWorld, type SearchWorld } from './world.ts'

setDefaultTimeout(240_000)

let s: SearchWorld
beforeAll(async () => {
  s = await searchWorld('evs')
}, 120_000)
afterAll(() => s?.close())

interface Thing {
  id: string
  tab: SearchTab
  /** A word that only it has. */
  word: string
  opened: string
}

test('2,236 pairs of a person and a thing: found and counted exactly when it can be opened', async () => {
  const { A, owner } = s
  const sql = s.w.t.admin
  const at = `/api/v1/orgs/${A}`

  const people: Array<{ name: string; who: Person }> = []
  const person = async (name: string, role?: Parameters<typeof addMember>[3]): Promise<Person> => {
    const who = await s.w.signIn(`evs-${name}-${Date.now().toString(36)}@a.test`)
    if (role) await addMember(s.w, A, who, role)
    people.push({ name, who })
    return who
  }
  people.push({ name: 'owner', who: owner }, { name: 'admin', who: s.c.members.A.admin }, { name: 'editor', who: s.c.members.A.editor }, { name: 'viewer', who: s.c.members.A.viewer })
  // one after another: many sign-ins at once are refused
  const group = async (name: string, count: number, role: 'editor' | 'viewer') => {
    const made: Person[] = []
    for (let i = 0; i < count; i++) made.push(await person(`${name}${i}`, role))
    return made
  }
  const editors = await group('editor', 14, 'editor')
  const viewers = await group('viewer', 10, 'viewer')
  const partners = await group('part', 6, 'editor')
  for (let i = 0; i < 2; i++) await person(`nobody${i}`)
  for (const [name, who] of Object.entries(s.c.members.B)) people.push({ name: `B ${name}`, who })
  const guests = [await person('guest0'), await person('guest1'), await person('guest2')]
  while (people.length < 40) await person(`more${people.length}`, 'viewer')

  const things: Thing[] = []
  let n = 0
  const word = () => `quillword${(++n).toString(36)}x`
  for (let i = 0; i < 10; i++) {
    const p = await s.project(`Rights ${i}`, { visibility: i % 3 === 0 ? 'organisation' : 'private' })
    // two editors, a viewer and a partner of each project, others each time
    for (const [who, role] of [[editors[i]!, 'editor'], [editors[(i * 3 + 5) % 14]!, 'commenter'], [viewers[i]!, 'viewer']] as const) {
      await sql`insert into spec_project_members (org_id, project_id, user_id, role) values (${A}, ${p.projectId}, ${who.userId}, ${role}) on conflict do nothing`
    }
    const part = partners[i % 6]!
    await sql`insert into spec_project_area_members (org_id, project_id, user_id, role, created_at, updated_at) values (${A}, ${p.projectId}, ${part.userId}, 'editor', now(), now()) on conflict do nothing`

    // three guests, each of one project with one role
    const guest = guests[i]
    if (guest) await guestRows(sql, { orgId: A, projectId: p.projectId, by: owner.userId, userId: guest.userId, email: `evs-guest${i}@a.test`, role: (['viewer', 'commenter', 'editor'] as const)[i]!, now: s.w.clock.now })

    const [inPage, inFile, inClosed, inMessage, inItem] = [word(), word(), word(), word(), word()]
    await s.write(p.docs.requirements!, `# Requirements\n\n## Requirements\n\n### Requirement 1: One\n\n#### Acceptance Criteria\n\n1. WHEN the zircon ${inPage} comes THE SYSTEM SHALL keep it.\n`)
    things.push({ id: p.docs.requirements!, tab: 'requirements', word: inPage, opened: `${at}/documents/${p.docs.requirements}` })
    const file = await s.file(p.projectId, `file ${i}.md`, [{ path: ['A'], text: `The zircon ${inFile} is on the shelf.` }])
    things.push({ id: file, tab: 'knowledge', word: inFile, opened: `${at}/knowledge/${file}` })
    const closed = await s.file(p.projectId, `closed ${i}.md`, [{ path: ['A'], text: `The zircon ${inClosed} is behind the shelf.` }])
    await readByOnly(sql, { orgId: A, projectId: p.projectId, fileId: closed, people: [editors[i]!.userId, viewers[(i + 1) % 10]!.userId, part.userId] })
    things.push({ id: closed, tab: 'knowledge', word: inClosed, opened: `${at}/knowledge/${closed}` })
    const message = await s.message(p.projectId, `Message ${i}`, `My zircon ${inMessage} is broken.`)
    things.push({ id: message.id, tab: 'feedback', word: inMessage, opened: `${at}/feedback/${message.id}` })
    const item = await s.app.call(owner, 'POST', `${at}/spec-projects/${p.projectId}/work-items`, { type: 'chore', title: `Repair the zircon ${inItem}` })
    expect([item.status, item.body.error]).toEqual([201, undefined])
    await s.w.t.db.withOrg(A, (tx) => indexWorkItem(tx, item.body.id), { userId: owner.userId })
    things.push({ id: item.body.id, tab: 'work', word: inItem, opened: `${at}/work-items/${item.body.id}` })
  }
  for (const [name, closedTo] of [['house rules', null], ['salaries', [viewers[0]!.userId]]] as const) {
    const own = word()
    const file = await s.file(null, `${name}.md`, [{ path: ['A'], text: `The zircon ${own} of the house.` }])
    if (closedTo) await readByOnly(sql, { orgId: A, projectId: null, fileId: file, people: closedTo })
    things.push({ id: file, tab: 'knowledge', word: own, opened: `${at}/knowledge/${file}` })
  }
  expect([people.length, things.length, people.length * things.length]).toEqual([43, 52, 2_236])

  const wrong: string[] = []
  let opened = 0
  for (const { name, who } of people) {
    const may = new Set<string>()
    for (const thing of things) {
      const { status } = await s.app.call(who, 'GET', thing.opened)
      if (![200, 404].includes(status)) throw new Error(`${name} ${thing.opened} answered ${status}`)
      if (status === 200) may.add(thing.id)
    }
    opened += may.size
    const found = new Set<string>()
    let text = ''
    for (const tab of ['requirements', 'knowledge', 'feedback', 'work'] as const) {
      let cursor: string | null = null
      do {
        const res = await s.app.call(who, 'GET', `${at}/specs-search/everywhere?${new URLSearchParams({ q: 'zircon', tab, ...(cursor ? { cursor } : {}) })}`)
        text += res.text
        if (res.status === 404) break
        for (const item of res.body.items) found.add(idOf(item))
        const wanted = things.filter((t) => t.tab === tab && may.has(t.id)).length
        if (countOf(res.body, tab) !== wanted) wrong.push(`${name}: ${tab} says ${countOf(res.body, tab)}, not ${wanted}`)
        cursor = res.body.nextCursor
      } while (cursor)
    }
    for (const thing of things) {
      if (found.has(thing.id) !== may.has(thing.id)) wrong.push(`${name}: ${thing.tab} ${thing.id} ${found.has(thing.id) ? 'is found and' : 'is not found but'} ${may.has(thing.id) ? 'opens' : 'does not open'}`)
      if (text.includes(thing.word) && !may.has(thing.id)) wrong.push(`${name}: the word of ${thing.tab} ${thing.id} is shown`)
    }
  }
  expect(wrong).toEqual([])
  // most pairs are not to be seen, and many are
  expect([opened > 300, opened < 1_600]).toEqual([true, true])
  console.log(`2,236 pairs, ${opened} of them can be opened`)
})
