/** The list of all work of a computer (CLI-8): its own chats with those of the cloud, what the windows are told, and the number on the icon. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ALL_WORK_ROUTES } from '@nexgile/platform-client'
import { withChange, type WorkChange, type WorkList } from '@nexgile/shared/all-work/change'
import type { WorkAnswer, WorkEntry } from '@nexgile/shared/all-work/types'
import { AllWork } from '../service'
import { asks, entry, FakeWorkCloud as Cloud } from './fake-work-cloud'

const ADDRESS = 'https://cloud.test'
const ACME = '01a2273d-97a2-7000-9e62-918f72541c91'
const SHOP = '01a2273d-97a2-7000-9e62-918f72541c92'

let folder: string
let running: AllWork[] = []
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'all-work-')) })
afterEach(() => {
  for (const work of running.splice(0)) work.stop()
  rmSync(folder, { recursive: true, force: true })
})

/** The computer, with its windows. A second is a millisecond. */
function computer(cloud: Cloud, { address = ADDRESS as string | null, isSignedIn = true } = {}) {
  const here = {
    address, isSignedIn, entries: new Map<string, WorkEntry[]>([['ws', []]]), reads: 0, isBroken: false,
    answers: [] as unknown[], pushes: [] as WorkChange[], counts: [] as Array<number | null>, follows: new Set<() => void>(), warnings: [] as string[],
    list: null as WorkList | null,
    changed() { for (const listener of here.follows) listener() },
  }
  const work = new AllWork({
    account: {
      address: () => here.address,
      token: async () => 'token-1',
      organisations: async () => {
        if (!cloud.isReachable) throw new TypeError('fetch failed')
        return here.isSignedIn ? [{ id: ACME, slug: 'acme', name: 'Acme' }] : null
      },
    },
    work: {
      entries: async ({ id }) => {
        here.reads++
        if (here.isBroken) throw new Error('broken')
        return structuredClone(here.entries.get(id) ?? [])
      },
      answer: async ({ id }, kind, chat, askId, answer) => {
        here.answers.push([id, kind, chat, askId, answer])
        here.entries.set(id, [entry(chat, { state: 'works', isInTurn: true })])
        return 'taken'
      },
    },
    workspaces: () => [...here.entries.keys()].map(id => ({ id, name: id, root: folder })),
    follow: changed => {
      here.follows.add(changed)
      return () => here.follows.delete(changed)
    },
    push: change => {
      here.pushes.push(change)
      // As a window keeps it
      if (here.list) here.list = withChange(here.list, change) ?? here.list
    },
    count: waiting => here.counts.push(waiting),
    file: join(folder, 'all-work.json'), clientName: 'test', log: { warn: message => here.warnings.push(message) }, fetch: cloud.fetch, timeScale: 0.001,
  })
  running.push(work)
  return { work, here }
}
const until = async (what: () => boolean) => {
  for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(5)
  expect(what()).toBe(true)
}
const keys = (list: WorkList | null) => list?.items.map(({ key }) => key).sort()

