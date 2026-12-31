/** The web as a connection (CNX-10, docs/agents/web.md). */
export { browserInBox, type BrowserBoxes } from './box-browser.ts'
export type { Browsed, BrowseAsked, BrowserStep, Control, WebBrowser } from './browser.ts'
export { createWebConnector, type WebConnectorOptions } from './connector.ts'
export { filesOfMirror, type Mirror, type SearchName, SEARCHES, USUAL_PLACE, USUALLY_HIDDEN, type WebSettings, WebSettingsSchema, webSettingsProblem } from './settings.ts'
export { browserSitesOf, type SearchOfConnection, searchOfConnection } from './searches.ts'
export { type AllowedSites, allowedSites } from './sites.ts'
