/**
 * The connection with Nexgile Studio (STU-12), docs/agents/connect-studio.md. The Runtime calls out over HTTPS to one address and nobody
 * calls it. The messages are in `@nexgile/agent-spec/studio-link`; Studio's side is `apps/platform-api/src/studio/runtimes`.
 */
export { CLOCK_FINE_MS, newStudioKey, StudioAway, StudioClient, type StudioClientOptions, type StudioKey, StudioRefused } from './client.ts'
export { dayCounter } from './days.ts'
export { clockWords, type FactsOfModels, StudioLink, type StudioLinkOptions, type StudioSaying } from './link.ts'
export { OrderFailed, OrderLeft, type OrderInput, type OrderTalk, type OrderRunner, type OrderRunners } from './orders.ts'
export { clientOf, leaveStudio, pairRuntime, type PairingOptions, type PairResult } from './pairing.ts'
export { AreaProofs, type AreaProofsOptions, type FactsNow, type SettingFacts } from './proofs.ts'
export { type AskedTestsNow, type AskResult, type TestsEnd, WantedTests, type WantedTestsOptions } from './wanted-tests.ts'
export { type ContentAtLeast, StudioRules, type StudioRulesChange, type StudioRulesOptions } from './rules.ts'
export { type SourcesOfAreas, type SourceTables, tablesToTell } from './sources.ts'
export type { UseOfArea } from './use.ts'
