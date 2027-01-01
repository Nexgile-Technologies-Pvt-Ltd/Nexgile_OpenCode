/**
 * The designs of an organisation for the emails in which agents ask people (STP-3). `mail_designs` is of the whole Runtime, and each area says which of them it
 * uses, and which pages may stand in front of ours. Whether a file is one of the organisation, its signature says (`../mail-designs`): here nothing is believed.
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

export interface MailDesignRow {
  name: string
  number: number
  title: string
  /** Of what was signed. */
  digest: string
  /** `studio`, or the id of the person who brought the file. */
  by: string
  at: Date
}

/** Without their files. They are the same in every area, and a transaction over all areas reads and writes them too. */
export async function listMailDesigns(tx: AreaTx): Promise<MailDesignRow[]> {
  return all(await sqlOf(tx)<MailDesignRow>`select name, number, title, digest, by_id as by, at from mail_designs order by name`)
}

export async function getMailDesignFile(tx: AreaTx, name: string): Promise<{ digest: string; file: Uint8Array } | null> {
  const row = one(await sqlOf(tx)<{ digest: string; file: Uint8Array }>`select digest, file from mail_designs where name = ${name}`)
  return row && { digest: row.digest, file: new Uint8Array(row.file) }
}

/** Two who change the designs of the Runtime go one after the other until their transaction ends. */
export async function lockMailDesigns(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended('mail_designs', 0))`
}

export async function putMailDesign(tx: AreaTx, { name, number, title, digest, file, by, at }: MailDesignRow & { file: Uint8Array }): Promise<void> {
  await sqlOf(tx)`
    insert into mail_designs (name, number, title, digest, file, by_id, at) values (${name}, ${number}, ${title}, ${digest}, ${file}, ${by}, ${at})
    on conflict (name) do update set number = excluded.number, title = excluded.title, digest = excluded.digest, file = excluded.file, by_id = excluded.by_id, at = excluded.at`
}

export async function deleteMailDesign(tx: AreaTx, name: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from mail_designs where name = ${name} returning name`).length > 0
}

// ── what an area says ────────────────────────────────────────────────────────

export interface MailDesignChoice {
  /** Null: none, so its emails look as they do without a design. */
  design: string | null
  reason: string
  setBy: string
  setByName: string
  setAt: Date
}
/** Null: nobody has chosen one yet. */
export async function getMailDesignChoice(tx: AreaTx): Promise<MailDesignChoice | null> {
  return one(await sqlOf(tx)<MailDesignChoice>`
    select c.design, c.reason, c.set_by as "setBy", shown_name(p) as "setByName", c.set_at as "setAt" from mail_design_choices c join people p on p.id = c.set_by where c.area_id = ${tx.area}`)
}
export async function putMailDesignChoice(tx: AreaTx, { design, reason, by, at }: { design: string | null; reason: string; by: string; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into mail_design_choices (area_id, design, reason, set_by, set_at) values (${tx.area}, ${design}, ${reason}, ${by}, ${at})
    on conflict (area_id) do update set design = excluded.design, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at`
}

export interface MailFront {
  address: string
  reason: string
  addedBy: string
  addedByName: string
  addedAt: Date
}
export async function listMailFronts(tx: AreaTx): Promise<MailFront[]> {
  return all(await sqlOf(tx)<MailFront>`
    select f.address, f.reason, f.added_by as "addedBy", shown_name(p) as "addedByName", f.added_at as "addedAt" from mail_fronts f join people p on p.id = f.added_by where f.area_id = ${tx.area} order by f.address`)
}
export async function isMailFront(tx: AreaTx, address: string): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from mail_fronts where area_id = ${tx.area} and address = ${address}`).length > 0
}
export async function addMailFront(tx: AreaTx, { address, reason, by, at }: { address: string; reason: string; by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`insert into mail_fronts (area_id, address, reason, added_by, added_at) values (${tx.area}, ${address}, ${reason}, ${by}, ${at}) on conflict do nothing returning address`).length > 0
}
export async function deleteMailFront(tx: AreaTx, address: string): Promise<boolean> {
  return (await sqlOf(tx)`delete from mail_fronts where area_id = ${tx.area} and address = ${address} returning address`).length > 0
}
