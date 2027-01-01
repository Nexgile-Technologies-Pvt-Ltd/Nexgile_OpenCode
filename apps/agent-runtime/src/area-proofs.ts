/**
 * The numbers of the settings that a rule of a ready set for a standard asks for (GRD-1, docs/agents/rules-for-laws.md), and what the record of an area
 * says when the program begins with another settings file. Each number is counted from the settings as this program works with them.
 */
import type { BudgetDesk } from '@nexgile/agent-runtime/budgets'
import type { AreaFactId } from '@nexgile/agent-spec/content-rules'
import { eachOf } from '@nexgile/agent-runtime/clock'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { noteSettingsFile, type Store } from '@nexgile/agent-runtime/store'
import { AreaProofs, type SettingFacts } from '@nexgile/agent-runtime/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { AREAS_AT_ONCE } from './parts.ts'
import { isLoopback, type ObjectSettings, type Settings } from './settings.ts'

/** Whether what goes to this address goes over a network without encryption. */
function isPlain(address: string, encrypted: readonly string[]): boolean {
  const url = URL.parse(address)
  return url !== null && !encrypted.includes(url.protocol) && !isLoopback(url.hostname)
}
const objectsPlain = (objects: ObjectSettings | null): boolean =>
  objects?.kind === 's3' ? objects.endpoint !== undefined && isPlain(objects.endpoint, ['https:']) : objects?.kind === 'azure' && isPlain(objects.address, ['https:'])

/** PostgreSQL without `sslmode=verify-full` takes any certificate, or none. A socket and this machine itself are no network. */
function databasePlain(address: string): boolean {
  const url = URL.parse(address)
  if (!url || url.hostname === '' || isLoopback(url.hostname) || url.searchParams.get('host')?.startsWith('/')) return false
  return url.searchParams.get('sslmode') !== 'verify-full'
}

/** Lines to the outside, to the database and to people that are not encrypted. */
export function plainLines({ address, database, objects, record, mail, telemetry }: Pick<Settings, 'address' | 'database' | 'objects' | 'record' | 'mail' | 'telemetry'>): number {
  const { record: stream, openTelemetry } = telemetry
  return [
    !address.secure && !isLoopback(new URL(address.origin).hostname),
    databasePlain(database.url),
    objectsPlain(objects),
    objectsPlain(record.copies),
    // "smtps:" begins with it, and "smtp:" goes on without it when nobody insists
    mail?.kind === 'smtp' && !mail.requireTls && isPlain(mail.url, ['smtps:']),
    stream?.to.kind === 'https' && isPlain(stream.to.target.url, ['https:']),
    openTelemetry !== null && isPlain(openTelemetry.target.url, ['https:']),
  ].filter(Boolean).length
}

const howManyRules = (classes: Settings['areas'][number]['content']['classes'] = []): number => classes.reduce((sum, { rules }) => sum + rules.length, 0)

type Around = Pick<Settings, 'address' | 'areas' | 'database' | 'mail' | 'network' | 'objects' | 'record' | 'signIn' | 'telemetry'>

/** `alerts`: those that the area has now. `limits`: so many hold there, those of its unit in Studio with them. `classes`: so many rules for classes hold there, those of the organisation with them. Left out: what the settings file says. */
export function factsOfSettings(settings: Around, id: string, now?: { alerts: Readonly<Record<string, { on: boolean }>>; limits: number; classes: number }): SettingFacts {
  const area = settings.areas.find((one) => one.id === id)
  const { alerts, limits, classes } = now ?? { alerts: area?.alerts ?? {}, limits: hasFeature(settings, id, 'budgets') ? Object.keys(area?.budgets ?? {}).length : 0, classes: hasFeature(settings, id, 'organization_rules') ? howManyRules(area?.content.classes) : 0 }
  const takesFiles = hasFeature(settings, id, 'files') || hasFeature(settings, id, 'knowledge')
  return {
    // in development nobody signs in, and nothing of it is for others
    session_hours: settings.signIn?.sessionHours ?? null,
    idle_minutes: settings.signIn?.idleMinutes ?? null,
    plain_lines: plainLines(settings),
    record_copies: settings.record.copies === null ? 0 : 1,
    record_stream: settings.telemetry.record === null ? 0 : 1,
    alerts_on: hasFeature(settings, id, 'alerts') ? Object.values(alerts).filter(({ on }) => on).length : 0,
    budgets_on: limits,
    files_unscanned: takesFiles && (area?.files.viruses ?? null) === null ? 1 : 0,
    network_limited: settings.network.only ? 1 : 0,
    class_rules: classes,
  }
}

export const createAreaProofs = ({ settings, areaSettings, budgets, store, clock }: { settings: Settings; areaSettings: AreaSettingsNow; budgets: Pick<BudgetDesk, 'howMany'>; store: Store; clock: Clock }): AreaProofs =>
  new AreaProofs({
    store, clock, keys: settings.encryptionKeys, isOn: (area) => hasFeature(settings, area, 'organization_rules'),
    settingsOf: (area) => factsOfSettings(settings, area, { alerts: areaSettings.of(area, 'alerts'), limits: budgets.howMany(area), classes: howManyRules(areaSettings.of(area, 'content').classes) }),
    tellsWhoChanged: (area) => areaSettings.of(area, 'tellsWhoChanged'),
  })

/**
 * Writes into the record of each area that the program begins with another settings file than before, and which of the numbers above are others. The file
 * names no person. Of several copies of the program that start with the same new file, one writes it. `inFile`: the parts that the file itself names for an
 * area. What a page has turned on since then is a change of its own, with a person beside it.
 */
export async function noteSettingsFiles({ settings, inFile, store, clock, log }: { settings: Settings; inFile(area: string): readonly AreaFeature[]; store: Store; clock: Clock; log: Log }): Promise<void> {
  const { fileDigest } = settings
  if (fileDigest === null) return
  const ofFile: Settings = { ...settings, areas: settings.areas.map((area) => ({ ...area, features: [...inFile(area.id)] })) }
  await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id, recordDays }) => {
    if (!hasFeature(settings, id, 'organization_rules')) return
    const numbers: Partial<Record<AreaFactId, number | null>> = { record_days: recordDays, ...factsOfSettings(ofFile, id) }
    const changed = await store.inArea(id, async (tx) => {
      const before = await noteSettingsFile(tx, { digest: fileDigest, numbers })
      if (!before) return null
      const others = Object.entries(numbers).filter(([fact, value]) => before.numbers[fact as AreaFactId] !== value).map(([fact]) => fact)
      await addAreaEvent(tx, clock, { type: 'settings_file.changed', v: 1, actor: { kind: 'system' }, details: { file: fileDigest, before: before.digest, changed: others } })
      return others
    }, 'settings.file')
    if (changed) log.info('settings_file_is_new', { area: id, changed: changed.join(', ') })
  })
}
