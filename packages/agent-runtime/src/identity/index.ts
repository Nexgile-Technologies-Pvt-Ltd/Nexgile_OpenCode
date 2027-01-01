/** Who acts in an area, who answers for it, and which connections it may use (GTW-7). (docs/agents/identities.md) */
export { tellKeyEnds, UNUSED_DAYS } from './key-ends.ts'
export { MAP_KINDS, mapOnConnection, type MapOnConnection } from './map-on.ts'
export { type AccessNeed, missingFor, needsOf, toolUsesOf } from './needs.ts'
export { type ConnectionUse, type InUse, type UsingCall, usersOfConnections, usesOfConnection } from './uses.ts'
export { Identities, MOST_DAYS, SPONSOR_DAYS, type IdentityInput, type IdentityState, type IdentitiesDeps, type NoIdentity, type SharedAccount, type ShownIdentity } from './identities.ts'
