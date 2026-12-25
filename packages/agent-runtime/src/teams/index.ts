/** Teams of agents (TMS-1): one agent asks others as its helpers. docs/agents/teams.md says what holds for them. */
export { StoredBudgets, type StoredBudgetsOptions } from './budgets.ts'
export { type RightAnswer, StoredRights, type StoredRightsOptions, type WriteRights, type Writer } from './rights.ts'
export { type Asked, treeOf, whoAskedWhom } from './tree.ts'
