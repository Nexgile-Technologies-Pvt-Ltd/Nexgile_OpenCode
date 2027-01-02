/**
 * `areas`: which areas the database holds, what those still have that the settings do not name any more, and the end of one of them with everything in it (docs/agents/close-an-area.md).
 * What lies at a service of somebody else can only be named here: the keys for it went with the settings.
 */
import { parseArgs } from 'node:util'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { forgetValuesOfRun } from '@nexgile/agent-runtime/engine'
import { type AreaRow, deleteAreaRows, type HeldByArea, heldByArea, type LeftOutside, listAreas, listDeletedAreas, noteDeletionOf, openStore, type Store } from '@nexgile/agent-runtime/store'
import { KEEP_KEYS_OF_CLOSED_DAYS } from './cleaning.ts'
import { loginName } from './login.ts'
import type { Output } from './main.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import { type Settings, SettingsError } from './settings.ts'

export const AREAS_USAGE = `Usage: areas list                           each area, and what a closed one still holds here and elsewhere
       areas delete <area>                  says what would go, and changes nothing
       areas delete <area> --sure [--by <your name>] [--owner-on-input]   deletes all of it for good: records, files, conversations, knowledge and keys. Only for an
                                            area that the settings do not name any more, and with the login of the owner of the tables
Each takes --settings <file> too. With --owner-on-input the address of the database with that login comes on the standard input, where no list of programs shows it.`

const text = { type: 'string' } as const
export type AreasCommand = { settings?: string } & ({ what: 'list' } | { what: 'delete'; area: string; isSure: boolean; by: string; ownerOnInput: boolean })

/** Null: this is no such command, or it does not say clearly what it wants. */
export function readAreasCommand(args: string[]): AreasCommand | null {
  const [what, ...rest] = args
  try {
    if (what === 'list') {
      const { settings } = parseArgs({ args: rest, options: { settings: text }, allowPositionals: false }).values
      return settings === '' ? null : { what, ...(settings !== undefined && { settings }) }
    }
    if (what !== 'delete') return null
    const { values: { settings, sure = false, by = loginName(), 'owner-on-input': ownerOnInput = false }, positionals } = parseArgs({
      args: rest, options: { settings: text, sure: { type: 'boolean' }, by: text, 'owner-on-input': { type: 'boolean' } }, allowPositionals: true,
    })
    const [area] = positionals
    if (positionals.length !== 1 || !area || settings === '' || by.trim() === '' || (ownerOnInput && !sure)) return null
    return { what, area, isSure: sure, by: by.trim(), ownerOnInput, ...(settings !== undefined && { settings }) }
  } catch {
    return null
  }
}

/** Runs the command; the answer is the exit code. 1: it was refused, or there is no such area. */
export async function areasCommand(command: AreasCommand, settings: Settings, output: Output, env: Environment, input: () => Promise<string> = () => Bun.stdin.text()): Promise<number> {
  const { values: objects } = await objectsForCommand(settings, env)
  const store = await openStore({ url: settings.database.url, objects, connections: Math.min(settings.database.connections, 4) })
  try {
    return command.what === 'list' ? await list(store, output) : await deleteArea(store, command, settings, output, input)
  } finally {
    await store.close()
  }
}

async function list(store: Store, { out }: Output): Promise<number> {
  const { areas, deleted, held } = await store.asAdministrator(async (tx) => {
    const areas = await listAreas(tx)
    const held = new Map<string, HeldByArea>()
    for (const { id, closedAt } of areas) if (closedAt !== null) held.set(id, await heldByArea(tx, id))
    return { areas, held, deleted: await listDeletedAreas(tx) }
  }, 'areas.list')
  for (const area of areas) {
    const has = held.get(area.id)
    out(has ? `${area.id}: closed since ${day(area.closedAt!)}. It holds ${said(has)}.` : `${area.id}: open.`)
    if (has) sayOutside(has.outside, out)
  }
  for (const { id, at, by } of deleted) out(`${id}: deleted on ${day(at)} by ${by}.`)
  if (held.size > 0) out(`What has an end in a closed area goes at that end. Its keys go ${KEEP_KEYS_OF_CLOSED_DAYS} days after it was closed. All of it at once: areas delete <area>`)
  return 0
}