describe('whether the list is there', () => {
  test('switched off in the cloud: nothing of the computer is read, nobody is told, and the icon counts as before', async () => {
    const cloud = new Cloud()
    cloud.isOn = false
    const { work, here } = computer(cloud)
    here.entries.set('ws', [asks('one')])
    await work.start()
    await until(() => cloud.asked.length > 0)
    expect(await work.list(true)).toMatchObject({ isOffered: false, waiting: 0, sources: [], items: [] })
    expect([here.reads, here.follows.size, existsSync(join(folder, 'all-work.json'))]).toEqual([0, 0, false])
    expect(here.counts.filter(count => count !== null)).toEqual([])
    expect(here.pushes.some(({ isOffered }) => isOffered)).toBe(false)
  })

  test('nobody signed in: nothing is asked', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud, { address: null })
    await work.start()
    await Bun.sleep(20)
    expect([cloud.asked, here.reads]).toEqual([[], 0])
  })

  test('it stays without a line, also after a start of the app, and what the cloud said last stays', async () => {
    const cloud = new Cloud()
    cloud.entries = [asks('far')]
    const first = computer(cloud)
    await first.work.start()
    await until(() => existsSync(join(folder, 'all-work.json')))
    expect(JSON.parse(readFileSync(join(folder, 'all-work.json'), 'utf8'))).toEqual({ version: 1, address: ADDRESS, organisations: [{ id: ACME, slug: 'acme', name: 'Acme' }] })
    first.here.list = await first.work.list(true)
    await until(() => first.here.list!.items.length === 1)
    cloud.isReachable = false
    await until(() => first.here.list!.sources.some(({ state }) => state === 'failed'))
    expect(keys(first.here.list)).toEqual([`cloud/${SHOP}/chat/far`])
    first.work.stop()

    const { work, here } = computer(cloud)
    here.entries.set('ws', [entry('near')])
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.items.length === 1)
    expect(here.list).toMatchObject({ isOffered: true })
    await until(() => here.list!.sources.find(({ id }) => id === ACME)?.state === 'failed')
    // The line is back
    cloud.isReachable = true
    await work.readAgain()
    await until(() => here.list!.items.length === 2)
  })

  test('a file of another address, or one that is broken, offers nothing', async () => {
    const cloud = new Cloud()
    cloud.isReachable = false
    for (const text of [JSON.stringify({ version: 1, address: 'https://elsewhere.test', organisations: [] }), '{', '']) {
      writeFileSync(join(folder, 'all-work.json'), text)
      const { work, here } = computer(cloud)
      await work.start()
      expect((await work.list(true)).isOffered).toBe(false)
      expect(here.reads).toBe(0)
    }
  })

  test('switched off later, or signed out: everything of it goes, and the icon counts as before', async () => {
    const cloud = new Cloud()
    cloud.entries = [asks('far')]
    const { work, here } = computer(cloud)
    here.entries.set('ws', [asks('near')])
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.waiting === 2)
    expect(here.counts.at(-1)).toBe(2)
    cloud.isOn = false
    await work.readAgain()
    await until(() => here.list!.isOffered === false)
    expect(here.list).toMatchObject({ waiting: 0, items: [], sources: [] })
    expect(here.counts.at(-1)).toBeNull()
    expect(here.follows.size).toBe(0)
    await until(() => !existsSync(join(folder, 'all-work.json')))

    cloud.isOn = true
    await work.readAgain()
    await until(() => here.list!.isOffered)
    here.address = null
    work.accountChanged()
    await until(() => here.counts.at(-1) === null)
    expect((await work.list(true)).isOffered).toBe(false)
  })

  test('the sign-in is over: the computer has its list, and the page can say why the cloud is not in it', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud)
    here.entries.set('ws', [entry('near')])
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.isOffered)
    here.isSignedIn = false
    work.accountChanged()
    await until(() => here.list!.isSignedOut)
    expect(keys(here.list)).toEqual(['computer/ws/chat/near'])
  })
})

