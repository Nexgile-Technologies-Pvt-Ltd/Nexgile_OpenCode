/** `studio pair`, `studio status` and `studio leave`: the connection with Nexgile Studio, for whoever may use the server. The Runtime may run meanwhile, and it sees the change within seconds. */
import { parseArgs } from 'node:util'
import { pairingCodeIn, STUDIO_LINK_LIMITS } from '@nexgile/agent-spec/studio-link'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { useKeyOfPrograms } from '@nexgile/agent-runtime/keys'
import { getStudioLink, listUntoldDays, openStore, type Store, type StudioLinkRow } from '@nexgile/agent-runtime/store'
import type { StudioTrust } from '@nexgile/agent-runtime/studio-trust'
import { clockWords, leaveStudio, pairRuntime, StudioAway, StudioRefused } from '@nexgile/agent-runtime/studio-link'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import { type Environment, openOutside } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import { SettingsError, type Settings } from './settings.ts'
import { createStudioTrust } from './studio-trust-part.ts'
import { VERSION } from './version.ts'

export const STUDIO_USAGE = `Usage: studio pair --code <code>    connects this Runtime with the organisation in Studio that made the code
       studio status                says whether it is connected, and when Studio answered last
       studio leave                 forgets the connection. Take the key back in Studio too
Each takes --settings <file>. pair and leave take --by <your name>; without it, the login on this machine is noted.`

const text = { type: 'string' } as const
const OPTIONS = { pair: { settings: text, by: text, code: text }, status: { settings: text }, leave: { settings: text, by: text } } as const

export type StudioCommand = { settings?: string } & ({ what: 'pair'; code: string; by: string } | { what: 'status' } | { what: 'leave'; by: string })

/** Null: this is no such command. */
export function readStudioCommand(args: string[]): StudioCommand | null {
  const [what, ...rest] = args
  if (what === undefined || !Object.hasOwn(OPTIONS, what)) return null
  let values: Record<string, string | undefined>
  try {
    values = parseArgs({ args: rest, options: OPTIONS[what as keyof typeof OPTIONS], allowPositionals: false }).values as typeof values
  } catch {
    return null
  }
  if (Object.values(values).includes('')) return null
  const { settings, code, by = loginName() } = values
  const common = settings === undefined ? {} : { settings }
  if (what === 'status') return { what, ...common }
  if (what === 'leave') return { what, by, ...common }
  return code === undefined ? null : { what: 'pair', code, by, ...common }
}

const AWAY: Record<string, string> = {
  certificate: 'its certificate is not trusted here. When the company looks into HTTPS, name its authority in "network.certificates"',
  proxy: 'the proxy did not let the request through: see "network.proxy" and "network.proxyLogin"',
  host_refused: 'its host is not in "network.only", the list of the hosts that this Runtime may call',
  connection: 'no connection came to be. Look at the address, at the firewall and at "network.proxy"',
  timeout: 'nothing came back in time',
  not_studio: 'something answered that is not Studio, such as a page of a proxy',
}

/** Studio never saw the request, or did not look at the code: then the code was not used up. After every other code it can have been. */
const NOT_USED = /^(?:certificate|handshake|proxy|host_refused|http_3\d\d|http_429)$/
/** Whether the code can be used again after Studio did not answer. */
export const codeStays = ({ code }: Pick<StudioAway, 'code'>): boolean => NOT_USED.test(code)
const LOST = 'Try the same code again. If Studio does not take it then, the first request arrived and only its answer was lost: make a new code in Studio, and remove the Runtime there from which nothing was ever heard.'

/** The Runtime asks at least every half minute. After so long without an answer Studio says "not heard from" too. */
const SILENT_MS = 5 * 60_000

/** Runs the command; the answer is the exit code. 1: it was refused, or Studio cannot be reached. */
export async function studioCommand(command: StudioCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const store = await openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, env)).values, connections: Math.min(settings.database.connections, 2) })
  try {
    switch (command.what) {
      case 'pair':
        return await pair(command, settings, store, output, env)
      case 'status':
        return await status(settings, store, output)
      case 'leave': {
        await useKeyOfPrograms(store, settings.encryptionKeys)
        const trust = await trustOf(settings, store)
        const link = await leaveStudio(store, (tx, left) => trust.noteIn(tx, 'left', left, { kind: 'server', name: command.by }))
        if (!link) {
          output.err('This Runtime is not connected with Studio.')
          return 1
        }
        output.out(`This Runtime left ${placeOf(link)}. Its key is deleted here. Take it back in Studio too, on the page of the Runtimes: a copy of this database would still have it.`)
        return 0
      }
    }
  } finally {
    await store.close()
  }
}

/** Whether this Runtime is connected stands in the record of every area. The programs that run write it there, or the next one that starts. */
const trustOf = async (settings: Settings, store: Store): Promise<StudioTrust> => (await createStudioTrust({ settings, store, clock: systemClock, log: { info: () => {}, warn: () => {} } })).studioTrust

