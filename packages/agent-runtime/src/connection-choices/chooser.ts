/** Who chooses, from the database: a person with the roles that they have at this moment, and never with those that a request brings. */
import { personIn } from '../people/testers.ts'
import type { AreaTx } from '../store/index.ts'
import type { Chooser } from './choose.ts'

export async function chooserOf(tx: AreaTx, { personId, accessKey }: { personId: string | null; accessKey: string | null }): Promise<Chooser> {
  const person = personId === null ? null : await personIn(tx, personId)
  return { roles: person?.active ? person.roles : [], keys: accessKey === null ? [] : [accessKey] }
}
