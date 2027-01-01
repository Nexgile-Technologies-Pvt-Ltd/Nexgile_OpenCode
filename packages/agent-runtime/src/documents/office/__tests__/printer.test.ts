/** Files as PDFs (FIL-4): by the service, by a process here, and where neither can do it. The pages are looked at in `printed-pages.test.ts`. */
import { afterEach, describe, expect, test } from 'bun:test'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { NotNow } from '../../../contracts/index.ts'
import type { OwnProcessAnswer, RunOptions } from '../../../own-process/index.ts'
import { OfficeOrder } from '../order.ts'
import { createPrinter } from '../printer.ts'

const PATH = process.env.PATH
afterEach(() => void (process.env.PATH = PATH))
const FILE = Uint8Array.of(1, 2, 3)
const pdf = Uint8Array.from({ length: 256 }, (_, at) => at)

function says(answer: OwnProcessAnswer | Error) {
  const asked: Array<[Uint8Array, RunOptions | undefined]> = []
  return { asked, run: async (bytes: Uint8Array, options?: RunOptions) => (asked.push([bytes, options]), answer instanceof Error ? Promise.reject(answer) : answer) }
}
const never = { run: () => Promise.reject(new Error('Nobody may ask here')) }
const printed = (said: unknown): OwnProcessAnswer => ({ ok: true, said: JSON.stringify(said) })

describe('a PDF', () => {
  test('comes from the service of the installation, with an order that it takes, and byte for byte', async () => {
    const office = says(printed({ ok: true, pdf: Buffer.from(pdf).toString('base64') }))
    const { signal } = new AbortController()
    expect(await createPrinter(office, never).print(TYPES.pptx, FILE, signal)).toEqual({ ok: true, pdf })
    expect(office.asked).toEqual([[FILE, { args: ['print', TYPES.pptx], startsOthers: true, signal }]])
    expect(OfficeOrder.parse(office.asked[0]![1]!.args)).toEqual(['print', TYPES.pptx])
    // no other kind of file, and no option for LibreOffice
    for (const order of [['print', TYPES.doc], ['print', 'docx'], ['print', TYPES.docx, 'pdf:x'], ['print']]) expect(OfficeOrder.safeParse(order).success).toBe(false)
  })

  test('comes from a process here where no service is set up', async () => {
    const here = says(printed({ ok: true, pdf: '' }))
    expect(await createPrinter(null, here).print(TYPES.docx, FILE)).toEqual({ ok: true, pdf: new Uint8Array() })
    expect(here.asked).toEqual([[FILE, { args: ['print', TYPES.docx], startsOthers: true }]])
  })

  test('is not there when it takes too much, when LibreOffice cannot read the file, and when it is nowhere', async () => {
    const why = (answer: OwnProcessAnswer) => createPrinter(says(answer)).print(TYPES.docx, FILE)
    expect(await why({ ok: false, why: 'too_much' })).toEqual({ ok: false, why: 'too_much' })
    expect(await why({ ok: false, why: 'broken' })).toEqual({ ok: false, why: 'broken' })
    expect(await why(printed({ ok: false, why: 'broken' }))).toEqual({ ok: false, why: 'broken' })
    process.env.PATH = '/nowhere'
    expect(await createPrinter(null).print(TYPES.docx, FILE)).toEqual({ ok: false, why: 'not_here' })
  })

  test('is waited for while the service is away, or the server has no memory left', async () => {
    const away = new NotNow('The service is away.')
    await expect(createPrinter(says(away)).print(TYPES.docx, FILE)).rejects.toBe(away)
    const failure = await createPrinter(says({ ok: false, why: 'no_room' })).print(TYPES.docx, FILE).then(() => null, (error: unknown) => error)
    expect(NotNow.is(failure)).toBe(true)
  })
})
