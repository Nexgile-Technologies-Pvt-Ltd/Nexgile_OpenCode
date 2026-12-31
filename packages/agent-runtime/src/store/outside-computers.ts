/** Which copy of the Runtime has the line to a browser outside, and the acts that other copies want done on it (APP-4). The time is that of the database, because several programs look at it. */
import type { PlaceName } from '../outside-places/kinds.ts'
import { one, sqlOf, type AreaTx } from './internal.ts'

export const OUTSIDE_COMPUTERS_CHANNEL = 'agent_outside_computers'
/** `for`: the program that has something to do. `act`: whoever waits for this one looks. */
export interface OutsideComputersMessage { for?: string; act?: string }

export interface OutsideComputerRow { holder: string; isOpen: boolean; /** Its holder has not said for a while that it lives. */ isLeft: boolean }
export interface SealedText { ciphertext: Uint8Array; keyId: string }

/** Whoever begins it holds it. False: another program that lives has it already. */
export async function takeOutsideComputer(tx: AreaTx, { id, place, holder, holdSeconds }: { id: string; place: PlaceName; holder: string; holdSeconds: number }): Promise<boolean> {
  const sql = sqlOf(tx)
  // what was asked of one that nobody holds any more is asked again, or nobody waits for it
  await sql`delete from outside_computers where area_id = ${tx.area} and id = ${id} and held_until < now()`
  const row = one(await sql<{ id: string }>`
    insert into outside_computers (area_id, id, place, holder, held_until) values (${tx.area}, ${id}, ${place}, ${holder}, now() + make_interval(secs => ${holdSeconds}))
    on conflict (area_id, id) do nothing returning id`)
  return row !== null
}

export async function openedOutsideComputer(tx: AreaTx, { id, holder }: { id: string; holder: string }): Promise<void> {
  await sqlOf(tx)`update outside_computers set is_open = true where area_id = ${tx.area} and id = ${id} and holder = ${holder}`
}

export async function getOutsideComputer(tx: AreaTx, id: string): Promise<OutsideComputerRow | null> {
  return one(await sqlOf(tx)<OutsideComputerRow>`select holder::text as holder, is_open as "isOpen", held_until < now() as "isLeft" from outside_computers where area_id = ${tx.area} and id = ${id}`)
}

/** Its browser has ended. What was asked of it goes with it. */
export async function removeOutsideComputer(tx: AreaTx, { id, holder }: { id: string; holder: string }): Promise<void> {
  await sqlOf(tx)`delete from outside_computers where area_id = ${tx.area} and id = ${id} and holder = ${holder}`
}

/** Another program has its line, so it is asked for the end. False: there is none. */
export async function unwantOutsideComputer(tx: AreaTx, id: string): Promise<string | null> {
  return one(await sqlOf(tx)<{ holder: string }>`update outside_computers set is_unwanted = true where area_id = ${tx.area} and id = ${id} returning holder::text as holder`)?.holder ?? null
}

/** `id`: of whoever waits for the answer. `key`: of the act, which its holder does once. */
export async function askOutsideAct(tx: AreaTx, { computer, id, key, ask }: { computer: string; id: string; key: string; ask: SealedText }): Promise<void> {
  await sqlOf(tx)`
    insert into outside_computer_acts (area_id, computer, id, key, ask, ask_key)
    select ${tx.area}, id, ${id}, ${key}, ${ask.ciphertext}, ${ask.keyId} from outside_computers where area_id = ${tx.area} and id = ${computer}`
}

export async function getOutsideAsk(tx: AreaTx, { computer, id }: { computer: string; id: string }): Promise<(SealedText & { key: string }) | null> {
  return one(await sqlOf(tx)<SealedText & { key: string }>`select key, ask as ciphertext, ask_key as "keyId" from outside_computer_acts where area_id = ${tx.area} and computer = ${computer} and id = ${id} and answer is null`)
}

export async function answerOutsideAct(tx: AreaTx, { computer, id, answer }: { computer: string; id: string; answer: SealedText }): Promise<void> {
  await sqlOf(tx)`update outside_computer_acts set answer = ${answer.ciphertext}, answer_key = ${answer.keyId} where area_id = ${tx.area} and computer = ${computer} and id = ${id}`
}

/** The answer, once: then it lies here no longer. Null: it is not there yet. */
export async function takeOutsideAnswer(tx: AreaTx, { computer, id }: { computer: string; id: string }): Promise<SealedText | null> {
  return one(await sqlOf(tx)<SealedText>`
    delete from outside_computer_acts where area_id = ${tx.area} and computer = ${computer} and id = ${id} and answer is not null returning answer as ciphertext, answer_key as "keyId"`)
}

export async function tellOutsideComputers(tx: AreaTx, message: OutsideComputersMessage): Promise<void> {
  await sqlOf(tx)`select pg_notify(${OUTSIDE_COMPUTERS_CHANNEL}, ${JSON.stringify(message)})`
}
