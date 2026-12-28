/** Agents of other platforms, over the open protocol A2A (docs/agents/other-agents.md). */
export { type NewTalk, type Talk, type TalkAddress, type TalkBook, talkOf, type TalkState, waitOf } from './book.ts'
export type { SeenCard } from './cards.ts'
export { type A2aConnector, type A2aConnectorOptions, createA2aConnector, type NoLook } from './connector.ts'
export { isAtWork, isOver, type Task } from './protocol.ts'
export { type A2aSettings, A2aSettingsSchema, a2aSettingsProblem, notAllowed, SKILL_WAYS, type SkillWay, USUAL_DAYS, USUAL_SECONDS } from './settings.ts'
export type { SignatureState } from './signature.ts'
export { ANSWER, digestOfToken, MOST_TURNS } from './work.ts'
