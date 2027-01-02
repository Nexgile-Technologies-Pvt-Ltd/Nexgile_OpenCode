/**
 * The rules for texts (docs/agents/content-rules.md): their words, how an area and an organisation write them, and the signed file in which a
 * version of an organisation reaches its Runtimes.
 */
export * from './words.ts'
export { addRules } from './add-rules.ts'
export { CAME_BACK_CHECK, cameBackWords } from './came-back-words.ts'
export { RULE_BEGINNINGS, type RuleBeginning } from './beginnings/index.ts'
export { whyNoPattern } from './pattern.ts'
export { type Content, ContentSchema, HarmSchema, OwnName, OwnRuleSchema, OWN_MOST, SeverityRulesSchema, TopicSchema, TOPICS_MOST } from './content.ts'
export { allowsCloudCheck, allowsMemoryService, allowsModel, allowsOutsidePlace, type HeldRules, OrganizationCheckSchema, OrganizationCloudsSchema, OrganizationMemorySchema, OrganizationModelsSchema, OrganizationOutsideSchema, type OrganizationRules, OrganizationRulesSchema, readKnownRules, RULES_MOST } from './rules.ts'
export { changesOfRules, RULES_PARTS, type RulesChange, type RulesPart, type ShownOwnRule, type ShownRules, withoutSecrets } from './changes.ts'
export { KNOWN_CLOUD_CHECKS } from './cloud-checks.ts'
export { KNOWN_MEMORY_SERVICES } from './memory-services.ts'
export { KNOWN_OUTSIDE_PLACES } from './outside-places.ts'
export * from './severity-schema.ts'
export * from './severity.ts'
export * from './judged/index.ts'
export {
  joinMessagesRules, kindOfException, looserMessages, MESSAGES_CHECK, MESSAGES_LIMITS, MESSAGES_OVER, MESSAGES_WITHIN_MS, type MessagesBefore, type MessagesOver, type MessagesRule, messagesRuleOf, messagesWords, USUAL_MESSAGES,
} from './messages-to-one.ts'
export {
  BELOW_EMAILS_LIMITS, type BelowEmails, belowEmailsOf, belowIn, EVERY_LANGUAGE, isExceptBelow, isSameBelowText, joinBelowEmails, looserBelowEmails, standsThere, tidyBelow, whyNotBelow, writtenBelow,
} from './below-emails.ts'
export { SAID_NO_CHECK, type SaidNoWhat, saidNoRefuses, saidNoWords } from './said-no.ts'
export { BELOW_ORDER, joinSourcesRules, joinWorkRules, looserSources, looserWork, ruleOfAnswers, rulesOfAnswer, type SourcesRule, sourcesRuleOf, underSourcesRule, type WorkRule, workRuleOf } from './sources.ts'
export * from './fit.ts'
export * from './examples.ts'
export * from './tried.ts'
export * from './compared.ts'
export * from './tried-sentences.ts'
export * from './version-file.ts'
export * from './sets/index.ts'