describe('what the windows are told', () => {
  test('a page that is open hears each change; the list it keeps is the same as a new one', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud)
    await work.start()
    here.list = await work.list(true)
    for (let i = 0; i < 20; i++) {
      here.entries.set('ws', Array.from({ length: i % 5 }, (_, n) => (n % 2 ? asks(`near${n}`) : entry(`near${n}`, { doing: String(i) }))))
      cloud.entries = Array.from({ length: (i * 3) % 4 }, (_, n) => entry(`far${n}`, { doing: String(i) }))
      here.changed()
      if (i % 4 === 0) await work.list(true)
      await Bun.sleep(3)
    }
    await until(() => here.list!.items.length === 5)
    const whole = await work.list(true)
    expect(new Map(here.list!.items.map(item => [item.key, item]))).toEqual(new Map(whole.items.map(item => [item.key, item])))
    expect(here.list!.waiting).toBe(whole.waiting)
  })

  test('without a page only the number is told', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud)
    await work.start()
    await until(() => here.pushes.length > 0)
    here.entries.set('ws', [asks('near')])
    here.changed()
    await until(() => here.counts.at(-1) === 1)
    expect(here.pushes.every(({ list }) => list === null)).toBe(true)
    expect(cloud.asked.some(one => one === `GET ${new URL(ALL_WORK_ROUTES['allWork.list'].path.replace(/[{:]orgId}?/, ACME), ADDRESS).pathname}`)).toBe(false)
  })

  test('a page that does not say again that it is open is closed', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud)
    await work.start()
    await until(() => here.follows.size === 1)
    await work.list(true)
    // A minute is 60 ms here
    await Bun.sleep(120)
    const lists = here.pushes.filter(({ list }) => list).length
    here.entries.set('ws', [asks('near')])
    here.changed()
    await until(() => here.counts.at(-1) === 1)
    expect(here.pushes.filter(({ list }) => list).length).toBe(lists)
  })

  test('a workspace that can not be read keeps what it said last, and the others are there', async () => {
    const cloud = new Cloud()
    const { work, here } = computer(cloud)
    here.entries.set('ws', [entry('near')])
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.items.length === 1)
    here.isBroken = true
    here.changed()
    await until(() => here.list!.sources[0]!.state === 'failed')
    expect(keys(here.list)).toEqual(['computer/ws/chat/near'])
    expect(here.warnings.join()).not.toContain('broken')
  })
})

describe('answers', () => {
  const YES: WorkAnswer = { isAllowed: true }

  test('one of the computer goes to its chat, one of the cloud to its workspace', async () => {
    const cloud = new Cloud()
    cloud.entries = [asks('far')]
    const { work, here } = computer(cloud)
    here.entries.set('ws', [asks('near')])
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.waiting === 2)
    expect(await work.reply('computer/ws/chat/near', 'a1', YES)).toEqual({ result: 'taken' })
    expect(here.answers).toEqual([['ws', 'chat', 'near', 'a1', YES]])
    await until(() => here.list!.waiting === 1)
    expect(await work.reply(`cloud/${SHOP}/chat/far`, 'a1', YES)).toEqual({ result: 'taken' })
    expect(cloud.answers).toEqual([{ kind: 'chat', id: 'far', askId: 'a1', answer: YES }])
    await until(() => here.list!.waiting === 0)
    expect(here.counts.at(-1)).toBe(0)
  })

  test('one that does not arrive says why, in a word that a window has a sentence for', async () => {
    const cloud = new Cloud()
    cloud.entries = [asks('far')]
    const { work, here } = computer(cloud)
    await work.start()
    here.list = await work.list(true)
    await until(() => here.list!.waiting === 1)
    const key = `cloud/${SHOP}/chat/far`
    for (const [refuses, refused] of [
      [{ status: 403, code: 'forbidden' }, 'right'], [{ status: 404, code: 'not_found' }, 'gone'], [{ status: 409, code: 'conflict', reason: 'workspace_outdated' }, 'outdated'],
      [{ status: 503, code: 'unavailable', reason: 'workspace_starting' }, 'starting'], [{ status: 500, code: 'internal' }, 'failed'],
    ] as const) {
      cloud.refuses = refuses
      expect(await work.reply(key, 'a1', YES)).toEqual({ refused })
    }
    cloud.isReachable = false
    expect(await work.reply(key, 'a1', YES)).toEqual({ refused: 'offline' })
    // The question is still there
    expect(here.list!.waiting).toBe(1)
    expect(await work.reply('cloud/nowhere/chat/x', 'a1', YES)).toEqual({ result: 'over' })
  })
})

test('the search looks in the cloud', async () => {
  const cloud = new Cloud()
  cloud.entries = [entry('far', { title: 'Old invoices' }), entry('other')]
  const { work, here } = computer(cloud)
  expect(await work.find('invoices')).toEqual({ items: [], hasMore: false, failed: [] })
  await work.start()
  await until(() => here.follows.size === 1)
  expect((await work.find('invoices')).items.map(({ id }) => id)).toEqual(['far'])
  cloud.isReachable = false
  expect(await work.find('invoices')).toEqual({ items: [], hasMore: false, failed: [ACME] })
})
