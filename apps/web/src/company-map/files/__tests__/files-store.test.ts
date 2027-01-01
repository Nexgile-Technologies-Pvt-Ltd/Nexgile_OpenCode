/** The steps of bringing in files (USE-9): chosen, compared, brought in, and what happens when the map changes, the line breaks or somebody chooses other files in between. */
import { beforeEach, describe, expect, test } from 'bun:test'
import { comingIn, FilesStore } from '../files-store'
import { compared, entry, FilesService, pickOf, Refused, SEEN } from './files-service'

let service: FilesService
let store: FilesStore
const at = () => store.getSnapshot()
beforeEach(() => { service = new FilesService(); store = new FilesStore(service.client, 'org') })

describe('from a choice to drafts', () => {
  test('compares first, and brings in only when somebody says so', async () => {
    service.answers = [compared({ new: 1, changed: 1 }, [entry('turnover', 'changed'), entry('margin', 'new')])]
    const seen: (string | null)[] = []
    store.subscribe(() => { seen.push(at().doing) })
    await store.choose(pickOf())
    expect(seen).toEqual(['packing', 'packing', 'comparing', null])
    expect([at().files, comingIn(at()), at().taken]).toEqual([{ name: 'shop', others: 1 }, 2, null])
    expect(service.calls.map(({ id }) => id)).toEqual(['companyMapFiles.compare'])
    await store.take()
    expect(service.calls.at(-1)).toMatchObject({ id: 'companyMapFiles.take', input: { params: { orgId: 'org' }, query: { seen: SEEN, again: 'false' } } })
    expect(service.calls[1]!.bytes).toEqual(service.calls[0]!.bytes)
    expect(at().taken).toMatchObject({ new: 1, changed: 1 })
  })
  test('the older and the refused ones only with the tick', async () => {
    service.answers = [compared({ changed: 1, older: 2, refused: 3 }, [])]
    await store.choose(pickOf())
    expect(comingIn(at())).toBe(1)
    store.setAgain(true)
    expect(comingIn(at())).toBe(6)
    await store.take()
    expect(service.calls.at(-1)!.input.query).toEqual({ seen: SEEN, again: 'true' })
  })
  test('with a mistake nothing is sent', async () => {
    service.answers = [{ ...compared({}, []), seen: null, mistakesTotal: 1 }]
    await store.choose(pickOf())
    await store.take()
    expect(service.calls.length).toBe(1)
  })
  test('two presses at once bring them in once', async () => {
    await store.choose(pickOf())
    await Promise.all([store.take(), store.take()])
    expect(service.calls.filter(({ id }) => id === 'companyMapFiles.take').length).toBe(1)
  })
})

describe('what comes in between', () => {
  test('the map changed: it is compared once more and says so, and a second press brings in what is shown now', async () => {
    service.answers = [compared({ new: 2 }, []), compared({ new: 1, same: 1 }, [])]
    await store.choose(pickOf())
    store.setAgain(true)
    service.refuse = new Refused(409, 'conflict', { reason: 'changed' })
    await store.take()
    expect([at().isNew, comingIn(at()), at().taken, at().error, at().again]).toEqual([true, 1, null, null, true])
    await store.take()
    expect([at().isNew, at().taken !== null]).toEqual([false, true])
  })
  test('any other refusal stays on the page beside what was compared', async () => {
    await store.choose(pickOf())
    for (const refused of [new Refused(403, 'forbidden'), new Refused(503, 'unavailable'), new Refused(409, 'conflict', { reason: 'full' })]) {
      service.refuse = refused
      await store.take()
      expect([at().error, at().doing, at().compared !== null, at().taken]).toEqual([refused, null, true, null])
    }
  })
  test('the line breaks while it compares: the same files again', async () => {
    service.refuse = new Refused(503, 'unavailable')
    await store.choose(pickOf())
    expect([at().compared, at().error instanceof Refused, at().files?.name]).toEqual([null, true, 'shop'])
    await store.compare()
    expect([at().compared !== null, at().error]).toEqual([true, null])
  })
  test('an answer about files that somebody replaced is not shown', async () => {
    service.answers = [compared({ new: 9 }, []), compared({ new: 1 }, [])]
    const gate = Promise.withResolvers<void>()
    service.wait = gate.promise
    const first = store.choose(pickOf())
    while (service.calls.length === 0) await Bun.sleep(1)
    service.wait = null
    await store.choose(pickOf())
    gate.resolve()
    await first
    expect(comingIn(at())).toBe(1)
  })
  test('away from the page while it comes in, and then other files', async () => {
    await store.choose(pickOf())
    const gate = Promise.withResolvers<void>()
    service.wait = gate.promise
    const taking = store.take()
    store.startAgain()
    gate.resolve()
    await taking
    expect([at().taken, at().compared, at().files, at().doing]).toEqual([null, null, null, null])
  })
  test('files that are no map do not leave the computer', async () => {
    await store.choose({ files: [], hidden: 0 })
    expect([at().notPacked, service.calls.length, at().doing]).toEqual(['no_map', 0, null])
  })
  test('a folder that cannot be opened at all', async () => {
    await store.choose(Promise.reject(new DOMException('no', 'NotReadableError')))
    expect([at().notPacked, at().doing]).toEqual(['not_readable', null])
  })
})
