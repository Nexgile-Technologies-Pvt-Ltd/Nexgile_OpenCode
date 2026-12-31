/**
 * What has to stand nowhere (END-4, #2214), looked for after a day under load: the keys, passwords and sign-ins of everybody in the database, in the logs
 * and in what Studio heard, and what people wrote in the logs. Under load, much is written down that is not on a quiet day: errors, tries and late answers.
 */
import { closeSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Installation } from './installation.ts'

export interface Nowhere {
  /** By its name, which may be said. The value may not. */
  secrets: ReadonlyMap<string, string>
  words: readonly string[]
}

/** As it is, and as a column with bytes shows it, also when it is itself written in Base64. */
const formsOf = (secret: string): string[] => [...new Set([secret, Buffer.from(secret).toString('hex'), Buffer.from(secret, 'base64').toString('hex')])].filter((form) => form.length >= 12)

/** Which of these words stand in a stream or a file, each once. `grep` reads some gigabytes in the time in which this process reads one. */
async function foundIn(from: ReadableStream<Uint8Array> | string, words: readonly string[], folder: string): Promise<Set<string>> {
  const list = join(folder, `words-${crypto.randomUUID()}`)
  writeFileSync(list, words.join('\n'), { mode: 0o600 })
  const file = typeof from === 'string' ? openSync(from, 'r') : null
  try {
    const grep = Bun.spawn(['grep', '-a', '-F', '-o', '-f', list], { env: { PATH: process.env.PATH ?? '', LC_ALL: 'C' }, stdin: file ?? (from as ReadableStream<Uint8Array>), stdout: 'pipe', stderr: 'pipe' })
    const [out, err] = await Promise.all([new Response(grep.stdout).text(), new Response(grep.stderr).text()])
    // 1: nothing was found
    if ((await grep.exited) > 1) throw new Error(`grep: ${err.slice(0, 300)}`)
    return new Set(out.split('\n').filter(Boolean))
  } finally {
    if (file !== null) closeSync(file)
    rmSync(list, { force: true })
  }
}

/** Each place in which something stands that must not, in words that hold no secret. */
export async function standsWhereItMustNot(installation: Installation, heard: readonly string[], { secrets, words }: Nowhere): Promise<string[]> {
  const nameOf = new Map([...secrets].flatMap(([name, secret]) => formsOf(secret).map((form) => [form, name] as const)))
  const forms = [...nameOf.keys()]
  const { folder } = installation
  const found: string[] = []
  const say = (place: string, seen: ReadonlySet<string>): void => {
    for (const what of new Set([...seen].map((one) => nameOf.get(one) ?? `"${one}"`))) found.push(`${what} stands in ${place}`)
  }
  for (const log of readdirSync(folder).filter((name) => name.endsWith('.log')).sort()) say(`the log ${log}`, await foundIn(join(folder, log), [...forms, ...words], folder))
  const dump = installation.textOfDatabase()
  say('the database', await foundIn(dump.text, forms, folder))
  await dump.ended
  say('what Studio heard', new Set(forms.filter((form) => heard.some((one) => one.includes(form)))))
  return found
}
