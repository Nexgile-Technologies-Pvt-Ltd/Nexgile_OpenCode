/** Who may open what in the made-up SharePoint (ACT-3, #2137): read, given, taken away and put back, each time after somebody has seen it before and after. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { COMPANY_GROUPS as COMPANY } from '../../../../../../../infra/dev/fake-apps/microsoft/site-rights.ts'
import { ADAM, EDDIE, MIA, microsoftWorld, OTTO } from './microsoft-world.ts'

const w = microsoftWorld()
const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
const LIST = `${FINANCE}/Lists/Approvals`
const [FULL, READ] = [1073741829, 1073741826]
let library: string
let at: JsonObject
beforeEach(async () => {
  await w.tell('site', { site: 'Finance', owners: ['mia', 'olivia'], members: ['eddie'], visitors: ['victor'] })
  library = (await w.out('find-libraries', { site: FINANCE })).find(({ name }: any) => name === 'Contracts').library
  await w.tell('file', { in: 'Finance/Contracts', path: '2026/Loan.txt', text: 'Loan', by: 'eddie' })
  at = { library, file: '2026/Loan.txt' }
})
const may = ({ people }: any): string[] => people.map((one: any) => `${one.mail ?? one.who}: ${one.may}`)
const GROUPS = ['Finance Owners: own', 'Finance Visitors: read', 'Finance Members: change']
const rows = ({ rights }: any): Array<[string, string | null, string | null]> => rights.map((one: any) => [one.who, one.before, one.after])
const notesOf = (outcome: any): string => (outcome.notes ?? []).join(' ')
/** What somebody reads there now, in the name of a person. */
const opens = async (key: string): Promise<boolean> => (await w.graph.call(await w.graph.asPerson(key, 'Files.Read.All'), 'GET', `/drives/${library}/root:/2026/Loan.txt`)).status === 200

describe('reading it', () => {
  test('of a site, a list, a library, a folder and a file, with the people in each group', async () => {
    for (const [where, of, name] of [[{ site: FINANCE }, 'site', 'Finance'], [{ list: LIST }, 'list', 'Approvals'], [{ library }, 'library', 'Contracts'], [{ library, file: '2026' }, 'folder', '2026'], [at, 'file', 'Loan.txt']] as const) {
      const all = await w.out('read-who-may-open', where)
      expect(all).toMatchObject({ of, name, isInherited: of !== 'site', links: [] })
      expect(may(all)).toEqual(GROUPS)
      expect(all.people[0].members.map(({ who }: any) => who)).toEqual(['Mia Member', 'Olivia Owner'])
    }
  })
  test('with the links that somebody has made for the file', async () => {
    await w.out('share-file-with-company', { ...at, may: 'read' })
    const { links } = await w.out('read-who-may-open', at)
    expect(links).toMatchObject([{ who: 'everybody in the company with the link', may: 'read', isForEverybody: false }])
  })
  test('one thing is named, and in a library', async () => {
    await w.refused('read-who-may-open', {}, /one of these/)
    await w.refused('read-who-may-open', { site: FINANCE, library }, /one of these/)
    await w.refused('read-who-may-open', { site: FINANCE, file: 'x.txt' }, /"library"/)
    await w.refused('read-who-may-open', { library, file: 'Nothing.txt' }, /has nothing at/)
  })
  test('only an owner of the site may', async () => {
    await w.signIn('eddie')
    for (const action of ['read-who-may-open', 'end-inherited-rights']) expect(await w.ask(action, at)).toMatchObject({ kind: 'refused', code: 'not_allowed', message: expect.stringMatching(/"Full Control" of the site/) })
    await w.signIn('mia', [], 'Sites.Selected')
    expect(await w.ask('read-who-may-open', at)).toMatchObject({ kind: 'not_sent', code: 'right_missing', message: expect.stringContaining('SharePoint:AllSites.FullControl') })
  })
})

