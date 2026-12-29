/** How an agent plans its own work (FLW-7, docs/agents/plans.md): what planner and workers read, and what people say to them. The step itself is in `../interpreter/plans.ts`. */
export { PLAN_REFUSALS, type PlanAnswered, PlanDesk, type PlanRefusal } from './desk.ts'
export { type PlanTalkOptions, StoredPlanTalk } from './stored-talk.ts'
export type { PlanTalk, SaidByPerson } from './talk.ts'
