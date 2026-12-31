/** Places outside of this network in which code and browsers of agents can run, with an account of the customer (APP-4, #2149). docs/agents/outside-places.md is the guide. */
export { PLACE_TROUBLES, PlaceProblem, type PlaceTrouble } from './ask.ts'
export { type CodePlace, OutsidePlaces, type OutsidePlacesOptions, USUAL_LIMITS } from './desk.ts'
export { E2bApi, type TemplateBuild } from './e2b/api.ts'
export { BOX_FILES, type BoxFiles, TEMPLATE_BASE, TEMPLATE_NODE, templateCommands, templateDockerfile, templateSteps } from './e2b/template.ts'
export { isPlaceName, OUTSIDE_PLACES, PLACE_NAMES, PLACE_USES, type PlaceName, type PlaceUse } from './kinds.ts'
export { addressOfPlace, type AnyPlaceSettings, BROWSER_REGIONS, type BrowserbaseSettings, type BrowserRegion, type E2bSettings, keyOfPlace, PLACE_SCHEMAS, type PlaceSettings } from './settings.ts'
export { OutsideSessions, type OutsideSessionsOptions } from './sessions.ts'
