/** The gateway (GTW-1): the only way from the Runtime to a business system. docs/agents/gateway.md describes it. */
export { attemptEvents, type AttemptNote, changedData, mayQuoteSystem } from './events.ts'
export { StoredFacts } from './facts.ts'
export { Gateway, type GatewayOptions, type LookedAgain, type NoUndo, type UndoLook, type UndoRequest, type UndoResult } from './gateway.ts'
export { limitNames } from './limit-names.ts'
export type { Accounts, AroundCalls, ConnectorSource, GatewayFacts, GatewayLog, GatewayParts, NamedEntry, PackageSource, PeopleAccess, PersonFacts, RefusedSignIns, RunFacts, TrySystems } from './parts.ts'
export { type RulesInUseParts, StoredRulesInUse } from './rules.ts'
export { StoredSignIns } from './sign-ins.ts'
export { READ_WITHIN_MS, WRITE_WITHIN_MS } from './systems.ts'
