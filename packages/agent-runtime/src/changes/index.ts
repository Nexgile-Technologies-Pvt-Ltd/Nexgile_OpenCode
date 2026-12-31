/** What stands above the list of the changes of an area (SEE-6): its numbers, what is worth a look, and whether its record is whole. docs/agents/audit-overview.md is the page. */
export { LOOK_KINDS, LOOK_LIMITS, type Look, type LookKind, type Looks, type NamedActor, readLooks, type SeeAnswer, seeLook, type SeenLook, unseeLook } from './looks.ts'
export { type ChangeNumbers, MOST_NAMES, readNumbers } from './numbers.ts'
export { type ChangesSeal, checkChanges } from './seal.ts'
export { type Step, STEPS } from './time.ts'
export { RESTED_DAYS } from './unusual.ts'