describe('rights of its own', () => {
  test('begin as a copy of those above, and nobody notices', async () => {
    expect(await w.shown('end-inherited-rights', at)).toEqual({
      parts: [{ title: 'Loan.txt' }], facts: [{ kind: 'stands_in', value: `${FINANCE}/Contracts/2026/Loan.txt` }],
      rights: [
        { who: 'Finance Owners', about: 'Mia Member, Olivia Owner', before: 'own', after: 'own' }, { who: 'Finance Visitors', about: 'Victor Viewer', before: 'read', after: 'read' }, { who: 'Finance Members', about: 'Eddie Editor', before: 'change', after: 'change' },
      ],
    })
    const now = await w.agreed('end-inherited-rights', at)
    expect([now.isInherited, may(now)]).toEqual([false, GROUPS])
    expect(notesOf(await w.done('end-inherited-rights', at))).toMatch(/already/)
    expect(await opens('victor')).toBe(true)
    // the library around it stays as it was
    expect(await w.out('read-who-may-open', { library })).toMatchObject({ isInherited: true })
  })
  test('SharePoint has a fault of its own while it is only asked who somebody is: it is asked again, before the yes and after it', async () => {
    await w.agreed('end-inherited-rights', at)
    const [input, faults] = [{ ...at, who: ADAM, may: 'read' }, [] as string[]]
    /** Once for each time that the action is looked at or done. */
    const faultOnce = () => {
      let isOver = false
      w.onTheWay(async ([, { pathname }], send) => {
        const answer = await send()
        if (isOver || !pathname.endsWith('clientPeoplePickerResolveUser')) return answer
        isOver = true
        faults.push(pathname)
        return new Response('{"error":"Internal error"}', { status: 500 })
      })
    }
    faultOnce()
    expect(rows(await w.shown('give-right', input))[0]).toEqual(['Adam Admin', null, 'read'])
    faultOnce()
    await w.agreed('give-right', input)
    expect([await opens('adam'), faults.length]).toEqual([true, 2])
  })
  test('somebody gets a right, somebody loses one, and each step goes back', async () => {
    await w.refused('give-right', { ...at, who: ADAM, may: 'read' }, /"end-inherited-rights"/)
    await w.refused('take-right-away', { ...at, who: 'Finance Visitors' }, /"end-inherited-rights"/)
    await w.agreed('end-inherited-rights', at)
    expect(await opens('adam')).toBe(false)
    expect(rows(await w.shown('give-right', { ...at, who: ADAM, may: 'read' }))[0]).toEqual(['Adam Admin', null, 'read'])
    const given = await w.agreed('give-right', { ...at, who: ADAM, may: 'read' })
    expect(await opens('adam')).toBe(true)
    // a larger one takes the place of the smaller one, and a smaller one changes nothing
    expect(rows(await w.shown('give-right', { ...at, who: ADAM, may: 'change' }))[0]).toEqual(['Adam Admin', 'read', 'change'])
    const more = await w.agreed('give-right', { ...at, who: ADAM, may: 'change' })
    expect(may(more)).toContain(`${ADAM}: change`)
    expect((await w.out('read-who-may-open', at)).people.find(({ mail }: any) => mail === ADAM).level).toBe('Contribute')
    expect(notesOf(await w.done('give-right', { ...at, who: ADAM, may: 'read' }))).toMatch(/before, so nothing/)
    expect(may(await w.agreed('put-rights-back', { ...at, before: more.before }))).toContain(`${ADAM}: read`)
    expect(may(await w.agreed('put-rights-back', { ...at, before: given.before }))).toEqual(GROUPS)
    expect(await opens('adam')).toBe(false)

    expect(rows(await w.shown('take-right-away', { ...at, who: 'finance visitors' }))[0]).toEqual(['Finance Visitors', 'read', null])
    const taken = await w.agreed('take-right-away', { ...at, who: 'Finance Visitors' })
    expect(await opens('victor')).toBe(false)
    expect(rows(await w.shown('put-rights-back', { ...at, before: taken.before }))[0]).toEqual(['Finance Visitors', null, 'read'])
    await w.agreed('put-rights-back', { ...at, before: taken.before })
    expect(await opens('victor')).toBe(true)
  })
  test('those of above come back, and the own ones after that', async () => {
    await w.agreed('end-inherited-rights', at)
    await w.agreed('take-right-away', { ...at, who: 'Finance Visitors' })
    await w.agreed('give-right', { ...at, who: ADAM, may: 'read' })
    expect(rows(await w.shown('inherit-rights-again', at)).slice(0, 2).sort()).toEqual([['Adam Admin', 'read', null], ['Finance Visitors', null, 'read']])
    const again = await w.agreed('inherit-rights-again', at)
    expect([again.isInherited, may(again)]).toEqual([true, GROUPS])
    expect(notesOf(await w.done('inherit-rights-again', at))).toMatch(/already/)
    const back = await w.agreed('put-rights-back', { ...at, before: again.before })
    expect([back.isInherited, may(back).sort()]).toEqual([false, ['Finance Members: change', 'Finance Owners: own', `${ADAM}: read`]])
    expect([await opens('victor'), await opens('adam')]).toEqual([false, true])
    await w.refused('inherit-rights-again', { site: FINANCE }, /Nothing is above/)
  })
  test('of a list, a library and a folder', async () => {
    for (const where of [{ list: LIST }, { library }, { library, file: '2026' }] as JsonObject[]) {
      const { before } = await w.agreed('end-inherited-rights', where)
      await w.agreed('give-right', { ...where, who: ADAM, may: 'read' })
      expect(may(await w.out('read-who-may-open', where))).toContain(`${ADAM}: read`)
      await w.refused('put-rights-back', { ...where, before }, /Somebody has changed the rights/)
      await w.agreed('take-right-away', { ...where, who: ADAM })
      expect(await w.agreed('put-rights-back', { ...where, before })).toMatchObject({ isInherited: true })
    }
  })
  test('whoever loses a right and may still open it through a group is named', async () => {
    await w.agreed('end-inherited-rights', at)
    await w.agreed('give-right', { ...at, who: 'accounting@fabrikam.test', may: 'change' })
    await w.agreed('give-right', { ...at, who: MIA, may: 'read' })
    expect(notesOf(await w.done('take-right-away', { ...at, who: MIA }))).toMatch(/through "Finance Owners"/)
    await w.refused('take-right-away', { ...at, who: EDDIE }, /no right of their own.*through "Finance Members"/)
    await w.refused('take-right-away', { ...at, who: 'nobody@acme.test' }, /no right of their own/)
  })
})

