/**
 * A sentence that says who does something sends the reader to that person. So the role it names has to be one that may do it (`src/api/routes.ts`), and it has
 * the same name everywhere: on the overview of the area (`role.operator`), and in each sentence, also in German.
 */
import { expect, test } from 'bun:test'
import { API_ROUTES, type RouteId } from '../../api/routes.ts'
import de from '../locales/de.json' with { type: 'json' }
import en from '../locales/en.json' with { type: 'json' }

type Role = 'administrator' | 'operator' | 'builder' | 'auditor' | 'approver'
const TEXTS = Object.entries(en) as Array<[keyof typeof en, string]>
const GERMAN = de as Record<string, string>

/** Somebody who administers another system, such as a database, has no role here. */
const ofOthers = (text: string): string => text.replace(/administrators? of (?:\{\{system\}\}|your company|Microsoft Entra|the database)|Confluence administrator|password of an administrator/gi, '')

/** How a German text names each role: by its name, or by what its people are. */
const IN_GERMAN: Record<Role, RegExp> = {
  administrator: /Administrat|Verwaltung|verwaltet/,
  operator: /Betrieb/,
  builder: /Entwicklung/,
  auditor: /Prüfung|Prüfer/,
  approver: /Freigabe/,
}
/** Names that a reader finds nowhere else. */
const NO_ROLE_IN_GERMAN = /\b(?:administrator|builder|operator|auditor|approver|Operator(?:en|s)?|Bearbeiter|Betreuer|Betreiber|Entwickler|Auditor(?:en)?|Genehmiger|Rolle Administration)\b/

test('a German sentence names the role that the English one names, and by the name that it has here', () => {
  const wrong: string[] = []
  let count = 0
  for (const [key, text] of TEXTS) {
    for (const role of Object.keys(IN_GERMAN) as Role[]) {
      if (!new RegExp(`\\b${role}s?\\b`, 'i').test(ofOthers(text))) continue
      count++
      if (!IN_GERMAN[role].test(GERMAN[key]!)) wrong.push(`${key}: ${role} is not in “${GERMAN[key]}”`)
      if (NO_ROLE_IN_GERMAN.test(GERMAN[key]!)) wrong.push(`${key}: another name for a role in “${GERMAN[key]}”`)
    }
  }
  expect(wrong).toEqual([])
  expect(count).toBeGreaterThan(300)
})

/** What a sentence says that somebody does, and the route that does it. The first one counts. */
const DOES: ReadonlyArray<readonly [says: RegExp, route: RouteId]> = [
  [/the role “/, 'people.give_role'],
  [/\binstall(?:s|ed)?\b/, 'releases.install'],
  [/\bactivates?\b/, 'releases.activate'],
  [/\bretires?\b/, 'releases.retire'],
  [/\bdelete some\b/, 'files.delete'],
  [/page “?Runs\b/, 'quality_rounds.start'],
  [/“New parts”/, 'new_parts.turn'],
  [/“Secrets”|\bsecrets?\b/, 'secrets.make'],
  [/“Models”|\bprovider\b/, 'models.save_connection'],
  [/“Connections”|\bconnects?\b|sets? (?:one|it) up/, 'connections.save'],
  [/“Channels”|\bchannel\b/, 'channels.save'],
  [/“People outside”/, 'outside_rules.allow_domain'],
  [/“For programs”/, 'webhooks.allow_host'],
  [/“Sealed box”/, 'settings.set'],
  [/gives? more|allows? more/, 'budgets.give'],
  [/\bkeys?\b/, 'access_keys.create'],
  [/\bschedule\b/, 'settings.set'],
  [/makes the first one$/, 'knowledge_bases.make'],
  [/look at the tests here/, 'case_sets.make'],
]
const NAMED = /\b(?:an?|only an?) (administrator|operator|builder|auditor|approver)(?:,? an? (administrator|operator|builder|auditor))?(?: or an? (administrator|operator|builder|auditor))?(?: of (?:this|the) area)?(?= (?!who\b|has to agree)[a-z])/gi

/** Each sentence with somebody who does something: the roles it names, and the route when the list above knows it. */
function saidIn(text: string): Array<{ sentence: string; roles: Role[]; route: RouteId | undefined }> {
  return ofOthers(text).split(/(?<=[.:;])\s+/).flatMap((sentence) => {
    const roles = [...sentence.matchAll(NAMED)].flatMap(([, ...names]) => names.filter((name) => name !== undefined).map((name) => name.toLowerCase() as Role))
    return roles.length === 0 ? [] : [{ sentence, roles: [...new Set(roles)], route: DOES.find(([says]) => says.test(sentence.replace(/[.:;]$/, '')))?.[1] }]
  })
}

test('whoever a sentence sends the reader to may do what it says', () => {
  const wrong: string[] = []
  let count = 0
  for (const [key, text] of TEXTS) {
    for (const { sentence, roles, route } of saidIn(text)) {
      if (!route) continue
      count++
      const may = API_ROUTES[route].roles
      for (const role of roles) if (may !== null && !may.includes(role)) wrong.push(`${key}: “${sentence}” ${route} is for ${may.join(', ')}`)
    }
  }
  expect(wrong).toEqual([])
  // the list above still says what most of them are about
  expect(count).toBeGreaterThan(50)
})

test('a sentence that sends people to the wrong one is found', () => {
  const [one] = saidIn('Nothing is here. An administrator installs and activates one under “Releases”.')
  expect(one).toMatchObject({ roles: ['administrator'], route: 'releases.install' })
  expect(API_ROUTES[one!.route!].roles).not.toContain('administrator')
  expect(NO_ROLE_IN_GERMAN.test('Ein Operator dieses Bereichs installiert sie.')).toBe(true)
})
