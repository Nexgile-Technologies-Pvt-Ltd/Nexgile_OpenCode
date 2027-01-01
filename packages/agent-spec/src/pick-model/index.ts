/** Which model fits an agent: what its work asks for, what must be so, how hard it is, and the proposal (BLD-2, docs/agents/models.md#studio-proposes-one). */
export { aboutWork, levelJudge, levelOfResult } from './ask.ts'
export { CONDITIONS, type Condition, DAYS_BEFORE_END, endsSoon, type Funnel, isOverBudget, mayDoIt, type OfferedModel, type RulesOfModels, whatIsLeft } from './hard.ts'
export { type ChangedText, type TakenModel, toTry, withModel } from './into.ts'
export { LEVEL_REASONS, levelByRules, levelWith, type LevelReason, type Reason, TASK_LEVELS, type TaskLevel } from './level.ts'
export { type ModelNeeds, needsOf, TALK_BEGINS_MS } from './needs.ts'
export { costOfRuns, type ModelResult, PICKED_AS, type PickedAs, type PickedModel, propose, type Proposal, type ToPropose } from './propose.ts'
export { asGood, type AsGood, reservesAsGood, resultOf, type ResultOfTry, workOf } from './tested.ts'
