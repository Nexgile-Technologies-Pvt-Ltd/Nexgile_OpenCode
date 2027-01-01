/** Who looks is told once in a third of a second, however many pages say something (GRF-5): each telling is a read of the map for everybody who looks. */
import { afterEach, expect, test } from 'bun:test'
import { Looking, LOOKING_CHANNEL, TOLD_EVERY_MS } from '../looking.ts'

const [ACME, GLOBEX] = [crypto.randomUUID(), crypto.randomUUID()]
let looking: Looking | null = null
afterEach(() => looking?.close())

async function start(): Promise<{ say: (orgId: string, entry: string | null | false, window?: string) => void; told: string[] }> {
  const told: string[] = []
  let hear: (payload: string) => void = () => undefined
  const db = {
    listen: (channel: string, onPayload: (payload: string) => void) => {
      expect(channel).toBe(LOOKING_CHANNEL)
      hear = onPayload
      return Promise.resolve({ unlisten: () => Promise.resolve() })
    },
    notify: () => Promise.resolve(),
  }
  looking = new Looking({ db: db as never, onChange: (orgId) => told.push(orgId), onError: (err) => { throw err } })
  await looking.listen()
  const userId = crypto.randomUUID()
  return { told, say: (orgId, entry, window = crypto.randomUUID()) => hear(JSON.stringify([orgId, userId, window, entry])) }
}

test('two hundred pages at the same moment are told once, and each organisation for itself', async () => {
  const { say, told } = await start()
  for (let n = 0; n < 200; n++) say(ACME, `object/o${n}`)
  say(GLOBEX, null)
  expect(told).toEqual([])
  await Bun.sleep(TOLD_EVERY_MS + 100)
  expect(told.sort()).toEqual([ACME, GLOBEX].sort())
  say(ACME, 'object/plan')
  await Bun.sleep(TOLD_EVERY_MS + 100)
  expect(told.filter((id) => id === ACME)).toHaveLength(2)
})

test('a page that only says again that it is there is told to nobody, nor what is no message', async () => {
  const { say, told } = await start()
  const window = crypto.randomUUID()
  say(ACME, 'object/order', window)
  await Bun.sleep(TOLD_EVERY_MS + 100)
  for (let n = 0; n < 5; n++) say(ACME, 'object/order', window)
  say('not an id', 'object/order')
  say(ACME, 'x'.repeat(5_000))
  say(ACME, false)
  await Bun.sleep(TOLD_EVERY_MS + 100)
  expect(told).toEqual([ACME])
  say(ACME, false, window)
  await Bun.sleep(TOLD_EVERY_MS + 100)
  expect(told).toEqual([ACME, ACME])
})
