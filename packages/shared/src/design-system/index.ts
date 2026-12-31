/**
 * Design systems (ART-32, #265): ported from the Coding Agent's
 * `src/services/design-system/` (AR-10, feat/artifacts ad19fd5). Node-only:
 * the lookup reads the project, the person's default and the machine's.
 * Renderer code imports `@nexgile/shared/design-system/browser`.
 */
export * from "./types"
export * from "./collect"
export * from "./extract"
export * from "./format"
export * from "./locations"
export * from "./lookup"
export * from "./build"
export * from "./prompt"
export * from "./artifact-theme"
export * from "./off-system"
export * from "./settings-view"
export { readThemeVariables } from "./cssVariables"
export { readJsObjects, type JsValue } from "./jsObject"
