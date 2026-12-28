/** SAF-2: a text on its way to a Runtime: only this Runtime opens it, and only whoever waits for it opens the answer. */
import { describe, expect, test } from 'bun:test'
import { lockText, newTextKeys, openText, readOrder, STUDIO_LINK_LIMITS, STUDIO_LINK_VERSION, StudioLinkAsk, StudioLinkTriedText, takesOrder, TextKey, textKeysOf, TextToTry } from '@nexgile/agent-spec/studio-link'
import { TRIED_LIMITS } from '../../content-rules/index.ts'
import first from './messages-1.json'
import sixth from './messages-6.json'

/** Made for this test: the private key with which a Runtime signs. */
const SIGNS = 'nWGxne_9WmC6hEr0kuwsxERJxWl7MmkZcDusAxyuf2A'
const ORDER = '0194b6a2-0000-7000-8000-0000000000f6'
const TEXT = { text: 'I am Jonas Weber 😀', place: 'input', organization: { content: {} }, ofPackage: null } as const

describe('the lock', () => {
  test('there and back: the Runtime opens the text, and the one who waits opens the answer', async () => {
    const [studio, runtime] = [await newTextKeys(), await textKeysOf(SIGNS)]
    const locked = await lockText({ mine: studio, other: runtime.publicKey, way: 'to-runtime', order: ORDER }, TEXT)
    expect(locked).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(Buffer.from(locked, 'base64url').toString('latin1')).not.toContain('Jonas')
    expect(TextToTry.parse(await openText({ mine: runtime, other: studio.publicKey, way: 'to-runtime', order: ORDER }, locked))).toEqual(TEXT as never)
    const answer = await lockText({ mine: runtime, other: studio.publicKey, way: 'to-studio', order: ORDER }, { fine: true })
    expect(await openText({ mine: studio, other: runtime.publicKey, way: 'to-studio', order: ORDER }, answer)).toEqual({ fine: true })
  })

  test('each copy of a program has the same key, which says nothing of the one with which it signs', async () => {
    const [one, two] = [await textKeysOf(SIGNS), await textKeysOf(SIGNS)]
    expect(one.publicKey).toBe(two.publicKey)
    expect(TextKey.safeParse(one.publicKey).success).toBe(true)
    expect(one.publicKey).not.toBe((await textKeysOf(SIGNS.replace('nW', 'nX'))).publicKey)
    // a program of tomorrow has to come to the same one, else it cannot open what waits
    expect(one.publicKey).toBe(sixth.ask.textKey)
  })

  test('nobody else opens it: another Runtime, another order, the other way, and a changed one', async () => {
    const [studio, runtime] = [await newTextKeys(), await textKeysOf(SIGNS)]
    const lock = { mine: studio, other: runtime.publicKey, way: 'to-runtime', order: ORDER } as const
    const right = { ...lock, mine: runtime, other: studio.publicKey }
    const locked = await lockText(lock, TEXT)
    expect(await openText(right, locked)).toEqual(TEXT)
    expect(await openText({ ...right, mine: await newTextKeys() }, locked)).toBeNull()
    expect(await openText({ ...right, order: ORDER.replace('f6', 'f7') }, locked)).toBeNull()
    expect(await openText({ ...right, way: 'to-studio' }, locked)).toBeNull()
    for (const at of [0, 20, locked.length - 1]) expect(await openText(right, `${locked.slice(0, at)}${locked[at] === 'A' ? 'B' : 'A'}${locked.slice(at + 1)}`)).toBeNull()
    for (const wrong of ['', 'A', 'no lock at all', locked.slice(0, -5)]) expect(await openText(right, wrong)).toBeNull()
  })

  test('the same text is never locked the same way twice', async () => {
    const [studio, runtime] = [await newTextKeys(), await textKeysOf(SIGNS)]
    const lock = { mine: studio, other: runtime.publicKey, way: 'to-runtime', order: ORDER } as const
    expect(await lockText(lock, TEXT)).not.toBe(await lockText(lock, TEXT))
  })

  test('the longest text has room in an order', async () => {
    const studio = await newTextKeys()
    // four bytes for two of its characters, and three for one of the others
    for (const letter of ['😀', '漢']) {
      const text = letter.repeat(TRIED_LIMITS.chars / letter.length)
      const locked = await lockText({ mine: studio, other: (await textKeysOf(SIGNS)).publicKey, way: 'to-runtime', order: ORDER }, { ...TEXT, text })
      const { order } = readOrder({ ...sixth.order, text: locked })
      expect(order).not.toBeNull()
      expect(JSON.stringify(order).length).toBeLessThan(STUDIO_LINK_LIMITS.orderBytes)
    }
  })
})

describe('the messages of the number 6', () => {
  test('are read as they were sent', () => {
    expect(STUDIO_LINK_VERSION).toBeGreaterThanOrEqual(6)
    expect(readOrder(sixth.order)).toEqual({ id: sixth.order.id, order: sixth.order as never })
    expect(StudioLinkTriedText.parse(sixth.tried)).toEqual(sixth.tried)
    expect(StudioLinkAsk.parse({ ...first.ask, ...sixth.ask }).textKey).toBe(sixth.ask.textKey)
    // a program from before has none
    expect(StudioLinkAsk.parse(first.ask).textKey).toBeUndefined()
  })

  test('nothing of the text stands beside the lock', () => {
    expect(readOrder({ ...sixth.order, place: 'input', said: 'I am Jonas Weber' }).order).toEqual(sixth.order as never)
  })

  test('it is taken by a Runtime that takes tries or tests, and by no other', () => {
    expect([['try'], ['tests'], ['tables', 'releases', 'rules'], []].map((takes) => takesOrder(takes, 'text'))).toEqual([true, true, false, false])
  })
})