describe('what the yes said and what came', () => {
  // the same steps in each run, and others for each number
  const chance = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
  test.each([1, 2, 3, 4, 5, 6])('are the same after forty steps over all kinds, one after the other (%d)', async (seed) => {
    const next = chance(seed * 7919)
    const one = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]!
    const places: Record<string, JsonObject> = { site: { site: FINANCE }, list: { list: LIST }, library: { library }, folder: { library, file: '2026' }, file: at }
    /** Who may do what there, by name. */
    const all = async (): Promise<Record<string, Record<string, string>>> =>
      Object.fromEntries(await Promise.all(Object.entries(places).map(async ([name, where]) => [name, Object.fromEntries((await w.out('read-who-may-open', where)).people.map(({ who, may: what }: any) => [who, what]))])))
    const inherits = async (name: string): Promise<boolean> => (await w.out('read-who-may-open', places[name]!)).isInherited
    const [below, kept] = [{ site: ['list', 'library', 'folder', 'file'], list: [], library: ['folder', 'file'], folder: ['file'], file: [] } as Record<string, string[]>, new Map<string, string>()]
    const [done, refused] = [new Set<string>(), new Set<string>()]
    for (let step = 0; step < 40; step++) {
      // SharePoint takes only so many calls in a minute
      w.later(61_000)
      const place = one(Object.keys(places))
      const action = one(['end-inherited-rights', 'inherit-rights-again', 'give-right', 'give-right', 'take-right-away', 'put-rights-back'])
      const who = one([ADAM, EDDIE, MIA, 'accounting@fabrikam.test', 'Finance Visitors', 'Finance Members'])
      const input: JsonObject = { ...places[place], ...(action === 'give-right' ? { who, may: one(['read', 'change']) } : action === 'take-right-away' ? { who } : action === 'put-rights-back' ? { before: kept.get(place) ?? '' } : {}) }
      const told = `${seed}.${step}: ${action} ${place} ${JSON.stringify(input)}`
      const before = await all()
      const follows = await Promise.all(below[place]!.map(inherits))
      const shown = await w.shown(action, input).catch(() => null)
      const outcome = await w.ask(action, input, { agreed: shown } as never)
      const after = await all()
      if (outcome.kind !== 'done') {
        refused.add(action)
        expect({ told, after }).toEqual({ told, after: before })
        continue
      }
      done.add(action)
      if (typeof (outcome.output as any).before === 'string') kept.set(place, (outcome.output as any).before)
      const wanted = { ...before[place] }
      for (const [name, , now] of shown === null ? [] : rows(shown)) {
        if (now === null) delete wanted[name]
        else wanted[name] = now
      }
      expect({ told, there: after[place] }).toEqual({ told, there: wanted })
      // what lies below and has no rights of its own follows, and everything else stays as it was
      for (const [other, people] of Object.entries(after)) {
        const at = below[place]!.indexOf(other)
        const parents = at < 0 ? [] : below[place]!.slice(0, at).filter((between) => below[between]!.includes(other))
        const isLed = at >= 0 && follows[at]! && parents.every((between) => follows[below[place]!.indexOf(between)])
        if (other !== place) expect({ told, other, people }).toEqual({ told, other, people: isLed ? after[place]! : before[other]! })
      }
    }
    expect(done.size).toBeGreaterThanOrEqual(4)
  }, 60_000)
})

