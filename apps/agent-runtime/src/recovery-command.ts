/**
 * `recovery check`, `recovery since`, `recovery status`, `recovery restored` and `recovery open`: after the database came back from a backup, for whoever may use
 * the server. They need the settings, the database and the object store and nothing else. docs/agents/restore.md is the guide.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { createRecordVerifier, signersOf } from '@nexgile/agent-runtime/record'
import { type AreaRecovery, askDatabaseBefore, type AskedBefore, checkRestored, Installation, isWhole, openArea, recoveryOf, type RestoredArea } from '@nexgile/agent-runtime/recovery'
import { listAreas, openStore, type RecoveryReason, type Store } from '@nexgile/agent-runtime/store'
import { csvRow } from '@nexgile/agent-runtime/usage'
import { reason as reasonField } from './http/fields.ts'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import type { Settings } from './settings.ts'

export const RECOVERY_USAGE = `Usage: recovery check [--area <area>]      is everything there? Ask it before you start the Runtime on a restored database
       recovery since --before <VARIABLE> [--list]   what was done outside after the backup. The database of before is still there, and this variable of the environment holds its address
       recovery status [--area <area>]
       recovery restored --back-to <time>   the database came back from a backup, and the object store too: no action leaves until each area is opened
       recovery open --area <area> --reason <what you compared> [--by <your name>]
Each takes --settings <file> too. A time looks like 2027-01-31T08:00:00Z.`

const text = { type: 'string' } as const
const OPTIONS = {
  check: { settings: text, area: text },
  since: { settings: text, before: text, list: { type: 'boolean' } },
  status: { settings: text, area: text },
  restored: { settings: text, 'back-to': text },
  open: { settings: text, area: text, reason: text, by: text },
} as const

export type RecoveryCommand = { settings?: string } & ({ what: 'check' | 'status'; area?: string } | { what: 'since'; before: string; list: boolean } | { what: 'restored'; backTo: Date } | { what: 'open'; area: string; reason: string; by: string })

/** Null: this is no such command, or it does not say clearly what it wants. */
export function readRecoveryCommand(args: string[]): RecoveryCommand | null {
  const [what, ...rest] = args
  if (what === undefined || !Object.hasOwn(OPTIONS, what)) return null
  let values: { settings?: string; area?: string; reason?: string; by?: string; before?: string; list?: boolean; 'back-to'?: string }
  try {
    values = parseArgs({ args: rest, options: OPTIONS[what as keyof typeof OPTIONS], allowPositionals: false }).values as typeof values
  } catch {
    return null
  }
  if (Object.values(values).includes('')) return null
  const { settings, area, by = loginName() } = values
  const common = settings === undefined ? {} : { settings }
  if (what === 'check' || what === 'status') return { what, ...common, ...(area === undefined ? {} : { area }) }
  // the name of the variable, as for every other address with a password: what stands in a command stays in lists
  if (what === 'since') return /^[A-Za-z_][A-Za-z0-9_]*$/.test(values.before ?? '') ? { what, before: values.before!, list: values.list === true, ...common } : null
  if (what === 'restored') {
    const backTo = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(values['back-to'] ?? '') ? new Date(values['back-to']!) : null
    return backTo === null || Number.isNaN(backTo.getTime()) || backTo.getTime() > Date.now() ? null : { what, backTo, ...common }
  }
  const { success, data: reason } = reasonField('is missing').safeParse(values.reason)
  return !success || area === undefined ? null : { what: 'open', area, reason, by, ...common }
}

