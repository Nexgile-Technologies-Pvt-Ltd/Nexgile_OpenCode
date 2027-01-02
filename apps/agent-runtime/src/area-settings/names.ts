/**
 * Which settings of an area a page of the Console may change (BAS-2, #1981), and which stand in the settings file alone. `many`: each has a name behind a
 * dot, such as `models.main`. What each one does is in kinds.ts; a new one has a line in both, and a row in docs/agents/area-settings.md.
 */
export const SETTINGS_OF_PAGES = {
  alerts: 'many',
  budgets: 'many',
  callMakers: 'one',
  channels: 'many',
  checks: 'one',
  confirmWithinDays: 'one',
  connectionChoices: 'many',
  connections: 'many',
  content: 'one',
  doorRequestsPerMinute: 'one',
  eventAddresses: 'many',
  fileDays: 'one',
  fileSizes: 'one',
  guards: 'many',
  improvesIn: 'one',
  linkPlaces: 'many',
  memoryServices: 'many',
  modelConnections: 'many',
  modelFacts: 'many',
  models: 'many',
  observationDays: 'one',
  outsidePlaces: 'many',
  pageOwners: 'one',
  pageReading: 'one',
  pageServices: 'many',
  parts: 'many',
  quality: 'many',
  qualityRounds: 'one',
  reports: 'many',
  runQuestions: 'one',
  schedules: 'many',
  secrets: 'many',
  takeBackSeconds: 'one',
  tellsSources: 'one',
  tellsUse: 'one',
  tellsWhoChanged: 'one',
  testsFromCases: 'one',
  translations: 'one',
  usage: 'one',
  work: 'one',
  workingTime: 'one',
  nightRest: 'one',
  telephones: 'one',
  testsReach: 'one',
  filePasswords: 'one',
  writing: 'one',
} as const satisfies Record<string, 'one' | 'many'>
export type SettingOfPages = keyof typeof SETTINGS_OF_PAGES

/** What gives rights, reads secrets, names a place on the machine or decides what of this program is there at all. */
export const SETTINGS_OF_THE_FILE = ['connectionHosts', 'connectionsLeftOut', 'conversations', 'documentsFolder', 'events', 'features', 'files', 'forTests', 'hashKeys', 'locked', 'mcpServers', 'memory', 'modelLabels', 'name', 'outside', 'recordDays', 'releasesFolder', 'replyTo', 'roles', 'secretPlaces', 'timeZone', 'twoPeople'] as const

/** `content`, `models` for all of them, or `models.main`. */
export function isSettingName(name: string): boolean {
  const [id, ...key] = name.split('.')
  if (!Object.hasOwn(SETTINGS_OF_PAGES, id!)) return false
  return key.length === 0 || (key.length === 1 && key[0] !== '' && SETTINGS_OF_PAGES[id as SettingOfPages] === 'many')
}

/** Whether a list such as `locked` has this name, or all of its kind. */
export const hasName = (list: readonly string[], name: string): boolean => list.includes(name) || list.includes(name.split('.')[0]!)
