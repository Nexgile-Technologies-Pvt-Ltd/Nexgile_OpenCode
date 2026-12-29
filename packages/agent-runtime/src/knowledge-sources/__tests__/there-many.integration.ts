/**
 * Who sees which document, compared with a count that knows nothing of the product (KBS-8, #2001): 500 documents and 20 people, with groups inside groups, also in a ring. Then the rights
 * change at random, and the next reading has to know them all. And how much a reading asks when little has changed in many documents.
 */
import { expect, test } from 'bun:test'
import { putPerson } from '../../store/index.ts'
import { giveRole } from '../../store/people.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import { AREA, BASE, EDDIE, HOUR, thereWorld, type ThereWorld } from './there-world.ts'

/** The same numbers in each run. */
function dice(seed: number) {
  let state = seed
  const next = (below: number): number => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648), Math.floor((state / 2_147_483_648) * below))
  return { next, one: <T>(of: readonly T[]): T => of[next(of.length)]!, some: <T>(of: readonly T[], most: number): T[] => of.length === 0 ? [] : [...new Set(Array.from({ length: next(most + 1) }, () => of[next(of.length)]!))] }
}
const PEOPLE = Array.from({ length: 20 }, (_, n): Asker => ({ kind: 'person', id: `person-${n}`, roles: new Set(['clerk']) }))
async function people(w: ThereWorld): Promise<void> {
  const at = new Date('2026-12-01T08:00:00Z')
  for (const { id } of PEOPLE) await w.t.store.asAdministrator((tx) => putPerson(tx, { id, issuer: 'https://id.example.com', subject: id, email: `${id}@acme.test`, name: id, at }))
  await w.t.store.inArea(AREA, async (tx) => {
    for (const { id } of PEOPLE) await giveRole(tx, { personId: id, role: 'clerk', by: 'ada', at })
  })
}
/** Each person's documents as the list of the base has them, beside those that the other count gives them. */
async function compare(w: ThereWorld, mayRead: (person: number) => string[]): Promise<number> {
  let all = 0
  for (const [n, who] of PEOPLE.entries()) {
    const right = mayRead(n).toSorted()
    expect([who.id, await w.sees(who)]).toEqual([who.id, right])
    all += right.length
  }
  return all
}
/** `next` of these is in it, or in one that is in it. */
function isIn<P, G extends { members: ReadonlyArray<P | G> }>(group: G, person: P, isGroup: (one: P | G) => one is G, seen = new Set<G>()): boolean {
  if (seen.has(group)) return false
  seen.add(group)
  return group.members.some((one) => (isGroup(one) ? isIn(one, person, isGroup, seen) : one === person))
}