/** Runs the command; the answer is the exit code. 1: it was refused, or there is nothing of that name. */
export async function recoveryCommand(command: RecoveryCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const { values: objects, copies } = await objectsForCommand(settings, env)
  const store = await openStore({ url: settings.database.url, objects, connections: Math.min(settings.database.connections, 6) })
  try {
    const installation = new Installation({ store, clock: systemClock })
    const areas = (await store.asAdministrator((tx) => listAreas(tx), 'recovery.areas')).map(({ id }) => id)
    const named = 'area' in command ? command.area : undefined
    if (named !== undefined && !areas.includes(named)) {
      output.err(`There is no area ${JSON.stringify(named)}. There are: ${areas.join(', ')}`)
      return 1
    }
    switch (command.what) {
      case 'check': {
        const verifier = createRecordVerifier(signersOf(settings.encryptionKeys).map(({ publicKey }) => publicKey))
        const options = { store, verifier, ...(copies ? { copies } : {}), databaseUrl: settings.database.url, keyIds: [...settings.encryptionKeys.keys.keys()] }
        let code = 0
        for (const area of named === undefined ? areas : [named]) if (!sayRestored(area, await checkRestored(options, area), output)) code = 1
        return code
      }
      case 'since':
        return await since(store, settings, command, output, env)
      case 'status':
        for (const area of named === undefined ? areas : [named]) output.out(`${area}: ${describe(await recoveryOf({ store, installation }, area))}`)
        return 0
      case 'restored': {
        const { areas: waiting } = await installation.restoredByHand(command.backTo)
        output.out(waiting.length === 0 ? 'The actions of every area waited already.' : `From now on no action leaves these areas: ${waiting.join(', ')}. Everybody has to sign in again.`)
        output.out('Compare the business systems with what waits, and then open each area: recovery open --area <area> --reason <what you compared>')
        return 0
      }
      case 'open':
        return await open(store, installation, command, output)
    }
  } finally {
    await store.close()
  }
}

const NOT_ASKED = {
  no_runtime: 'There is no Runtime in that database.',
  another: 'That database belongs to another Runtime.',
  not_later: 'That database knows nothing that this one does not know: it is the same one, or an older copy. Name the one that worked before the restore.',
  still_runs: 'The Runtime of that database still works, or worked half a minute ago. Stop it first: what it does from now on would be missing.',
} as const

const LIST = ['area', 'at', 'action', 'about', 'key', 'run', 'sure']

/** Asks the database of before, so that the operators find the list in the Console. With `list`, all of it goes to the output as CSV, and the words to the one for errors. */
async function since(store: Store, { encryptionKeys: keys }: Settings, { before: variable, list }: Extract<RecoveryCommand, { what: 'since' }>, { out, err }: Output, env: Environment): Promise<number> {
  const say = list ? err : out
  const url = env[variable]
  if (!url) {
    err(`The environment has no ${variable}. Put the address of the database of before there, with a login that may read all of it.`)
    return 1
  }
  const lines = [LIST]
  let asked: AskedBefore
  try {
    asked = await askDatabaseBefore({ store, keys, now: systemClock.now(), url, ...(list && { tell: (area, { at, action, about, key, runId, isSure }) => void lines.push([area, at, action, about.join(', '), key ?? '', runId, isSure ? 'yes' : 'no']) }) })
  } catch (error) {
    // never its words: they may name the address with its password
    err(`The database at ${variable} does not answer as one of the Runtime: ${(error as { code?: string }).code ?? 'no answer'}.`)
    return 1
  }
  if (asked.kind !== 'kept') {
    err(NOT_ASKED[asked.kind])
    return 1
  }
  if (list) for (const line of lines) out(csvRow(line, 'comma').trimEnd())
  const { after, areas } = asked.done
  const found = Object.entries(areas)
  if (found.length === 0) say(`Nothing was done outside after ${after}.`)
  for (const [area, { count, actions }] of found) {
    const unsure = actions.filter(({ isSure }) => !isSure).length
    say(`${area}: ${plural(count, 'action')} after ${after}.${count > actions.length ? ` The list in the Console has the first ${actions.length.toLocaleString('en')}.` : ''}${unsure === 0 ? '' : ` Of ${unsure} of ${count > actions.length ? 'these' : 'them'} nobody knows whether it happened.`}`)
  }
  say('The operators of each area find the list in the Console, above its pages, until a week after the last area was opened.')
  return 0
}

