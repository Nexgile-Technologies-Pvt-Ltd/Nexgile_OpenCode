/**
 * A made-up Neo4j on the line of the database itself: https://neo4j.com/docs/bolt/current/bolt/message/. It speaks Bolt 5.4 with a sign-in by a name and
 * a password, and says of itself that it is a cluster of one machine when it is asked for one. Its language: `cypher.ts`.
 */
import { type AddressInfo, createServer, type Socket } from 'node:net'
import { type Answer, Question } from './cypher.ts'
import { Graph, Refused, type Value } from './cypher-values.ts'
import { framed, messagesIn, packed, Structure, unpacked } from './neo4j-wire.ts'

type Fault = 'cut' | 'silent' | `Neo.${string}`
export interface Neo4jFake {
  /** With the account in it. */
  url: string
  port: number
  /** Every text that it was asked. */
  questions: string[]
  /** For the next questions: they are refused with this code, the line breaks, or no answer comes. */
  fail(how: Fault, times?: number): void
  /** Every connection ends, and the next ones are refused, until it is `true` again. */
  answers(does: boolean): void
  /** The index is there, and cannot be asked yet. */
  building(index: string, is: boolean): void
  close(): Promise<void>
}

const [HELLO, GOODBYE, RESET, RUN, BEGIN, COMMIT, ROLLBACK, DISCARD, PULL, ROUTE, LOGON, LOGOFF, TELEMETRY] = [0x01, 0x02, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x2f, 0x3f, 0x66, 0x6a, 0x6b, 0x54] as const
const [SUCCESS, RECORD, IGNORED, FAILURE] = [0x70, 0x71, 0x7e, 0x7f] as const
const [HANDSHAKE, VERSION] = [Buffer.from([0x60, 0x60, 0xb0, 0x17]), Buffer.from([0, 0, 4, 5])]
const NO_DATABASE = 'Neo.ClientError.Database.DatabaseNotFound'

