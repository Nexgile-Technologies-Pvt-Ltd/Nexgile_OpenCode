/** A made-up screen of a Windows or a Mac (`../../own/hands.ts` starts it in the place of the real program). What it says is in `<folder>/says.json`; what it is asked goes to `<folder>/asked`. */
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const folder = process.argv[2]!
let before = ''
/** How often the phones were asked for: the simulator is too busy for the first `busy` ones. */
let asked = 0
for await (const line of createInterface({ input: process.stdin })) {
  const [id, op, ...words] = line.split('\t')
  const says = JSON.parse(readFileSync(join(folder, 'says.json'), 'utf8')) as { why: string; width: number; height: number; blue: number; windows: object[]; clipboard: string; phones?: Record<string, { frame: object; parts: object[] }>; busy?: number }
  if (!['picture', 'windows', 'why', 'phone'].includes(op!)) appendFileSync(join(folder, 'asked'), `${[op, ...words].join(' ')}\n`)
  if (op === 'activate' && words[0] === '13') process.exit(13)
  const size = { width: says.width, height: says.height }
  let pixels = Buffer.alloc(0)
  let said: object = {}
  if (op === 'why') said = { why: says.why, ...size }
  else if (op === 'windows') said = { windows: says.windows }
  else if (op === 'phone' && asked++ < (says.busy ?? 0)) said = asked % 2 === 0 ? {} : { error: 'the simulator does not answer' }
  else if (op === 'phone') said = says.phones?.[Buffer.from(words[1]!, 'base64').toString()] ? { frame: says.phones[Buffer.from(words[1]!, 'base64').toString()]!.frame, ...(words[2] === 'all' ? { parts: says.phones[Buffer.from(words[1]!, 'base64').toString()]!.parts } : {}) } : { error: 'the simulator has no window for this phone' }
  else if (op === 'pointer') said = { pointer: { x: 7, y: 8 } }
  else if (op === 'copied') said = { text: Buffer.from(says.clipboard).toString('base64') }
  else if (op === 'picture') {
    const now = JSON.stringify([size, says.blue])
    // blue, green, red, nothing
    if (words[0] !== 'changed' || now !== before) pixels = Buffer.alloc(says.width * says.height * 4, Buffer.from([says.blue, 20, 30, 0]))
    before = now
    said = { ...size, bytes: pixels.length }
  } else if (op === 'text' && Buffer.from(words[0]!, 'base64').toString() === 'refused') said = { error: 'somebody else has the keyboard' }
  process.stdout.write(Buffer.concat([Buffer.from(`${JSON.stringify({ id: Number(id), ...said })}\n`), pixels]))
}
