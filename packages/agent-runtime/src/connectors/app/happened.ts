/** What has happened in a system of the catalogue and begins work here: which entries a start wants, and what the workflow gets of each. */
import { isChosen, nameOfEntry, startIn, thingsOfEntry, timeOfEntry } from '@nexgile/agent-connectors/calls'
import type { AppDescription, StartDescription } from '@nexgile/agent-connectors/schema'
import type { AppEntry, AppStartWanted, Json, JsonObject } from '../../contracts/index.ts'
import { CallFailure } from '../failure.ts'
import { outputFrom, personalWordsIn } from './answer.ts'
import type { OpenApp } from './settings.ts'

/** The start as the package was tested with it, and every reason why this connection does not give it. */
export function startOf({ app, allowed, fields }: Pick<OpenApp, 'app' | 'allowed' | 'fields'>, { connection, app: wanted, start, version }: Omit<AppStartWanted, 'chosen'>): StartDescription {
  const not = (code: string, message: string) => new CallFailure('not_sent', code, message)
  if (app.id !== wanted) throw not('other_connection', `The connection "${connection}" leads to ${app.name} here, and the package needs "${wanted}".`)
  const found = startIn(app, { start, version }, fields)
  if (!found) throw not('no_start', `This version of the Runtime does not know the start "${start}" of ${app.name} in the version ${version}.`)
  if (allowed.starts !== null && !allowed.starts.has(start)) throw not('start_not_allowed', `The settings of the connection "${connection}" do not allow that "${start}" begins work. Write it into "starts" there.`)
  return found
}

const boundsOf = ({ only }: Pick<OpenApp, 'only'>, start: string): Readonly<Record<string, readonly string[]>> => (Object.hasOwn(only, start) ? only[start]! : {})

/** The package has chosen something that the settings of the area do not allow: nothing would ever begin, and nobody would know why. */
export function choiceProblem(settings: Pick<OpenApp, 'only'>, { connection, start, chosen }: Pick<AppStartWanted, 'connection' | 'start' | 'chosen'>): string | null {
  for (const [field, values] of Object.entries(boundsOf(settings, start))) {
    if (Object.hasOwn(chosen, field) && !values.includes(String(chosen[field]))) return `The settings of the connection "${connection}" hold "${field}" of "${start}" to a list, and what the package has chosen is not in it.`
  }
  return null
}

/** Whether the package has chosen this entry, and the settings of the area let it begin work. */
export const isWanted = (settings: Pick<OpenApp, 'only'>, { start, name, chosen }: { start: StartDescription; name: string; chosen: JsonObject }, output: JsonObject): boolean =>
  isChosen(start, chosen, output) && isChosen(start, boundsOf(settings, name) as JsonObject, output)

/** An entry in our words, with its name and its time. Null: it is not what the description says, and holds up no other one. */
export function entryFor(app: Pick<AppDescription, 'id' | 'starts'>, id: string, start: StartDescription, entry: Json, system: string): AppEntry | null {
  try {
    const { output } = outputFrom({ there: start.output, wanted: null }, entry, system)
    const [name, at] = [nameOfEntry(start, output as JsonObject), timeOfEntry(start, output as JsonObject)]
    const personal = personalWordsIn(start, output)
    const things = thingsOfEntry(app, id, output as JsonObject)
    return name === null || at === null ? null : { name, at, output: output as JsonObject, ...(personal.length > 0 && { personal }), ...(things.length > 0 && { things }) }
  } catch (error) {
    if (error instanceof CallFailure) return null
    throw error
  }
}
