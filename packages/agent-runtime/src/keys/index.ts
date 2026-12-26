/** The keys of the settings (`encryptionKeys`) over their life: what still needs one, and how everything goes over to a new one (RTM-8, #1643). */
export { firstOf, type FirstKey, takeFirstKey, useKeyOfPrograms } from './first.ts'
export { checkKeys, type KeyInUse, type KeyNeed, type KeyProblem, keysInUse, type KeysOptions, STAYS } from './in-use.ts'
export { isKeyAway, keyNotHere } from './not-here.ts'
export { type NotOpened, type RenewListener, renewOnce, type RenewOptions } from './renew.ts'
