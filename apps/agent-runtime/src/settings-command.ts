/**
 * `settings list` and `settings write`: what administrators changed in the Console, for whoever keeps the settings in files (BAS-2, #1981).
 * They need the settings and the database and nothing else, and change neither. docs/agents/area-settings.md is the guide.
 */
import { writeFileSync } from 'node:fs'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { type NotHolding, inFile, kindOf, type StoredSetting, withChange } from '@nexgile/agent-runtime/area-settings'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { openStore, type Store } from '@nexgile/agent-runtime/store'
import { areaSettingKinds, type AreaSettingsNow } from './area-settings/kinds.ts'
import { SETTINGS_OF_PAGES, type SettingOfPages } from './area-settings/names.ts'
import { putIntoFile, type SettingForFile } from './area-settings/write-file.ts'
import { createAreaSettings } from './area-settings-part.ts'
import type { LogFields } from './log.ts'
import type { Output } from './main.ts'
import { withOwnParts } from './new-parts/now.ts'
import type { Environment } from './models-part.ts'
import { objectsForCommand } from './objects-part.ts'
import { namesIn } from './routes/people.ts'
import { parseSettings, type Settings, settingsText } from './settings.ts'

export const SETTINGS_USAGE = `Usage: settings list     what administrators changed in the Console, and whether it holds
       settings write    the settings file with these changes in it. It prints it, or writes a new file: --to <file>
Each takes --area <area> for one area alone, and --settings <file>. No secret is in it: a settings file only says where each one is.`

export interface SettingsCommand {
  what: 'list' | 'write'
  area?: string
  to?: string
  settings?: string
}

const text = { type: 'string' } as const

/** Null: this is no such command. */
export function readSettingsCommand(args: string[]): SettingsCommand | null {
  const [what, ...rest] = args
  if (what !== 'list' && what !== 'write') return null
  try {
    const { values } = parseArgs({ args: rest, options: { area: text, settings: text, ...(what === 'write' && { to: text }) }, allowPositionals: false })
    return Object.values(values).includes('') ? null : { what, ...(values as Omit<SettingsCommand, 'what'>) }
  } catch {
    return null
  }
}

const reasonOf = (not: NotHolding): string => {
  switch (not.why) {
    case 'off':
      return 'does not hold: its part is off in this area, or the part "settings" is'
    case 'locked':
      return 'does not hold: the settings file locks it'
    case 'not_usable':
      return `does not hold: ${not.problems.map(({ path, message }) => [path.join('.'), message].filter((part) => part !== '').join(' ')).join('; ')}`
  }
}

const byName = (stored: ReadonlyMap<string, StoredSetting>): StoredSetting[] => [...stored.values()].sort((a, b) => (a.row.name < b.row.name ? -1 : 1))

/** Runs the command; the answer is the exit code. 1: there is no such area, or the file could not be written. */
export async function settingsCommand({ what, area, to }: SettingsCommand, settings: Settings, output: Output, env: Environment): Promise<number> {
  const areas = settings.areas.map(({ id }) => id)
  if (area !== undefined && !areas.includes(area)) {
    output.err(`There is no area ${JSON.stringify(area)}. There are: ${areas.join(', ')}`)
    return 1
  }
  const asked = area === undefined ? areas : [area]
  const store = await openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, env)).values, connections: Math.min(settings.database.connections, 2) })
  try {
    const said = (event: string, details?: LogFields) => output.err(`${event}: ${JSON.stringify(details)}`)
    const { areaSettings } = await createAreaSettings({ settings: withOwnParts(settings), store, clock: systemClock, log: { info: () => {}, warn: said, error: said } })
    return what === 'list' ? await list(asked, areaSettings, store, output) : write(asked, to, settings, areaSettings, output, env)
  } finally {
    await store.close()
  }
}

