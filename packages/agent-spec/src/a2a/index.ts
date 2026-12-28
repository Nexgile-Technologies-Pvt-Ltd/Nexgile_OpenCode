/** What the card of an agent of another platform is to a package: what it can do, how it is reached, and the digest that pins a skill of it (docs/agents/other-agents.md). */
export { answeredBy, ANSWERS_QUESTION, ANSWERS_QUESTION_SCHEMA, howToAnswer, MOST_ANSWER, questionIn } from './asked-back.ts'
export { A2A_BINDINGS, A2A_VERSIONS, addressToAsk, CARD_PATH, MAX_CARD_BYTES, readCard, skillDigest, skillKey } from './card.ts'
export type { A2aBinding, A2aVersion, AgentCard, CardAddress, CardSignIn, CardSkill } from './card.ts'
export { signedTexts } from './signed.ts'
