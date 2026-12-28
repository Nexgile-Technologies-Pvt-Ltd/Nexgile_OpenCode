/** The process that draws one page for somebody who looks at it, as `child.ts` reads one, or says how many there are. The picture goes to the standard output, in base64. */
import type { ShowOptions } from '@nexgile/text-recognition'
import { type PageForm, pagesOf, showPage } from './draw.ts'

export interface ShowOrder extends ShowOptions {
  form: PageForm
  page: number
}

/** Asks only for the number of pages. */
export interface CountOrder {
  count: PageForm
}

// a library of pictures says there what it does not like, and only the answer may stand there
console.log = () => {}

const order = JSON.parse(process.argv[2]!) as ShowOrder | CountOrder
const file = new Uint8Array(await Bun.stdin.arrayBuffer())
if ('count' in order) await Bun.write(Bun.stdout, String(await pagesOf(order.count, file)))
else {
  const { form, page, ...options } = order
  const { bytes, width, height } = await showPage(form, file, page, options)
  await Bun.write(Bun.stdout, JSON.stringify({ base64: Buffer.from(bytes).toString('base64'), width, height }))
}
