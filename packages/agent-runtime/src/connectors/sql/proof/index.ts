/** The check of a connection to a database, whichever one it is (RDY-4). */
import type { ProofPlan } from '../../../proof/proof.ts'
import { isApp } from '../settings.ts'
import { appsPlan } from './apps.ts'
import { documentsPlan } from './documents.ts'
import { type DatabaseProof, sqlPlan } from './plan.ts'

export const databasePlan = (proof: DatabaseProof): ProofPlan => (isApp(proof.door.system) ? appsPlan(proof) : proof.door.system === 'mongodb' || proof.door.system === 'dynamodb' ? documentsPlan(proof) : sqlPlan(proof))
export type { DatabaseProof }
export { databaseDoor } from './connected.ts'
export { type DatabaseDoor, type DatabaseRead, NotMade } from './door.ts'
export { newPlace, type PlaceAsked, placeOf, readerIn, scriptOf, statementsToDrop, statementsToMake, withSetup } from './place.ts'
export { proofWithSetup, type Setup } from './with-setup.ts'