const plural = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : more}`

/** False: something is missing. What it is goes to the output for errors. */
function sayRestored(area: string, found: RestoredArea, { out, err }: Output): boolean {
  const { record, work, notInEngine, objects, missingKeys } = found
  out(`${area}: ${plural(record.runs, 'run')} with ${plural(record.events, 'event')}, and ${plural(record.lists, 'signed list')}.`)
  for (const { from, to } of record.lostLists) out(`${area}: the signed lists ${from} to ${to} are only in the other place. They are from the time after the backup.`)
  out(`${area}: ${plural(work.runs, 'open run')}, of which ${work.waiting} ${work.waiting === 1 ? 'waits' : 'wait'}. ${plural(work.onTheirWay, 'action was', 'actions were')} on the way, and of ${work.unknown} nobody could tell whether it happened.`)
  out(`${area}: ${plural(objects.named, 'object')} named in the database.`)
  for (const { message } of record.problems) err(`${area}: ${message}`)
  if (notInEngine.length > 0) err(`${area}: the engine does not know ${plural(notInEngine.length, 'open run')}, such as ${notInEngine.slice(0, 3).join(', ')}. Was the copy made without the schemas "agent_engine" and "agent_engine_dbos"?`)
  for (const object of objects.lost) err(`${area}: the object store has no bytes, or other ones, for ${object}`)
  for (const { name, caseKey } of objects.files) err(`${area}: the file ${JSON.stringify(name)}${caseKey === null ? '' : ` of the case ${JSON.stringify(caseKey)}`} is one of them. When somebody has deleted it since the backup, this is no fault: delete it once more on the page Files`)
  if (objects.lostCount > objects.lost.length) err(`${area}: and for ${plural(objects.lostCount - objects.lost.length, 'more object')}`)
  for (const { keyId, count } of missingKeys) err(`${area}: ${plural(count, 'value is', 'values are')} encrypted with the key ${JSON.stringify(keyId)}, which is not in "encryptionKeys" of the settings`)
  if (isWhole(found)) out(`${area}: everything is there.`)
  return isWhole(found)
}

const WHY: Record<RecoveryReason, string> = { older: 'the database came back from a backup', other: 'the object store is of another database', missing: 'the object store was emptied', by_hand: 'somebody said that the database came back from a backup' }

function describe({ last, waiting, otherRuns }: AreaRecovery): string {
  if (last === null) return 'nothing was restored.'
  const since = `${WHY[last.why]}, on ${last.beganAt.toISOString()}${last.backTo === null ? '' : `, as it was on ${last.backTo.toISOString()}`}`
  const waits = `${waiting.not_there} ${waiting.not_there === 1 ? 'action waits' : 'actions wait'} that the business system does not show, and ${waiting.unclear} of which nobody can tell.`
  if (last.openedAt !== null) return `open again since ${last.openedAt.toISOString()}, by ${last.openedBy}: ${JSON.stringify(last.reason)}. Before that, ${since}. ${waits}`
  const other = { yes: ' The Runtime from which the database was copied still works.', no: '', unknown: ' It is not known now whether the Runtime from which the database was copied still works.' }[otherRuns]
  return `no action leaves: ${since}. ${waits}${other}`
}

async function open(store: Store, installation: Installation, { area, reason, by }: Extract<RecoveryCommand, { what: 'open' }>, output: Output): Promise<number> {
  const { kind } = await openArea({ store, installation, clock: systemClock }, area, { by: { kind: 'server', name: by }, reason })
  switch (kind) {
    case 'opened':
      output.out('The area is open. What its business systems do not show is done now, or when the Runtime starts.')
      return 0
    case 'not_waiting':
      output.err('This area does not wait.')
      return 1
    case 'other_runs':
      output.err('The Runtime from which this database was copied still works. Stop it first: two of them would do the same actions.')
      return 1
    case 'not_known_yet':
      output.err('It is not known yet whether the Runtime from which this database was copied still works. Start this Runtime, and try again after half a minute.')
      return 1
  }
}
