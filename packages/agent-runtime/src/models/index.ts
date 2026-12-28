/** The models of a Runtime (RTM-5): the customer's own connections, their prices, and a tested reserve. See docs/agents/models.md. */
export { createModelClient, pricesFor, type ModelClientParts, type ModelNotice } from './client.ts'
export { tellOperators } from './operators.ts'
export { listedModel } from './price-list.ts'
export { costOf, highestCostOf, type ModelPrices, type TokenRates } from './prices.ts'
export { sum } from './decimal.ts'
export { localSecrets, SecretMissing, type SecretSource } from '../secrets/local.ts'
export { withoutSecrets } from '../secrets/without.ts'
export { EMBEDDING_ROLE, dollarsFor, isSameReserve, type ModelChoice, modelChoice, modelSettings, problemsOf, readModelSettings, roleProblem, SAME_RESERVE, type KeyPlace, type ModelSettings, type SettingsProblem, type SettingsReading } from './settings.ts'