test('SharePoint: 500 documents, 20 people, 30 groups in each other, and 80 changes of rights in two rounds', async () => {
  const w = await thereWorld()
  try {
    await people(w)
    const { next, one, some } = dice(7)
    const { graph } = w.docs
    const persons = PEOPLE.map(({ id }) => graph.person(id, `${id}@acme.test`))
    type Person = (typeof persons)[number]
    type Group = ReturnType<typeof graph.group>
    const groups: Group[] = Array.from({ length: 30 }, (_, n) => graph.group(`Group ${n}`, some(persons, 4)))
    // any of them can be in any other one, so there are rings, too
    for (const group of groups) if (next(3) > 0) group.members.push(...some(groups, 2))
    const isGroup = (who: Person | Group): who is Group => 'members' in who
    const site = w.site()
    const visitors = [one(groups), ...some(persons, 3)]
    site.siteGroup('IT Service Visitors', visitors)
    const library = site.library('Documents')

    /** What stands on a folder or a file itself. Null: what is above it counts. */
    const own = new Map<string, Array<Person | Group> | null>([['', visitors]])
    const files: string[] = []
    const folders = ['']
    for (let n = 0; n < 60; n++) folders.push(`${one(folders)}/Folder ${n}`.replace(/^\//, ''))
    for (let n = 0; n < 500; n++) files.push(`${one(folders)}/File ${n}.md`.replace(/^\//, ''))
    for (const path of files) library.addFile(path, `# Laptop\n\nThis is the text of ${path}.\n`)
    const share = (path: string, who: Array<Person | Group> | null) => {
      own.set(path, who)
      library.permissions(path, who && who.map((of) => (isGroup(of) ? { group: of, role: 'read' as const } : { person: of, role: 'read' as const })))
    }
    const used = folders.filter((folder) => files.some((file) => file.startsWith(`${folder}/`)))
    for (const path of [...used, ...files].filter(Boolean)) if (next(6) === 0) share(path, [...some(groups, 3), ...some(persons, 2)])
    const readersOf = (path: string): ReadonlyArray<Person | Group> => own.get(path) ?? readersOf(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
    const mayRead = (n: number) => files.filter((path) => readersOf(path).some((of) => (isGroup(of) ? isIn<Person, Group>(of, persons[n]!, isGroup) : of === persons[n]))).map((path) => path.split('/').at(-1)!.replace('.md', ''))

    await w.add('microsoft', ['IT Service', 'Documents'])
    await w.round()
    const first = await compare(w, mayRead)
    expect(first).toBeGreaterThan(1_000)
    expect(first).toBeLessThan(9_000)
    for (let round = 0; round < 2; round++) {
      for (let n = 0; n < 40; n++) {
        const what = next(4)
        if (what === 0) share(one([...used, ...files].filter(Boolean)), [...some(groups, 3), ...some(persons, 2)])
        else if (what === 1) share(one([...own.keys()].filter(Boolean)), null)
        else if (what === 2) one(groups).members.push(one(persons))
        else one(groups).members.splice(0, 1)
      }
      // nobody presses anything: it is the reading of the next hour
      w.later(HOUR)
      await w.round()
      expect(await compare(w, mayRead)).not.toBe(first)
    }
  } finally {
    await w.drop()
  }
}, 240_000)

test('Confluence: 300 pages below each other, each with its own restrictions, and 40 changes', async () => {
  const w = await thereWorld()
  try {
    await people(w)
    const { next, one, some } = dice(11)
    const { wiki, reader } = w.wiki()
    const persons = PEOPLE.map(({ id }) => wiki.person(id, `${id}@acme.test`, { username: id }))
    type Person = (typeof persons)[number]
    const members = new Map<string, Person[]>(Array.from({ length: 12 }, (_, n) => [`group-${n}`, [...some(persons, 8), reader]]))
    const groups = new Map([...members].map(([name, who]) => [name, wiki.group(name, who)]))
    type Named = { person: Person } | { of: string }
    const isNamed = (who: readonly Named[], person: Person) => who.some((of) => ('of' in of ? members.get(of.of)!.includes(person) : of.person === person))
    const given = (who: readonly Named[]) => who.map((of) => ('of' in of ? { group: groups.get(of.of)! } : { person: of.person }))
    const anybody = (): Named[] => [...some([...members.keys()], 4).map((of) => ({ of })), ...some(persons, 6).map((person) => ({ person })), { person: reader }]
    const inSpace: Named[] = [{ of: 'group-0' }, { of: 'group-1' }, { of: 'group-2' }, { person: persons[3]! }, { person: persons[4]! }, { person: reader }]
    const space = wiki.space('MANY', 'Many', { readers: given(inSpace) })
    interface Page { id: string; title: string; parent: Page | null; own: Named[] | null }
    const pages: Page[] = []
    for (let n = 0; n < 300; n++) {
      const parent = n === 0 || next(12) === 0 ? null : one(pages)
      const title = `Page ${n}`
      pages.push({ id: space.addPage({ title, body: `<p>The laptop of page ${n}.</p>`, ...(parent && { parent: parent.id }) }), title, parent, own: null })
    }
    const restrict = (page: Page, who: Named[] | null) => ((page.own = who), wiki.restrict(page.id, who && (given(who) as Parameters<typeof wiki.restrict>[1])))
    for (const page of pages) if (next(5) === 0) restrict(page, anybody())
    const isOpen = (page: Page | null, person: Person): boolean => page === null || ((page.own === null || isNamed(page.own, person)) && isOpen(page.parent, person))
    const mayRead = (n: number) => (isNamed(inSpace, persons[n]!) ? pages.filter((page) => isOpen(page, persons[n]!)).map(({ title }) => title) : [])

    const source = await w.add('wiki', ['Many'])
    await w.round()
    expect((await w.source(source.id)).documents).toBe(300)
    const first = await compare(w, mayRead)
    expect(first).toBeGreaterThan(200)
    for (let n = 0; n < 40; n++) {
      if (next(2) === 0) restrict(one(pages), next(3) === 0 ? null : anybody())
      else {
        const name = one([...members.keys()])
        members.set(name, [...some(persons, 8), reader])
        wiki.group(name, members.get(name)!)
      }
    }
    // Confluence names no page whose restrictions have changed: whoever presses the button has them all asked for
    await w.sources.read(AREA, EDDIE, BASE, source.id)
    await w.round()
    expect(await compare(w, mayRead)).not.toBe(first)
  } finally {
    await w.drop()
  }
}, 240_000)

test('Google Drive: 300 files in folders, some with limited access, shared with people, groups and the company', async () => {
  const w = await thereWorld()
  try {
    await people(w)
    const { next, one, some } = dice(23)
    const { drive, account } = w.drive()
    drive.member(account, 'organizer')
    const { google } = w.docs
    const persons = PEOPLE.map(({ id }) => google.user(id, { domain: 'acme.test' }))
    const members = new Map<string, string[]>()
    const inside = new Map<string, string[]>()
    const groups = new Map<string, ReturnType<typeof google.group>>()
    for (let n = 0; n < 15; n++) {
      const name = `Group ${n}`
      members.set(name, some(persons, 5))
      inside.set(name, some([...groups.keys()], 2))
      groups.set(name, google.group(name, [...members.get(name)!, ...inside.get(name)!.map((one) => groups.get(one)!)]))
    }
    const inGroup = (name: string, person: string): boolean => members.get(name)!.includes(person) || inside.get(name)!.some((other) => inGroup(other, person))
    type Who = { person: string } | { of: string } | 'company'
    const isOne = (who: Who, person: string) => who === 'company' || ('of' in who ? inGroup(who.of, person) : who.person === person)
    const at = new Map<string, Who[]>()
    const limited = new Set<string>()
    const inDrive: Who[] = [{ of: 'Group 1' }, { person: persons[2]! }]
    for (const who of inDrive) drive.member(who === 'company' ? { domain: 'acme.test' } : 'of' in who ? groups.get(who.of)! : who.person, 'reader')
    const share = (path: string, who: Who, role?: null) => {
      drive.share(path, who === 'company' ? { domain: 'acme.test' } : 'of' in who ? groups.get(who.of)! : who.person, role === null ? null : 'reader')
      at.set(path, role === null ? (at.get(path) ?? []).filter((other) => !Bun.deepEquals(other, who)) : [...(at.get(path) ?? []), who])
    }
    const folders = ['']
    for (let n = 0; n < 40; n++) folders.push(`${one(folders)}/Folder ${n}`.replace(/^\//, ''))
    const files = Array.from({ length: 300 }, (_, n) => `${one(folders)}/File ${n}.md`.replace(/^\//, ''))
    for (const path of files) drive.addFile(path, `# Laptop\n\nThis is the text of ${path}.\n`)
    const used = folders.filter((folder) => files.some((file) => file.startsWith(`${folder}/`)))
    const anybody = (): Who => (next(12) === 0 ? 'company' : next(2) === 0 ? { of: one([...groups.keys()]) } : { person: one(persons) })
    for (const path of [...used, ...files]) if (next(5) === 0) share(path, anybody())
    for (const path of used) if (next(6) === 0) (limited.add(path), drive.limit(path))
    const above = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
    const isOpen = (path: string, person: string): boolean => (at.get(path) ?? []).some((who) => isOne(who, person)) || (path === '' ? inDrive.some((who) => isOne(who, person)) : !limited.has(path) && isOpen(above(path), person))
    const mayRead = (n: number) => files.filter((path) => isOpen(path, persons[n]!)).map((path) => path.split('/').at(-1)!.replace('.md', ''))

    await w.add('google', ['Laptops'])
    await w.round()
    const first = await compare(w, mayRead)
    expect(first).toBeGreaterThan(500)
    for (let n = 0; n < 40; n++) {
      const what = next(4)
      const shared = [...at].filter(([, who]) => who.length > 0)
      if (what === 0) share(one([...used, ...files]), anybody())
      else if (what === 1) ((path, who) => share(path, who, null))(...((([path, who]) => [path, one(who)] as const)(one(shared))))
      else if (what === 2) ((path) => (limited.has(path) ? (limited.delete(path), drive.limit(path, false)) : (limited.add(path), drive.limit(path))))(one(used))
      else {
        const name = one([...groups.keys()])
        members.set(name, some(persons, 5))
        google.group(name, [...members.get(name)!, ...inside.get(name)!.map((other) => groups.get(other)!)])
      }
    }
    w.later(HOUR)
    await w.round()
    expect(await compare(w, mayRead)).not.toBe(first)
  } finally {
    await w.drop()
  }
}, 240_000)
