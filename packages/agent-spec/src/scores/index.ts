/**
 * The steps with a score (FLW-6, docs/agents/scores.md): `classify` decides between classes, `rank` puts a list in order, and `improve` lets an agent
 * try until its answer is good enough. Here is what needs no model: the arithmetic of the scores, how they are set right with marked cases, the
 * groups of a long list, when a loop stops, and what the steps give. `packages/agent-runtime/src/scores` asks the models.
 */
export { afterRound, meanOfJudges, NO_ROUNDS, scaleOfJudges, sizeOfRound, STOPS_OF_IMPROVE, whyStop, type Rounds, type ScoreScale, type StopOfImprove } from './improving.ts'
export { outputOfClassify, outputOfImprove, outputOfRank } from './output.ts'
export { ENTRIES_OF_GROUP, firstGroups, inOrder, inOwnOrder, secondGroups, type RankedEntry, type RankEntry } from './ranking.ts'
export { bandHolds, bandsOf, digestOfClasses, ENOUGH_CASES, pointsFrom, setRightByOthers, setSharesRight, worthOf, type MarkedCase, type ScoreBand } from './set-right.ts'
export { rolesOfStep, rolesOfSteps } from './roles.ts'
export { meanOfVotes, writeShare, type ClassShare, type Vote } from './shares.ts'
