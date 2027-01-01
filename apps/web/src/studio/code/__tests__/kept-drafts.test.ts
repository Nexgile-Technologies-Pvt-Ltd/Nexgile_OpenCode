/** What was not saved stays in the browser (STU-6): for whom, for how long, and what another open tab changes about it. */
import { describe, expect, test } from 'bun:test'
import { IDBFactory } from 'fake-indexeddb'
import { clearWorkspaceDataFromBrowser } from '../../../security/clear-browser-data'
import { draftKeeper, KEPT_DAYS, type DraftOwner } from '../kept-drafts'

const DAY = 24 * 60 * 60 * 1000
const OLIVIA: DraftOwner = { userId: 'olivia', orgId: 'acme', projectId: 'refunds' }

/** The locks of a browser, as far as a draft needs them. */
class Locks {
  readonly held = new Set<string>()
  async request(name: string, _options: unknown, run: (lock: unknown) => Promise<void>) {
    this.held.add(name)
    await run({ name })
    this.held.delete(name)
  }
  async query() {
    return { held: [...this.held].map((name) => ({ name })) }
  }
}

function browser() {
  const databases = new IDBFactory()
  const locks = new Locks()
  let time = 1_000 * DAY
  return {
    databases, locks,
    pass: (ms: number) => { time += ms },
    tab: (owner: Partial<DraftOwner> = {}) => draftKeeper({ ...OLIVIA, ...owner }, { databases, locks: locks as unknown as LockManager, now: () => time }),
    now: () => time,
  }
}
const draft = (id: string, at: number, text: string | null = 'x') => ({ id, base: 3, changes: [['workflows/refund.yaml', text]] as [string, string | null][], at })

describe('what this browser keeps', () => {
  test('the same person finds their drafts of this project again, the newest first, with every character', async () => {
    const { tab, now } = browser()
    const words = 'title: "العربية 中文 😀"\n\ttab \u0000 \uFEFF\n'
    await tab().keep(draft('a', now() - 5))
    await tab().keep(draft('b', now(), words))
    await tab().keep({ ...draft('a', now() - 2, null) })
    expect(await tab().list()).toEqual([{ ...OLIVIA, ...draft('b', now(), words) }, { ...OLIVIA, ...draft('a', now() - 2, null) }])
    await tab().forget('b')
    expect((await tab().list()).map(({ id }) => id)).toEqual(['a'])
  })

  test('nobody else sees them: another person, another organisation, another project', async () => {
    const { tab, now } = browser()
    await tab().keep(draft('a', now()))
    for (const other of [{ userId: 'eddie' }, { orgId: 'globex' }, { projectId: 'orders' }]) expect(await tab(other).list()).toEqual([])
  })

  test(`after ${KEPT_DAYS} days they are gone, whoever looks`, async () => {
    const { tab, now, pass } = browser()
    await tab().keep(draft('old', now()))
    pass(KEPT_DAYS * DAY)
    await tab().keep(draft('new', now()))
    expect((await tab().list()).map(({ id }) => id)).toEqual(['new', 'old'])
    pass(1)
    expect(await tab({ userId: 'eddie' }).list()).toEqual([])
    pass(-1)
    expect((await tab().list()).map(({ id }) => id)).toEqual(['new'])
    // also at the first look of the person themselves, which deletes it
    pass(KEPT_DAYS * DAY + 1)
    expect(await tab().list()).toEqual([])
  })

  test('a draft that another tab still writes is not offered, until that tab is gone', async () => {
    const { tab, now } = browser()
    const first = tab()
    const letGo = first.hold('a')
    await first.keep(draft('a', now()))
    expect(await tab().list()).toEqual([])
    letGo()
    await Bun.sleep(0)
    expect(await tab().list()).toHaveLength(1)
  })

  test('without locks everything is offered', async () => {
    const databases = new IDBFactory()
    const keeper = () => draftKeeper(OLIVIA, { databases, locks: undefined as unknown as LockManager, now: () => 5 })
    keeper().hold('a')()
    await keeper().keep(draft('a', 5))
    expect(await keeper().list()).toHaveLength(1)
  })

  test('signing out deletes them although editors are open, and writing again after that works', async () => {
    const { tab, databases, now } = browser()
    const [one, two] = [tab(), tab()]
    await one.keep(draft('a', now()))
    await two.keep(draft('b', now()))
    await clearWorkspaceDataFromBrowser({ local: null, session: null, caches: null, drafts: databases })
    expect(await databases.databases()).toEqual([])
    expect(await one.list()).toEqual([])
    await one.keep(draft('c', now()))
    expect(await two.list()).toHaveLength(1)
    one.close()
    two.close()
    two.close()
  })

  test('a browser that refuses says so each time, and not for ever', async () => {
    const { databases } = browser()
    let refuses = true
    const guarded = { open: (name: string, version: number) => { if (refuses) throw new DOMException('denied', 'SecurityError'); return databases.open(name, version) } } as unknown as IDBFactory
    const keeper = draftKeeper(OLIVIA, { databases: guarded, locks: new Locks() as unknown as LockManager, now: () => 5 })
    await expect(keeper.list()).rejects.toThrow('denied')
    await expect(keeper.keep(draft('a', 5))).rejects.toThrow('denied')
    await Bun.sleep(0)
    refuses = false
    await keeper.keep(draft('a', 5))
    expect(await keeper.list()).toHaveLength(1)
  })
})
