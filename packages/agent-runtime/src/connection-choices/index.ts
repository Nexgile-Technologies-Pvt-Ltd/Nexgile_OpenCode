/** One agent, several accounts at the same system: the start of a run chooses (TOL-2, #2151). docs/agents/connection-choices.md is the page. */
export {
  byTitle, type Chooser, choicesOfStart, type ChoiceStart, type ChoicesToSee, choicesToSee, choose, chooseBelow, type Chosen, isSameChoice, keysOf, mayChoose, type NamedChoices, openChoices, problemsOfSaid, type RunConnections, type SaidChoice, saysWrong, usualFor, withChosen, type WrongChoice,
} from './choose.ts'
export { chooserOf } from './chooser.ts'
export { CHOICES_HEADER, choicesInHeader, NO_CHOICES_IN_HEADER } from './header.ts'
export { type Choice, CHOICES_KEY, choicesOf, type ChoicesOfConnection, choicesSchema, type ConnectionChoices, keyOfChoices, MOST_CHOICES, placeOfChoices } from './setting.ts'