async function list(areas: string[], areaSettings: AreaSettingsNow, store: Store, output: Output): Promise<number> {
  let found = 0
  for (const area of areas) {
    const all = byName(areaSettings.stored(area))
    const names = await namesIn({ store }, area, all.map(({ row }) => row.by))
    for (const { row, not } of all) {
      found++
      const what = row.value === null ? 'the settings file holds again' : JSON.stringify(row.value)
      output.out(`${area}  ${row.name}  ${row.number}: ${what}. Since ${row.at.toISOString()}, by ${names.get(row.by) ?? row.by}: ${JSON.stringify(row.reason)}${not ? `. It ${reasonOf(not)}` : ''}`)
    }
  }
  if (found === 0) output.out('Nothing was changed in the Console. What the settings file says holds.')
  return 0
}

function write(areas: string[], to: string | undefined, settings: Settings, areaSettings: AreaSettingsNow, output: Output, env: Environment): number {
  const kinds = areaSettingKinds(settings)
  const changes: SettingForFile[] = []
  for (const areaId of areas) {
    for (const { row, kind, not } of byName(areaSettings.stored(areaId))) {
      if (not) output.err(`${areaId}: ${row.name} is left out. The change ${row.number} ${reasonOf(not)}.`)
      // "null": the file holds, as it is
      if (not || !kind || row.value === null) continue
      // the file names all parts of an area in one list
      if (kind.id === 'parts') continue
      if (kind.kind.onPagesAlone) {
        output.err(`${areaId}: ${row.name} stays with the Console, because the settings file cannot say it. Without the part "settings" it does not hold.`)
        continue
      }
      const reading = kind.kind.read(areaId, row.value, kind.key)
      if (reading.ok) changes.push({ areaId, name: row.name, value: kind.kind.write(withChange(kind, areaId, reading.value)) })
    }
  }
  const partsOf = (areaId: string): string[] => Object.entries(areaSettings.of(areaId, 'parts')).flatMap(([name, isOn]) => (isOn ? [name] : [])).sort()
  // whether something of them needs the part "settings", as every other change from the Console does
  const others = changes.length
  for (const { id, features } of settings.areas) {
    if (areas.includes(id) && !isDeepStrictEqual(partsOf(id), features.toSorted())) changes.push({ areaId: id, name: 'features', value: partsOf(id) })
  }
  const before = settingsText(settings.file!)
  const after = putIntoFile(before, changes)

  // whoever puts this file in place relies on it, so it is read once like the program would, and compared
  const read = areaSettingKinds(parseSettings(after, { file: settings.file!, folder: settings.folder, env }))
  for (const { areaId, name, value } of changes) {
    if (name === 'features') continue
    const there = inFile(kindOf(read, name)!, areaId)
    if (!there || !isDeepStrictEqual(kindOf(read, name)!.kind.write(there.value), value)) throw new Error(`${areaId}: ${name} would be another value in the file than in the Console`)
  }
  for (const areaId of areas) {
    for (const name of Object.keys(SETTINGS_OF_PAGES) as SettingOfPages[]) {
      if (kinds[name].onPagesAlone) continue
      if (name === 'parts') {
        if (!isDeepStrictEqual(Object.keys(read.parts.ofFile(areaId)).sort(), partsOf(areaId))) throw new Error(`${areaId}: the parts would be others in the file than in the Console`)
        continue
      }
      if (!isDeepStrictEqual(read[name].ofFile(areaId), changes.some((one) => one.areaId === areaId && one.name.split('.')[0] === name) ? areaSettings.of(areaId, name) : kinds[name].ofFile(areaId))) throw new Error(`${areaId}: ${name} would be another value in the file than now`)
    }
  }

  if (to === undefined) output.out(after.replace(/\n$/, ''))
  else {
    try {
      writeFileSync(to, after, { flag: 'wx', mode: 0o600 })
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException
      output.err(code === 'EEXIST' ? `${to} is there already. Name a new file.` : `${to} could not be written (${code ?? 'unknown error'})`)
      return 1
    }
    output.err(`${to} has ${changes.length === 0 ? 'the settings file as it is' : `the settings file with ${changes.length} ${changes.length === 1 ? 'change' : 'changes'} from the Console`}.`)
  }
  if (others > 0) output.err(`Take "settings" out of "features" of ${areas.length === 1 ? `the area ${areas[0]}` : 'each area'} there, too, when only the file shall count from then on. Until then, the newest change from the Console holds.`)
  return 0
}
