/** When agents and workflows worked with a connection the last time (CNX-3). It is no record: a program notes it at most once a minute. */
import { sqlOf, type AreaTx } from './internal.ts'

/** A connection that is not there any more is left out. */
export async function noteConnectionUse(tx: AreaTx, connection: string, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into connection_uses (area_id, connection, used_at)
    select area_id, name, ${at} from connections where area_id = ${tx.area} and name = ${connection}
    on conflict (area_id, connection) do update set used_at = greatest(connection_uses.used_at, excluded.used_at)`
}

export async function listConnectionUses(tx: AreaTx): Promise<Map<string, Date>> {
  const rows = await sqlOf(tx)<{ connection: string; at: Date }>`select connection, used_at as at from connection_uses where area_id = ${tx.area}`
  return new Map(rows.map(({ connection, at }) => [connection, at]))
}
