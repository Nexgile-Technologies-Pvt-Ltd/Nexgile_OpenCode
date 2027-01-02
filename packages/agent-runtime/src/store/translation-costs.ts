/** What texts in the language of their reader have cost on a day (`../translations`). No text, no name and no run is in it. */
import type { Decimal } from '../contracts/json.ts'
import { type AreaTx, one, sqlOf } from './internal.ts'

/** Sets aside what a call of the model can cost at the most. False: with it, the texts of this day would cost more than `most`. */
export async function holdTranslationMoney(tx: AreaTx, day: string, usd: Decimal, most: Decimal): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`insert into translation_costs (area_id, day) values (${tx.area}, ${day}::text::date) on conflict do nothing`
  return (await sql`
    update translation_costs set usd = usd + ${usd}::numeric, calls = calls + 1
    where area_id = ${tx.area} and day = ${day}::text::date and usd + ${usd}::numeric <= ${most}::numeric returning day`).length > 0
}

/** What it really cost takes the place of what was set aside. */
export async function settleTranslationMoney(tx: AreaTx, day: string, held: Decimal, spent: Decimal): Promise<void> {
  await sqlOf(tx)`update translation_costs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric) where area_id = ${tx.area} and day = ${day}::text::date`
}

/** What the texts of a day have cost, with what is set aside for those that a model writes now. */
export async function translationCostOf(tx: AreaTx, day: string): Promise<{ usd: Decimal; calls: number }> {
  return one(await sqlOf(tx)<{ usd: Decimal; calls: number }>`select trim_scale(usd)::text as usd, calls from translation_costs where area_id = ${tx.area} and day = ${day}::text::date`) ?? { usd: '0', calls: 0 }
}

/** Those of the days before this one. */
export async function deleteOldTranslationCosts(tx: AreaTx, before: string): Promise<number> {
  return (await sqlOf(tx)`delete from translation_costs where area_id = ${tx.area} and day < ${before}::text::date returning day`).length
}
