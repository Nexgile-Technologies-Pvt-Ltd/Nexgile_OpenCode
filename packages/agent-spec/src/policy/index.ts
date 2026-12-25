/** The policies of a package. Whether a call is allowed is decided by Cedar in the Runtime; here is what their heads already say. */
export { canEverAllow, policyHeads } from './heads.ts'
export type { Entity, NamedEntity, PolicyHead, PolicyHeads, PolicyScope, PolicyVerdict } from './heads.ts'
export { AREA_TYPE, cedarMoment, cedarSchemaOf, cedarValue, NotForCedar, resourceTypeOf } from './schema.ts'
export type { CedarSchema, CedarType, CedarValue } from './schema.ts'
