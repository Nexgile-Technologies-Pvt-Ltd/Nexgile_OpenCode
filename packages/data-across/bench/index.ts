/** Made-up data whose truth is known, for tests and measurements of this package and of those that use it. */
export { type ListsOf, type MadeLists, makeLists, type Trap } from './match/lists.ts'
export { measure, type Measured, score } from './match/measure.ts'
export { CLIENT, partsOf, SALE, salesAndClients, STEPS_MAP, STEPS_TODAY, STEPS_ZONE, stepsByChance } from './join/steps.ts'
export { answersOfOne, inOneDatabase, type PairsOfMatches, pairsSeen } from './plan/one-database.ts'
export { type OddKind, oddQuestion, withOddValues } from './plan/odd.ts'
export { askThree, choice } from './plan/questions.ts'
export { dice, type Dice, NAMING_ACROSS, NAMING_OBJECTS, namingMap, pairedMap, pairsByChance, THREE_ACROSS, THREE_MAP, THREE_MOVED_MAP, THREE_OBJECTS, THREE_TODAY, threeSources, withMoves } from './plan/world.ts'
export { NUMBERS_TODAY, type NumberAnswer, type NumberAsked, NumbersByChance } from './numbers/by-chance.ts'
