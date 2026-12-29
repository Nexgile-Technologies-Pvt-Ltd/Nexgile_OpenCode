/** Flows and agents of other packages (FLW-5, docs/agents/other-packages.md): which releases are taken, and whether they fit. */
export { ASKED_STEP, askedAgentOf, askedWorkflowId, withAsked } from './asked.ts'
export { allOffersOf, type CalledKind, CALLED_KINDS, calledName, callsFrom, levelsOf, mayChange, misfitOf, misfitOfOffer, type Misfit, MISFIT_CODES, offerOf, offersFor, offersTo, type OtherCall, otherCalls, type OtherPackage, type PackageOffer, usedBy } from './calls.ts'
export { compareReleases, firstOf, isInRange, rangeFrom } from './ranges.ts'
export { type Extra, whyNotTaken } from './shapes.ts'
