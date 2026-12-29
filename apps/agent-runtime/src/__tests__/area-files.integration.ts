/** All files of an area (FIL-7), over the API of the running program: the list, what deletes them, and what a hold keeps. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AREA, openPaperShop, type PaperShop } from './paper-shop.ts'

setDefaultTimeout(60_000)
let shop: PaperShop
beforeAll(async () => {
  shop = await openPaperShop()
}, 60_000)
afterAll(() => shop?.close())

const list = async (query: object = {}, who = shop.olga) => (await shop.ask('GET', `/files?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`, undefined, who)).body

describe('the list', () => {
  test('has every file with its case, who gave it and until when it stays', async () => {
    const one = await shop.paper('A-1', 'invoice.txt', 'Pay within 14 days to DE89 3704 0044 0532 0130 00.')
    const two = await shop.asked('A-2', { name: 'letter.txt', text: 'It comes within 3 days.' })
    const { files, next, timeZone } = await list()
    console.log(JSON.stringify(files, null, 1), next, timeZone, one, two)
    console.log(await shop.objects(), await shop.rowsWith('0532 0130'), await shop.rowsWith('within 3 days'), AREA)
    console.log(JSON.stringify((await shop.ask('GET', '/files-space')).body))
    expect(files).toHaveLength(3)
  })
})