const placeOf = ({ name, organization }: Pick<StudioLinkRow, 'name' | 'organization'>): string => `${JSON.stringify(name)} of ${JSON.stringify(organization)}`

async function pair({ code: written, by }: Extract<StudioCommand, { what: 'pair' }>, settings: Settings, store: Store, output: Output, env: Environment): Promise<number> {
  if (!settings.studio) throw new SettingsError([{ field: 'studio.address', message: 'is missing: write the address of Studio, such as https://studio.example.com' }])
  const code = pairingCodeIn(written)
  if (code === null) {
    output.err('This is no code of Studio. It looks like ABCD-EFGH-JKMN-PQRS.')
    return 1
  }
  const { address } = settings.studio
  try {
    const { fetch } = await openOutside(settings, env)
    await useKeyOfPrograms(store, settings.encryptionKeys)
    const trust = await trustOf(settings, store)
    const result = await pairRuntime({ store, clock: systemClock, keys: settings.encryptionKeys, fetch, address }, { code, version: VERSION, by, also: (tx, link) => trust.noteIn(tx, 'connected', link, { kind: 'server', name: by }) })
    if (result.kind === 'there_is_one') {
      output.err(`This Runtime is connected already: it is ${placeOf(result.link)}. A Runtime belongs to one organisation. To connect it with another one, first: studio leave`)
      return 1
    }
    output.out(`Connected: this Runtime is ${JSON.stringify(result.link.name)} of ${JSON.stringify(result.link.organization)} now. Is that not your organisation? Then: studio leave`)
    output.out('A Runtime that runs begins to speak with Studio in the next seconds.')
    return 0
  } catch (err) {
    if (err instanceof StudioRefused && err.code === 'code_invalid') output.err(`Studio does not take this code. It is wrong, was used, or is older than ${STUDIO_LINK_LIMITS.codeMinutes} minutes. Make a new one in Studio.`)
    else if (err instanceof StudioRefused && err.code === 'studio_off') output.err('Studio is turned off there at the moment. The code can be used later, while it is fresh.')
    else if (err instanceof StudioRefused) output.err(`Studio refused it (${err.code}). Is this version of the Runtime too old for it?`)
    else if (err instanceof StudioAway) output.err(`Studio cannot be reached at ${address} (${err.saidCode})${AWAY[err.code] ? `: ${AWAY[err.code]}` : ''}. ${codeStays(err) ? 'The code can be used again.' : LOST}`)
    else throw err
    return 1
  }
}

const REFUSED: Record<string, string> = {
  runtime_unknown: 'Studio does not know this Runtime any more: its key was taken back, or it was removed. Make a new code in Studio, then: studio pair --code <code>',
  signature_invalid: 'Studio has another key for this Runtime: another program was paired in its place. Make a new code in Studio, then: studio pair --code <code>',
  studio_off: 'Studio is turned off for this organisation at the moment. The Runtime asks again every five minutes.',
}

/** 0: Studio hears this Runtime. 1: it does not, or nobody can say since when. */
async function status(settings: Settings, store: Store, output: Output): Promise<number> {
  const [link, waiting] = await store.asAdministrator(async (tx) => [await getStudioLink(tx), (await listUntoldDays(tx, 1000)).length] as const, 'studio.status')
  // The time of the database, which the Runtimes go by
  const now = await store.time()
  if (!link) {
    output.out(settings.studio ? `Not connected. Make a code in Studio at ${settings.studio.address}, then: studio pair --code <code>` : 'Not connected, and the settings name no Studio ("studio.address").')
    return 1
  }
  output.out(`This Runtime is ${placeOf(link)}. Connected on ${link.pairedAt.toISOString()} by ${link.pairedBy}.`)
  output.out(settings.studio ? `It speaks with ${settings.studio.address}, which may order: ${settings.studio.orders.join(', ') || 'nothing'}.` : 'The settings name no Studio ("studio.address"), so it speaks with none.')
  output.out(link.heardAt ? `Studio answered last on ${link.heardAt.toISOString()}.` : 'Studio has not answered a signed request yet. Does the Runtime run?')
  if (waiting > 0) output.out(`Not told yet: ${waiting === 1000 ? '1,000 or more lines' : waiting === 1 ? '1 line' : `${waiting} lines`} of daily numbers.`)
  if (link.clockBehindMs !== 0) output.out(`${clockWords(link.clockBehindMs)} Put it right.`)
  if (link.refused) {
    output.err(`Agents work on, but ${REFUSED[link.refused] ?? `Studio refuses this Runtime (${link.refused}).`}`)
    return 1
  }
  // A time that is still to come was written before somebody put the clock right
  if (settings.studio && link.heardAt && Math.abs(now.getTime() - link.heardAt.getTime()) < SILENT_MS) return 0
  if (link.heardAt) output.err('Studio does not hear this Runtime at the moment. Does the Runtime run? When it does, its log says why ("studio_away").')
  return 1
}
