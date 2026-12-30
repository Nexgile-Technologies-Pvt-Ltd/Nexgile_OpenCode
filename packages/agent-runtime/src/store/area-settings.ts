/**
 * Settings of an area that people change in the Console (BAS-2, #1981). A change is a row and is never changed again; the newest one of a name
 * holds. Whether a row is one of ours, its seal says (`../area-settings/seal.ts`): here nothing is believed or refused.
 */
import type { Json } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

export interface SettingRow {
  /** Counts all changes of the area, whatever their name. */
  number: number
  /** `content`, `models.main`. */
  name: string
  /** As the settings file writes it. Null: nothing is set here any more, and what the file says holds again. */
  value: Json | null
  /** The change of this name before. Null: this is the first one. */
  replaces: number | null
  /** The change whose value this one has again, 0 for that of the file. Null: a new value. */
  backTo: number | null
  /** The id of the person. */
  by: string
  /** The second person, where one was needed. */
  approvedBy: string | null
  at: Date
  reason: string
  keyId: string
  seal: Uint8Array
}

const columnsOf = (tx: AreaTx) => partOf(tx)`number, name, value::text as value, replaces, back_to as "backTo", by_id as by, approved_by as "approvedBy", at, reason, key_id as "keyId", seal`
type Raw = Omit<SettingRow, 'value'> & { value: string | null }
const toSetting = (row: Raw): SettingRow => ({ ...row, value: row.value === null ? null : (JSON.parse(row.value) as Json) })

/** The number that the next change of the area gets. The row of the area is held until the end of the transaction, so changes come one after the other. */
export async function holdSettings(tx: AreaTx): Promise<{ next: number } | null> {
  const area = one(await sqlOf(tx)<{ last: number }>`select settings_number as last from areas where id = ${tx.area} for no key update`)
  return area && { next: area.last + 1 }
}

/** Adds a change, after `holdSettings` in the same transaction. */
export async function addSetting(tx: AreaTx, row: SettingRow): Promise<void> {
  const sql = sqlOf(tx)
  await sql`
    insert into area_settings (area_id, number, name, value, replaces, back_to, by_id, approved_by, at, reason, key_id, seal)
    values (${tx.area}, ${row.number}, ${row.name}, ${row.value === null ? null : JSON.stringify(row.value)}::text::jsonb, ${row.replaces}, ${row.backTo}, ${row.by}, ${row.approvedBy}, ${row.at}, ${row.reason}, ${row.keyId}, ${row.seal})`
  await sql`update areas set settings_number = ${row.number} where id = ${tx.area}`
}

/** The newest change of each name, up to and with the number `until`. */
export async function listNewestSettings(tx: AreaTx, until?: number): Promise<SettingRow[]> {
  const part = partOf(tx)
  return (await sqlOf(tx)<Raw>`
    select distinct on (name) ${columnsOf(tx)}
    from area_settings where area_id = ${tx.area} ${until === undefined ? part`` : part`and number <= ${until}`} order by name, number desc`).map(toSetting)
}

/** Changes of a name before this one, the newest first. */
export async function listOlderSettings(tx: AreaTx, name: string, before: number, limit = 1): Promise<SettingRow[]> {
  return (await sqlOf(tx)<Raw>`select ${columnsOf(tx)} from area_settings where area_id = ${tx.area} and name = ${name} and number < ${before} order by number desc limit ${limit}`).map(toSetting)
}

/** Changes of the names that begin like this, after the number `after`, the oldest first. */
export async function listSettingsAfter(tx: AreaTx, startsWith: string, after: number, limit: number): Promise<SettingRow[]> {
  return (await sqlOf(tx)<Raw>`
    select ${columnsOf(tx)}
    from area_settings where area_id = ${tx.area} and starts_with(name, ${startsWith}) and number > ${after} order by number limit ${limit}`).map(toSetting)
}

export async function getSetting(tx: AreaTx, number: number): Promise<SettingRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    select ${columnsOf(tx)}
    from area_settings where area_id = ${tx.area} and number = ${number}`)
  return row && toSetting(row)
}

export async function getNewestSetting(tx: AreaTx, name: string): Promise<SettingRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    select ${columnsOf(tx)}
    from area_settings where area_id = ${tx.area} and name = ${name} order by number desc limit 1`)
  return row && toSetting(row)
}

export interface SettingsQuery {
  /** This name alone. */
  name?: string
  /** A part of the name, of the reason, or of the name or the address of a person who made or approved it. */
  search?: string
  before?: number
  limit?: number
}

/** The changes, the newest first, without their values. */
export async function listSettingChanges(tx: AreaTx, { name, search, before, limit }: SettingsQuery): Promise<Array<Omit<SettingRow, 'value' | 'seal' | 'keyId'>>> {
  const part = partOf(tx)
  const like = search === undefined ? undefined : `%${search.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`
  return all(await sqlOf(tx)<Omit<SettingRow, 'value' | 'seal' | 'keyId'>>`
    select s.number, s.name, s.replaces, s.back_to as "backTo", s.by_id as by, s.approved_by as "approvedBy", s.at, s.reason from area_settings s
    where s.area_id = ${tx.area} ${name === undefined ? part`` : part`and s.name = ${name}`} ${before === undefined ? part`` : part`and s.number < ${before}`}
      ${like === undefined ? part`` : part`and (lower(s.name) like ${like} or lower(s.reason) like ${like}
        or exists (select 1 from people p where p.id in (s.by_id, s.approved_by) and (lower(p.name) like ${like} or lower(p.email) like ${like})))`}
    order by s.number desc limit ${pageSize(limit, 501)}`)
}