/** `user` and `password`: the one account that it knows. `host`: at which address of this machine it listens. */
export async function startNeo4j({ port = 0, host = '127.0.0.1', user = 'reader', password = 'made-up-word', version = '2026.11.0' }: { port?: number; host?: string; user?: string; password?: string; version?: string } = {}): Promise<Neo4jFake> {
  const graphs = new Map([['neo4j', new Graph()], ['handbooks', new Graph()]])
  const questions: string[] = []
  const faults: Fault[] = []
  const sockets = new Set<Socket>()
  let isThere = true

  const server = createServer((socket) => {
    if (!isThere) return void socket.destroy()
    sockets.add(socket)
    let [waiting, isAgreed, isIn, hasFailed]: [Buffer, boolean, boolean, boolean] = [Buffer.alloc(0), false, false, false]
    /** The rows that nobody has fetched yet. */
    let left: Value[][] = []
    /** Several questions that are done together, or not at all. */
    let together: { graph: Graph; mayWrite: boolean } | null = null
    const send = (sign: number, ...fields: unknown[]): void => void socket.write(framed(packed(new Structure(sign, fields))))
    const graphOf = (about: Record<string, unknown>): Graph => {
      const graph = graphs.get(String(about.db ?? 'neo4j'))
      if (!graph) throw new Refused(NO_DATABASE, 'Unable to get a routing table for the database, because it does not exist')
      return graph
    }
    const asked = (text: string, given: Record<string, Value>, about: Record<string, unknown>): Answer => {
      questions.push(text)
      const fault = faults[0]
      if (fault?.startsWith('Neo.')) throw new Refused(faults.shift()!, 'ordered')
      const { graph, mayWrite } = together ?? { graph: graphOf(about), mayWrite: about.mode !== 'r' }
      let isGood = false
      try {
        const answer = new Question(text, given, graph, version).run(mayWrite)
        isGood = true
        return answer
      } finally {
        if (!together || !isGood) graph.settle(isGood)
      }
    }

    function take({ sign, fields: [first, second, third] }: Structure): void {
      if (sign === GOODBYE) return void socket.end()
      if (sign === RESET) {
        together?.graph.settle(false)
        ;[left, together, hasFailed] = [[], null, false]
        return send(SUCCESS, {})
      }
      if (hasFailed) return send(IGNORED)
      if (sign === HELLO) return send(SUCCESS, { server: `Neo4j/${version}`, connection_id: 'bolt-1', hints: {} })
      if (sign === LOGON) {
        const { principal, credentials } = first as Record<string, unknown>
        if (principal !== user || credentials !== password) throw new Refused('Neo.ClientError.Security.Unauthorized', 'The client is unauthorized due to authentication failure.')
        isIn = true
        return send(SUCCESS, {})
      }
      if (!isIn) throw new Refused('Neo.ClientError.Security.Unauthorized', 'Nobody has signed in')
      if (sign === RUN) {
        const { names, rows } = asked(String(first), second as Record<string, Value>, third as Record<string, unknown>)
        left = rows
        return send(SUCCESS, { fields: names, t_first: 0n })
      }
      if (sign === PULL || sign === DISCARD) {
        const most = Number((first as Record<string, bigint>).n)
        const some = left.splice(0, most < 0 ? left.length : most)
        if (sign === PULL) for (const row of some) send(RECORD, row)
        return send(SUCCESS, left.length > 0 ? { has_more: true } : { type: 'rw', t_last: 0n, db: 'neo4j', bookmark: `made-up:${questions.length}` })
      }
      if (sign === BEGIN) together = { graph: graphOf(first as Record<string, unknown>), mayWrite: (first as Record<string, unknown>).mode !== 'r' }
      if (sign === COMMIT || sign === ROLLBACK) {
        together?.graph.settle(sign === COMMIT)
        together = null
      }
      if (sign === ROUTE) {
        graphOf(third as Record<string, unknown>)
        const here = [`${host}:${(server.address() as AddressInfo).port}`]
        return send(SUCCESS, { rt: { ttl: 300n, db: 'neo4j', servers: ['WRITE', 'READ', 'ROUTE'].map((role) => ({ role, addresses: here })) } })
      }
      if (![BEGIN, COMMIT, ROLLBACK, LOGOFF, TELEMETRY].includes(sign as never)) throw new Refused('Neo.ClientError.Request.Invalid', 'The message is not known')
      send(SUCCESS, {})
    }
    function heard(message: Buffer): void {
      const one = unpacked(message) as Structure
      if (one.sign === RUN && (faults[0] === 'cut' || faults[0] === 'silent')) return void (faults.shift() === 'cut' && socket.destroy())
      try {
        take(one)
      } catch (error) {
        if (!(error instanceof Refused)) console.error('made-up Neo4j:', error)
        hasFailed = true
        send(FAILURE, { code: error instanceof Refused ? error.code : 'Neo.DatabaseError.General.UnknownError', message: error instanceof Refused ? error.message : 'unknown' })
      }
    }

    socket.on('close', () => { sockets.delete(socket); together?.graph.settle(false) }).on('error', () => socket.destroy())
    socket.on('data', (piece: Buffer) => {
      waiting = Buffer.concat([waiting, piece])
      if (!isAgreed) {
        // four versions that the other side speaks stand behind the first four bytes
        if (waiting.length < 20) return
        if (!waiting.subarray(0, 4).equals(HANDSHAKE)) return void socket.destroy()
        isAgreed = true
        waiting = waiting.subarray(20)
        socket.write(VERSION)
      }
      const { messages, rest } = messagesIn(waiting)
      waiting = rest
      for (const message of messages) heard(message)
    })
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(port, host, resolve))
  const at = (server.address() as AddressInfo).port
  const cut = (): void => { for (const socket of sockets) socket.destroy() }
  return {
    url: `bolt://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${at}/`, port: at, questions,
    fail: (how, times = 1) => void faults.push(...new Array<Fault>(times).fill(how)),
    answers(does) {
      isThere = does
      if (!does) cut()
    },
    building(index, is) {
      for (const { indexes } of graphs.values()) if (indexes.has(index)) indexes.get(index)!.isReady = !is
    },
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      cut()
      await closed
    },
  }
}
