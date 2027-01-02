/**
 * A stand-in for the model's process (embedder.test.ts): the same lines in and out, and a vector whose first number is
 * the text's length. Some texts make it behave as a real one may: end, hang, fail, or answer something else.
 */
import { addedByWindows } from '../../../../__tests__/windows-environment.ts'

const LENGTH = 384
/** What a process gets from its shell or from Windows is not the service's, and that the library reports nothing to its maker (CTL-10) is no secret. */
const foreign = (name: string) => !['PATH', 'PWD', 'SHLVL', '_', 'ORT_DISABLE_TELEMETRY'].includes(name.toUpperCase()) && !addedByWindows(name)
const say = (x: unknown) => process.stdout.write(`${JSON.stringify(x)}\n`)
if (process.argv.includes('--no-model')) process.exit(1)
if (process.argv.includes('--never-ready')) await Bun.sleep(60_000)
say({ ready: true })
const grown: Uint8Array[] = []
for await (const line of console) {
  const { id, text } = JSON.parse(line) as { id: number; text: string }
  if (text === 'end') process.exit(3)
  if (text === 'hang') await Bun.sleep(60_000)
  if (text === 'fail') say({ id, error: 'no such operator' })
  else if (text === 'other') process.stdout.write('not a line of ours\n')
  else if (text === 'short') say({ id, vector: 'AAAA' })
  else if (text === 'grow') {
    for (let i = 0; i < 40; i++) grown.push(new Uint8Array(20 * 1024 * 1024).fill(i + 1))
    await Bun.sleep(60_000)
  } else {
    if (text.startsWith('slow')) await Bun.sleep(300)
    const v = new Float32Array(LENGTH)
    v[0] = text.length
    v[1] = process.pid
    // the names of its environment that are not its own, one number for each letter
    if (text === 'environment') v.fill(0).set(Array.from(Object.keys(process.env).filter(foreign).join(' ').slice(0, LENGTH), (letter) => letter.charCodeAt(0)))
    say({ id, vector: Buffer.from(v.buffer).toString('base64') })
  }
}
