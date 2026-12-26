/** Find personal data, secrets and hidden orders in texts (SHP-3). See `docs/agents/content-checks.md`. */
export { createContentChecks, type ContentChecksOptions } from './checks.ts'
export { MemoryHiddenValues, type CaseRef, type HiddenValues, type ValueToHide } from './hidden-values.ts'
export { hidesInNames, type HidesInName } from './names.ts'
export { storedHiddenValues, type StoredHiddenValuesOptions } from './stored-hidden-values.ts'
export type { OutsideCheck, OutsideCheckAnswer, OutsideCheckRequest } from './outside-checks.ts'
export { LONGEST_OWN, whyNoPattern, type OwnRule } from './own-rules.ts'
export { topicCheck, TOPIC_CHECK } from './topics.ts'
export { CONTENT_CHECK_LIMITS, DEFAULT_CONTENT_POLICY, parseContentPolicy, TOPIC_RULES, type ContentPolicy, type MarkRule, type Topic, type TopicRule } from './policy.ts'
