/**
 * A YugabyteDB, made of a PostgreSQL with pgvector (KBS-7, docs/agents/company-index.md): it stands before it, and turns the words that only YugabyteDB has into those that PostgreSQL
 * knows. What YugabyteDB does not have is not there either. Read on 30 December 2026 and compared with the programs 2024.2, 2025.1, 2025.2 and 2026.1:
 * - a row has its place in `ybctid`, and there is no `ctid`: https://docs.yugabyte.com/stable/additional-features/pg-extensions/extension-pgvector/
 * - `create index nonconcurrently … using ybhnsw`, only over vectors with 32 bits for each number
 * Development and tests only: it listens on 127.0.0.1 and asks the database that it is given.
 */
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'

const [QUERY, PARSE] = [...'QP'].map((letter) => letter.charCodeAt(0))

/** What the PostgreSQL is asked in place of a question. */
export function inPostgres(text: string, version: string): string {
  // pgvector has no index over more than 2,000 numbers. Without one it compares each part, and finds the same
  if (/\busing ybhnsw\b/.test(text)) return `do $made$ begin ${inWords(text, version)}; exception when program_limit_exceeded then null; end $made$`
  return inWords(text, version)
}
const inWords = (text: string, version: string): string =>
  text
    .replaceAll(/\bctid\b/g, 'ctid_is_not_supported_yet')
    .replaceAll(/\bybctid, (?=tableoid|\*)/g, 'ctid, ')
    .replaceAll(/\bybctid\b/g, '(ctid::text::bytea)')
    .replaceAll(/\bnonconcurrently\b/g, '')
    .replaceAll(/\busing hnsw\b/g, 'using hnsw_is_not_there')
    .replaceAll(/\busing ybhnsw\b/g, 'using hnsw')
    .replaceAll(/\bhalfvec_(cosine|l2|ip)_ops\b/g, 'halfvec_$1_ops_is_not_there')
    .replaceAll(/\busing ybgin\b/g, 'using gin')
    .replaceAll(/\bversion\(\)/g, `text 'PostgreSQL 15.12-YB-${version}-b0 on x86_64-pc-linux-gnu, 64-bit'`)

export interface YugabyteFake {
  /** The address of the database, by way of this one. */
  url: string
  port: number
  /** What it was asked, in its own words. */
  questions: string[]
  /** Every connection ends, and the next ones are refused, until it is `true` again. */
  answers(does: boolean): void
  close(): Promise<void>
}

export async function startYugabyte({ database, version = '2025.2.9.1' }: { database: string; version?: string }): Promise<YugabyteFake> {
  const url = new URL(database)
  const at = { host: url.hostname, port: Number(url.port || 5432) }
  const sockets = new Set<Socket>()
  const questions: string[] = []
  let isThere = true
  const know = (socket: Socket): Socket => sockets.add(socket) && socket.on('error', () => {}).on('close', () => sockets.delete(socket))
  const server = createServer((client) => {
    know(client)
    if (!isThere) return void client.destroy()
    const inside = know(connect(at))
    inside.pipe(client)
    client.on('close', () => inside.destroy())
    let hasBegun = false
    let rest: Buffer = Buffer.alloc(0)
    client.on('data', (bytes: Buffer) => {
      rest = Buffer.concat([rest, bytes])
      while (rest.length >= 5) {
        // the first message has no letter
        const size = hasBegun ? rest.readInt32BE(1) + 1 : rest.readInt32BE(0)
        if (rest.length < size) return
        const message = rest.subarray(0, size)
        rest = rest.subarray(size)
        inside.write(hasBegun ? inItsWords(message) : message)
        hasBegun = true
      }
    })
  })
  /** The text of a question in a message, with the words of PostgreSQL. All else stays as it is. */
  function inItsWords(message: Buffer): Buffer {
    const letter = message[0]
    if (letter !== QUERY && letter !== PARSE) return message
    // the name of a prepared question stands before its text
    const from = letter === PARSE ? message.indexOf(0, 5) + 1 : 5
    const to = message.indexOf(0, from)
    const asked = message.toString('utf8', from, to)
    if (letter === PARSE || !/^(begin|commit|rollback)/i.test(asked)) questions.push(asked)
    const made = Buffer.concat([message.subarray(0, from), Buffer.from(inPostgres(asked, version)), message.subarray(to)])
    made.writeInt32BE(made.length - 1, 1)
    return made
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  url.hostname = '127.0.0.1'
  url.port = String(port)
  return {
    url: url.href, port, questions,
    answers(does) {
      isThere = does
      if (!does) for (const socket of sockets) socket.destroy()
    },
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      for (const socket of sockets) socket.destroy()
      await closed
    },
  }
}
