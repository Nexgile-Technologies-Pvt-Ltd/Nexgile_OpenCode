/** Knowledge bases of an area, which many agents share (KBS-2, docs/agents/knowledge-bases.md). */
export { approvedOn, isApprovedNow } from './approval.ts'
export {
  BASE_ID, type BaseRefusal, BaseRefused, type BasesParts, type BaseState, type BaseView, type FoundInBase, type GivenDocument, giverOf, KnowledgeBases, MOST_BASES, MOST_IN_A_CHANGE,
} from './bases.ts'
export { type FilledDocument, fillBase } from './fill.ts'
export { BaseKeeper, type BaseKeeperParts, whyNotRead } from './keeper.ts'
export { type Asker, type BaseRights, EVERY_AGENT, isOpenTo, mayMake, readerOf, rightsOf } from './rights.ts'
export { type BaseUser, basesIn, usersIn } from './users.ts'
