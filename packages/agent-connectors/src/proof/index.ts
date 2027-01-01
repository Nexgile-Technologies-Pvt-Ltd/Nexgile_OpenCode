/** A check of a connection against a real account (RDY-3, docs/agents/check-a-connection.md): what a round is, what comes of it, and what our copy of a system answers. */
export { type Apart, apart, joined, readBack, type Shape, shapeOf, type Written, written } from './shape.ts'
export { type Checked, type CheckReport, type CheckState, countsOf, type Difference, DIFFERENCES, type LeftBehind, sayDifference, STATES, together, type Why, WHYS } from './results.ts'
export { type Act, type Ask, type Asks, type Here, type Input, type JsonLike, type Lack, lacks, type Look, missing, type PersonDoes, type Round, type StepHow, unlike } from './round.ts'
export { type Copy, type CopyRecord, copyOf, isKnown, Recorder, sayRecord, unlikeCopy } from './copy.ts'
export { Check, type CheckOptions, type Journal, type Made, type Said, versionOf, waitsFor } from './check.ts'
export type { Account, DoorNeeds, Doors, DoorsOf, Heard, Order, Outcome, OwnFile, Seen, StartOrder } from './doors.ts'
export { isSettled } from './settled.ts'
export { differencesOf, NO_ACCOUNT, reportText, sayDay, sayLength, sayMs, sayWhy, STATE_WORDS, testText } from './report.ts'
