/**
 * Whose turn it is with a thing of another system that takes no condition with a change, such as a workbook (ACT-1). The times are those of the
 * database, so the clocks of several programs do not matter.
 */
import { sqlOf, type AreaTx } from './internal.ts'

export interface TurnOf {
  /** A digest that says which thing it is. */
  name: string
  /** A digest of the number of the attempt. */
  holder: string
}

/** True: it is the turn of this one from now on for so long, also when it had it already. False: another one has it. */
export async function takeTurn(tx: AreaTx, { name, holder }: TurnOf, forMs: number): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into turns as t (area_id, name, holder, until) values (${tx.area}, ${name}, ${holder}, now() + ${forMs}::int * interval '1 millisecond')
    on conflict (area_id, name) do update set holder = excluded.holder, until = excluded.until
    where t.holder = excluded.holder or t.until < now()
    returning name`).length > 0
}

export async function endTurn(tx: AreaTx, { name, holder }: TurnOf): Promise<void> {
  // those that killed programs have left behind go too: nobody may ever ask for the same thing again
  await sqlOf(tx)`delete from turns where area_id = ${tx.area} and ((name = ${name} and holder = ${holder}) or until < now() - interval '1 hour')`
}