async function deleteArea(store: Store, { area, isSure, by, ownerOnInput }: Extract<AreasCommand, { what: 'delete' }>, settings: Settings, { out, err }: Output, input: () => Promise<string>): Promise<number> {
  const [there, before] = await store.asAdministrator(async (tx) => [(await listAreas(tx)).find(({ id }) => id === area), (await listDeletedAreas(tx)).find(({ id }) => id === area)] as const, 'areas.look')
  if (before) return out(`"${area}" was deleted on ${day(before.at)} by ${before.by}. Nothing is left to do.`), 0
  const no = whyNot(there, area, settings)
  if (no !== null) return err(`${no} Nothing was changed.`), 1
  const has = await store.asAdministrator((tx) => heldByArea(tx, area), 'areas.held')
  out(`"${area}" is closed since ${day(there!.closedAt!)}. It holds ${said(has)}.`)
  sayOutside(has.outside, out)
  if (has.openRuns + has.holds > 0) return err(`${sayHeld(has)} Nothing was changed.`), 1
  if (!isSure) return out('Nothing was changed. To delete all of it for good, say it once more with --sure. Copies of its record in a store of their own stay there.'), 0

  const ownerUrl = ownerOnInput ? (await input()).trim() : settings.database.ownerUrl
  if (!ownerUrl) throw new SettingsError([{ field: 'database.ownerUrl', message: 'is missing: only the owner of the database can delete a record before its time. The variable NEXGILE_AGENTS_DATABASE_OWNER_URL can hold it too, and with --owner-on-input it comes on the standard input' }])
  const word = crypto.randomUUID()
  await store.asAdministrator((tx) => noteDeletionOf(tx, area, word), 'areas.note')
  const done = await deleteAreaRows(ownerUrl, area, {
    by, word, at: systemClock.now(), deleteFiles: async () => void (await store.objects.deleteUnder(`${area}/`)), onTable: (name, rows) => out(`  ${name}: ${rows.toLocaleString('en')}`),
    forgetRuns: async (runs) => {
      for (const run of runs) await forgetValuesOfRun(store.objects, run)
    },
  })
  switch (done.kind) {
    case 'deleted':
      out(`Deleted: ${plural(done.rows, 'row')} and every file of "${area}", and ${plural(done.people, 'person', 'people')} whom no other area knows. Its name is not given again.`)
      return 0
    case 'held':
      err(`${sayHeld(done)} Nothing was changed.`)
      return 1
    case 'not_the_owner':
      err('This is not the login of the owner of the tables. Nothing was changed.')
      return 1
    case 'another_database':
      err('The login of the owner leads to another database than the one of the settings. Nothing was changed.')
      return 1
    default:
      err('Somebody else has changed this area at the same moment. Look at it once more: areas list')
      return 1
  }
}

const whyNot = (there: AreaRow | undefined, area: string, settings: Settings): string | null =>
  there === undefined ? `There is no area "${area}".`
    : settings.areas.some(({ id }) => id === area) ? `The settings name the area "${area}". Take it out there first and start the Runtime, which closes it.`
      : there.closedAt === null ? `The area "${area}" is not closed yet. The Runtime closes it at its next start, when its settings do not name it any more.`
        : null

const sayHeld = ({ openRuns, holds }: { openRuns: number; holds: number }): string =>
  [...(openRuns > 0 ? [`${plural(openRuns, 'run')} ${openRuns === 1 ? 'is' : 'are'} not over.`] : []), ...(holds > 0 ? [`${plural(holds, 'thing')} ${holds === 1 ? 'has' : 'have'} to stay for a legal case. Put the area back into the settings, and end that there first.`] : [])].join(' ')

const day = (at: Date): string => at.toISOString().slice(0, 10)
const plural = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString('en')} ${count === 1 ? one : more}`
const HELD = [['runs', 'run'], ['conversations', 'conversation'], ['files', 'file'], ['bases', 'knowledge base'], ['memories', 'memory', 'memories'], ['keys', 'key'], ['people', 'person with a role', 'people with a role']] as const
const said = (has: HeldByArea): string => HELD.flatMap(([name, one, more]) => (has[name] === 0 ? [] : [plural(has[name], one, more)])).join(', ') || 'nothing that counts'

const OUTSIDE: Record<LeftOutside['kind'], string> = { index: 'the index', graph: 'the nodes whose id begins with', memory: 'the memories of', bot: 'the bot' }
function sayOutside(outside: readonly LeftOutside[], out: Output['out']): void {
  for (const { kind, name, where } of outside) out(`  Still elsewhere, and only somebody with an account there can take it away: ${OUTSIDE[kind]} "${name}"${where === null ? '' : ` (${where})`}.`)
}
