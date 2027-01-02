/** The connector for a server that takes and gives files over SFTP (FIL-5, #2026). It lists, fetches and puts files, and nothing else: no command runs there. */
import type { JsonObject, ToolCall, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { OldSecret } from '../../secrets/index.ts'
import { checkWay, cleaned, readable } from '../access.ts'
import { Deadline } from '../deadline.ts'
import type { MayCall } from '../../http/index.ts'
import { CallFailure, notNamed, outcomeOf, SIGN_IN_NEEDED } from '../failure.ts'
import { fileCallsOf } from '../file-places/index.ts'
import { Gate } from '../http/gate.ts'
import { problemIn } from '../settings.ts'
import { ifUsable, WhichFirst } from '../which-first.ts'
import { type OnServer, RemoteFiles } from './files.ts'
import { Session, signInOf } from './session.ts'
import { type SftpSettings, SftpSettingsSchema } from './settings.ts'
import { testSftp } from './test.ts'
import { SECOND_LOOK_MS } from './whole.ts'

export interface SftpConnection {
  settings: JsonObject
  /** The password, the private key, or JSON with the key and its password. */
  secret: string | null
  /** The one before, which an administrator lets go on for a while. */
  old?: OldSecret | null
}

export interface SftpConnectorOptions {
  /** The settings and the secret of a connection of an area, or null when there is none. It is asked at each call. */
  connectionOf(areaId: string, connection: string): Promise<SftpConnection | null>
  now?: () => Date
  /** `OpenNetwork.mayCall` of the program. Without it, every server is called. */
  mayCall?: MayCall
  /** The time between two looks at a file that was changed a moment ago. */
  secondLookMs?: number
}

const DEFAULT_AT_ONCE = 4
/** The first try and two more, while nothing has left. */
const TRIES = 3
const WAIT_MS = 150

/** One call that has its connection. */
interface Open extends OnServer {
  session: Session
}

export function createSftpConnector(options: SftpConnectorOptions): ToolConnector & Required<Pick<ToolConnector, 'test'>> {
  const { now = () => new Date(), secondLookMs = SECOND_LOOK_MS } = options
  const gates = new Map<string, Gate>()
  const first = new WhichFirst(now)

  async function run(way: 'read' | 'write', call: ToolCall, work: (open: Open) => Promise<ToolOutcome>, outer?: AbortSignal): Promise<ToolOutcome> {
    const deadline = new Deadline(call.timeoutMs, outer, call.heldMs)
    const { signal } = deadline
    const system = `the system "${call.connection}"`
    const secrets: string[] = []
    let hasLeft = false
    const outcome = async (): Promise<ToolOutcome> => {
      let session: Session | null = null
      let leave = () => {}
      try {
        checkWay(false, call.forPerson, system)
        const { settings, secret, old } = await deadline.within(connectionIn(options, call.areaId, call.connection))
        for (const one of [secret, old?.value]) if (one != null) secrets.push(one)
        const key = JSON.stringify([call.areaId, call.connection])
        let gate = gates.get(key)
        if (!gate) gates.set(key, (gate = new Gate(system)))
        leave = await gate.enter({ atOnce: settings.at_once ?? DEFAULT_AT_ONCE, perSecond: null }, signal, deadline.mayWaitMs)
        for (let attempt = 1; ; attempt++) {
          try {
            session = await openedWith(settings, secret, old ?? null, key, { system, signal })
            return await work({ settings, system, signal, session, now, betweenLooks: () => deadline.pause(Math.min(secondLookMs, call.timeoutMs / 4)), leaves: () => { hasLeft = way === 'write' } })
          } catch (error) {
            if (!(error instanceof CallFailure) || !error.mayPass || hasLeft || attempt === TRIES) throw error
            session?.destroy()
            session = null
            await deadline.pause(WAIT_MS * attempt ** 2)
          }
        }
      } catch (error) {
        if (error instanceof CallFailure) return outcomeOf(error, way)
        const over = deadline.outcomeOf(error, `The system "${call.connection}"`, { hasLeft: hasLeft || (way === 'read' && session !== null), wasAsked: session !== null, call: way })
        if (over) return over
        throw error
      } finally {
        if (signal.aborted) session?.destroy()
        else session?.close()
        leave()
        deadline.done()
      }
    }
    return cleaned(await outcome(), secrets)
  }

  /** With the new secret, and with the one before it when the server does not take the new one yet. */
  async function openedWith(settings: SftpSettings, secret: string | null, old: OldSecret | null, connection: string, at: { system: string; signal: AbortSignal }): Promise<Session> {
    if (secret === null) throw new CallFailure('not_sent', 'no_secret', `The connection to ${at.system} needs a secret, and none is stored.`)
    const newOne = signInOf(settings, secret, at.system)
    const oldOne = old && ifUsable(() => signInOf(settings, old.value, at.system))
    if (!old || !oldOne) return Session.open(settings, newOne, at)
    const key = WhichFirst.keyOf(connection, secret, old)
    const order = first.isOld(key) ? (['old', 'new'] as const) : (['new', 'old'] as const)
    try {
      return await Session.open(settings, order[0] === 'old' ? oldOne : newOne, at)
    } catch (error) {
      if (!(error instanceof CallFailure) || error.code !== SIGN_IN_NEEDED) throw error
      const session = await Session.open(settings, order[1] === 'old' ? oldOne : newOne, at)
      first.refused(key, order[0], old)
      return session
    }
  }

  const files = fileCallsOf<Open>({
    run,
    async keeperOf(_, open, { changes }) {
      if (changes && open.settings.may_write !== true) throw new CallFailure('refused', 'read_only', 'The settings of the connection only let files be read. Write "may_write: true" beside the folder.')
      return RemoteFiles.open(open, open.session)
    },
    now,
  })
  const none = (): never => {
    throw new TypeError('A server for files takes only calls about files: files_in, fetch, put, make_folder and remove_file.')
  }
  return {
    kind: 'sftp',
    test: (asked) => testSftp(options, asked),
    opens: files.opens,
    read: async (call, signal) => files.read(call, signal) ?? none(),
    write: async (call, signal) => files.write(call, signal) ?? none(),
    findWrite: async (call, signal) => files.findWrite(call, signal) ?? none(),
  }
}

export async function connectionIn({ connectionOf, mayCall }: Pick<SftpConnectorOptions, 'connectionOf' | 'mayCall'>, areaId: string, name: string): Promise<Omit<SftpConnection, 'settings'> & { settings: SftpSettings }> {
  const connection = await readable(name, connectionOf(areaId, name))
  if (!connection) throw new CallFailure('not_sent', 'no_connection', `The area has no connection "${name}".`)
  const problem = problemIn(SftpSettingsSchema, connection.settings)
  if (problem !== null) throw new CallFailure('not_sent', 'bad_connection', `The settings of the connection "${name}" are not right. ${problem}`)
  const settings = SftpSettingsSchema.parse(connection.settings)
  if (mayCall?.(settings.host, settings.port ?? 22) === false) throw notNamed(settings.host, `the system "${name}"`)
  return { ...connection, settings }
}
