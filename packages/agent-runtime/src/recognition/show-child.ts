/** The process that draws one page for somebody who looks at it, as `child.ts` reads one. The picture goes to the standard output, in base64. */
import type { ShowOptions } from '@nexgile/text-recognition'
import { type PageForm, showPage } from './draw.ts'

export interface ShowOrder extends ShowOptions {
  form: PageForm
  page: number
}

// a library of pictures says there what it does not like, and only the answer may stand there
console.log = () => {}

const { form, page, ...options } = JSON.parse(process.argv[2]!) as ShowOrder
const { bytes, width, height } = await showPage(form, new Uint8Array(await Bun.stdin.arrayBuffer()), page, options)
await Bun.write(Bun.stdout, JSON.stringify({ base64: Buffer.from(bytes).toString('base64'), width, height }))