describe('what only a person does', () => {
  test('something is never opened to everybody, and nobody becomes or stops being an owner', async () => {
    await w.agreed('end-inherited-rights', at)
    await w.refused('give-right', { ...at, who: 'everybody@fabrikam.test', may: 'read' }, /Only a person opens something to everybody/, 'not_allowed')
    await w.refused('take-right-away', { ...at, who: 'Finance Owners' }, /Only a person takes the right of an owner/, 'not_allowed')
    expect((await w.ask('give-right', { ...at, who: ADAM, may: 'own' })).kind).not.toBe('done')
    await w.refused('give-right', { ...at, who: 'someone@northwind.test', may: 'read' }, /does not know/)
    await w.refused('give-right', { ...at, who: OTTO, may: 'read' }, /"Otto Outside" is a guest/, 'not_allowed')
    await w.refused('give-right', { ...at, who: 'Friends', may: 'read' }, /no group with this name/)
    // the way back is a text that anybody could write
    for (const [before, words] of [
      [{ add: [[5, FULL]], remove: [] }, /makes somebody an owner/], [{ inherits: false, isBare: true, add: [[5, FULL]], remove: [] }, /makes somebody an owner/], [{ add: [[77, READ]], remove: [] }, /not known to this site/], [{ add: [[5, 99]], remove: [] }, /level of rights/],
    ] as const) {
      const outcome = await w.ask('put-rights-back', { ...at, before: JSON.stringify(before) })
      expect(outcome).toMatchObject({ kind: expect.stringMatching(/^(refused|not_sent)$/), message: expect.stringMatching(words) })
    }
    for (const before of ['', 'x', '[]', '{"add":[["5","1"]],"remove":[]}', '{"add":[]}', 'null', '7', '{"add":[],"remove":[],"expects":1}']) await w.refused('put-rights-back', { ...at, before }, before === '' ? /"before"/ : /"before" is what an action that changes rights has given/)
    expect(may(await w.out('read-who-may-open', at))).toEqual(GROUPS)
  })
  test('everybody or a guest has a right that a person gave: it can go, and only a person gives it again', async () => {
    const token = await (await w.graph.accountOf('mia', 'User.Read', 'SharePoint:AllSites.FullControl')).tokenFor('https://fabrikam.sharepoint.com/.default')
    const point = async (path: string, body?: unknown) => {
      const { status, body: got } = await w.graph.call(token, 'POST', `${w.apps.at('fabrikam.sharepoint.com')}/sites/finance/_api/web/${path}`, body)
      expect(status).toBe(200)
      return got
    }
    for (const [name, who, login] of [['Everyone except external users', 'everybody', COMPANY[1]!.LoginName], ['Otto Outside', 'person', 'i:0#.f|membership|otto_northwind.test#EXT#@fabrikam.test']] as const) {
      const { Id } = await point('ensureuser', { logonName: login })
      await point(`roleassignments/addroleassignment(principalid=${Id},roledefid=${READ})`)
      expect((await w.out('read-who-may-open', { site: FINANCE })).people.find((one: any) => one.who === name)).toMatchObject({ kind: who, may: 'read' })
      await w.refused('give-right', { site: FINANCE, who: name, may: 'change' }, /Only a person/, 'not_allowed')
      const { before } = await w.agreed('take-right-away', { site: FINANCE, who: name })
      expect(may(await w.out('read-who-may-open', { site: FINANCE }))).toEqual(GROUPS)
      await w.refused('put-rights-back', { site: FINANCE, before }, /Only a person/, 'not_allowed')
      // what a list has of the site goes with its own rights, and that is said before
      await point(`roleassignments/addroleassignment(principalid=${Id},roledefid=${READ})`)
      await w.agreed('end-inherited-rights', at)
      await point(`roleassignments/removeroleassignment(principalid=${Id},roledefid=${READ})`)
      expect(notesOf(await w.done('inherit-rights-again', at))).toBe(`Only a person can give "${name}" back what they had here.`)
    }
  })
})

test('a program with a certificate is let in, and one with a secret is told why not', async () => {
  await w.asProgram([], 'Sites.Selected')
  const outcome = await w.ask('read-who-may-open', { site: FINANCE })
  expect(outcome).toMatchObject({ code: 'not_with_this_sign_in', message: expect.stringContaining('certificate') })
})