/** With which number of the settings a run began. Null: it is not there, or an older version began it. */
export async function getSettingsNumberOfRun(tx: AreaTx, runId: string): Promise<number | null> {
  return one(await sqlOf(tx)<{ number: number | null }>`select settings_number as number from runs where area_id = ${tx.area} and id = ${runId}`)?.number ?? null
}

/** From now on this run goes on with what holds now, and no more with what it began with. */
export async function renewSettingsOfRun(tx: AreaTx, runId: string): Promise<void> {
  await sqlOf(tx)`
    update runs r set settings_number = a.settings_number from areas a
    where r.area_id = ${tx.area} and r.id = ${runId} and a.id = r.area_id and r.settings_number < a.settings_number`
}

export type ProposalState = 'waits' | 'approved' | 'refused' | 'withdrawn' | 'outdated'

export interface SettingProposal extends Pick<SettingRow, 'name' | 'value' | 'replaces' | 'backTo' | 'by' | 'at' | 'reason'> {
  id: string
  state: ProposalState
  decidedBy: string | null
  decidedAt: Date | null
  decidedReason: string | null
  /** The change that it became. */
  number: number | null
}

const proposalColumnsOf = (tx: AreaTx) => partOf(tx)`id, name, value::text as value, replaces, back_to as "backTo", by_id as by, at, reason, state, decided_by as "decidedBy", decided_at as "decidedAt", decided_reason as "decidedReason", number`
type RawProposal = Omit<SettingProposal, 'value'> & { value: string | null }
const toProposal = (row: RawProposal): SettingProposal => ({ ...row, value: row.value === null ? null : (JSON.parse(row.value) as Json) })

/** False: another one waits for this name. */
export async function addSettingProposal(tx: AreaTx, one: Pick<SettingProposal, 'id' | 'name' | 'value' | 'replaces' | 'backTo' | 'by' | 'at' | 'reason'>): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into area_setting_proposals (area_id, id, name, value, replaces, back_to, by_id, at, reason)
    values (${tx.area}, ${one.id}, ${one.name}, ${one.value === null ? null : JSON.stringify(one.value)}::text::jsonb, ${one.replaces}, ${one.backTo}, ${one.by}, ${one.at}, ${one.reason})
    on conflict (area_id, name) where state = 'waits' do nothing returning id`
  return rows.length > 0
}

/** Those that wait, the oldest first. */
export async function listSettingProposals(tx: AreaTx): Promise<SettingProposal[]> {
  return (await sqlOf(tx)<RawProposal>`
    select ${proposalColumnsOf(tx)}
    from area_setting_proposals where area_id = ${tx.area} and state = 'waits' order by at, id`).map(toProposal)
}

export async function getSettingProposal(tx: AreaTx, which: { id: string } | { waitsFor: string }): Promise<SettingProposal | null> {
  const part = partOf(tx)
  const row = one(await sqlOf(tx)<RawProposal>`
    select ${proposalColumnsOf(tx)}
    from area_setting_proposals where area_id = ${tx.area} and ${'id' in which ? part`id = ${which.id}` : part`name = ${which.waitsFor} and state = 'waits'`}`)
  return row && toProposal(row)
}

/** Ends a proposal that waits. False: somebody else was first. */
export async function endSettingProposal(tx: AreaTx, id: string, end: { state: Exclude<ProposalState, 'waits'>; by: string | null; at: Date; reason: string | null; number: number | null }): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update area_setting_proposals set state = ${end.state}, decided_by = ${end.by}, decided_at = ${end.at}, decided_reason = ${end.reason}, number = ${end.number}
    where area_id = ${tx.area} and id = ${id} and state = 'waits' returning id`
  return rows.length > 0
}

/** Changes whose seal was made with one of these keys, to make it anew. */
export async function takeSealedSettings(tx: AreaTx, { keys, after, limit }: { keys: readonly string[]; after: number; limit: number }): Promise<SettingRow[]> {
  return (await sqlOf(tx)<Raw>`
    select ${columnsOf(tx)}
    from area_settings where area_id = ${tx.area} and number > ${after} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by number limit ${limit} for update skip locked`).map(toSetting)
}

export async function putSettingSeal(tx: AreaTx, { number, keyId, seal }: Pick<SettingRow, 'number' | 'keyId' | 'seal'>): Promise<void> {
  await sqlOf(tx)`update area_settings set key_id = ${keyId}, seal = ${seal} where area_id = ${tx.area} and number = ${number}`
}

/** The changes of switches whose names begin like this, the newest first, each with how it was turned. Null: back to what the settings file says. */
export async function listSwitchChanges(tx: AreaTx, { startsWith, name, before, limit }: { startsWith: string; name?: string; before?: number; limit?: number }): Promise<Array<Omit<SettingRow, 'value' | 'seal' | 'keyId'> & { on: boolean | null }>> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<Omit<SettingRow, 'value' | 'seal' | 'keyId'> & { on: boolean | null }>`
    select number, name, replaces, back_to as "backTo", by_id as by, approved_by as "approvedBy", at, reason,
      case value when 'true'::jsonb then true when 'false'::jsonb then false end as on
    from area_settings
    where area_id = ${tx.area} and starts_with(name, ${startsWith}) ${name === undefined ? part`` : part`and name = ${name}`} ${before === undefined ? part`` : part`and number < ${before}`}
    order by number desc limit ${pageSize(limit, 201)}`)
}
