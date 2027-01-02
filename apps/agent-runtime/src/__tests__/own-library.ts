/** The program of a customer with our library for TypeScript, as a process of its own. It is so there too, and the library is for browsers as well, of which this program knows nothing. */
import { resolve } from 'node:path'

const LIBRARY = resolve(import.meta.dir, '../../../../sdks/clients/typescript/src/index.ts')
/** Each line asks for one thing, and the answers come as they are ready. */
const PROGRAM = `
import { createInterface } from 'node:readline'
import { Runtime } from ${JSON.stringify(LIBRARY)}
const { AT, KEY, AREA } = process.env
const area = new Runtime({ address: AT, accessKey: KEY }).area(AREA)
for await (const line of createInterface({ input: process.stdin })) {
  const { number, what, given } = JSON.parse(line)
  const done = what === 'start' ? area.start(...given).then(({ id, isNew }) => ({ id, isNew })) : area.run(given[0]).result(given[1])
  void done.then((value) => ({ value }), ({ name, message, state }) => ({ error: { name, message, state } })).then((answer) => console.log(JSON.stringify({ number, ...answer })))
}`

export interface LibraryRun {
  id: string
  isNew: boolean
  result(within: { limitMs: number }): Promise<{ output: unknown }>
}
export interface OwnLibrary {
  start(workflow: string, input: unknown, more?: { key?: string; webhook?: { address: string } }): Promise<LibraryRun>
  /** By the number that the program has. */
  run(id: string): Pick<LibraryRun, 'result'>
  end(): void
}
/** What the library has thrown, with its fields. */
export class LibraryError extends Error {
  constructor(readonly said: { name: string; message: string; state?: string }) {
    super(`${said.name}: ${said.message}`)
  }
}

export function startLibrary({ address, accessKey, area }: { address: string; accessKey: string; area: string }): OwnLibrary {
  const child = Bun.spawn([process.execPath, '-e', PROGRAM], { env: { ...process.env, AT: address, KEY: accessKey, AREA: area }, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const open = new Map<number, { resolve(value: any): void; reject(error: Error): void }>()
  let asked = 0
  void (async () => {
    let rest = ''
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream() as never) as unknown as AsyncIterable<string>) {
      const parts = (rest + chunk).split('\n')
      rest = parts.pop()!
      for (const { number, value, error } of parts.map((line) => JSON.parse(line))) {
        if (error) open.get(number)!.reject(new LibraryError(error))
        else open.get(number)!.resolve(value)
        open.delete(number)
      }
    }
    for (const { reject } of open.values()) reject(new Error('The program with the library has ended.'))
  })()
  const ask = (what: 'start' | 'result', ...given: unknown[]): Promise<any> => {
    const number = ++asked
    return new Promise((resolve, reject) => {
      open.set(number, { resolve, reject })
      child.stdin.write(`${JSON.stringify({ number, what, given })}\n`)
      void child.stdin.flush()
    })
  }
  const result = (id: string) => (within: { limitMs: number }) => ask('result', id, within)
  return {
    start: async (workflow, input, more = {}) => {
      const { id, isNew } = await ask('start', workflow, input, more)
      return { id, isNew, result: result(id) }
    },
    run: (id) => ({ result: result(id) }),
    end: () => child.kill(),
  }
}
