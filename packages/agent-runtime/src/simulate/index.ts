/** Simulated users that talk with an agent before real people do (QUA-4). docs/agents/simulated-users.md is the guide. */
export { expectedCost } from './cost.ts'
export { Counted, RoundMoney, type Used } from './money.ts'
export { NoRound, type RoundOptions, runRound, whyWrong } from './round.ts'
export { runTalk, type TalkParts } from './talk.ts'
export { openingOf, USER_ROLE, userInstructions } from './user.ts'
