/**
 * The lists and pickers that the page looks through by itself find what somebody types on any keyboard (#2512): a word without its accent, two words in
 * another order, and what they found before: a part of a word, a key, a sign. `one-search.test.ts` sees to it that none of them looks in a way of its own.
 */
import { describe, expect, test } from 'bun:test'
import { foundHomes } from '../cloud/chat-programs/workstreams-model'
import { withWords } from '../guest/tree'
import { matches as matchesRole } from '../roles/model'
import { matches as matchesRuleSet } from '../rule-sets/model'
import { isMatch } from '../settings/pages/automatic-review/review-model'
import { matchesMachine } from '../settings/pages/machines-model'
import { matchesPool } from '../settings/pages/pools-model'
import { found as foundSystems } from '../settings/pages/private-network-model'
import { matchRank } from '../specs/agent/chat/skill-menu'
import { shownRoutes } from '../specs/api-callers/model'
import { filterRoutes } from '../specs/contracts/model'
import { searchRules } from '../specs/feature-rules/RuleChangesPanel'
import { titleMatches } from '../specs/features/tree-model'
import { matchesGoal } from '../specs/goals/model'
import { matching as placesWith } from '../specs/knowledge/choose-model'
import { matchingPages } from '../specs/knowledge/meeting/model'
import { areasFound } from '../specs/old-system-files/model'
import { projectsToAdd } from '../specs/programmes/model'
import { filterGroups } from '../specs/releases/model'
import { shownTerms } from '../specs/terms/terms-model'

/** Each list with one row that is called `name`: whether the row is there for what was typed. */
const LISTS: Readonly<Record<string, (name: string, typed: string) => boolean>> = {
  'the parts of a release': (name, typed) => filterGroups([{ id: 'g', title: 'Billing', labelKey: null, spec: null, documents: [{ depth: 0, document: { id: 'd', title: name, name: 'design' } }] }] as never, typed).length > 0,
  'the areas of an old system': (name, typed) => areasFound([{ title: name }], typed).length > 0,
  'features': (name, typed) => titleMatches(name, typed),
  'goals': (name, typed) => matchesGoal({ number: 3, words: name }, typed),
  'rules of features': (name, typed) => searchRules([{ featureId: 'f', title: 'Cart', rules: [{ id: 'r', ref: 'CHK-3', text: name }] }] as never, typed).features.length > 0,
  'words of a project': (name, typed) => shownTerms([{ id: 't', scope: 'project', state: 'agreed', term: 'Order', meaning: name, codeName: null, allowed: [], avoid: [] }] as never, typed).length > 0,
  'routes of a contract': (name, typed) => filterRoutes([{ id: 'GET /orders', summary: name, tag: null, requirements: [] }] as never, typed).length > 0,
  'routes and their callers': (name, typed) => shownRoutes([{ method: 'GET', path: `/${name}`, calls: [], callers: [], quietMonths: null, isGone: false, requirements: [], summary: null }] as never, 'all', typed).length > 0,
  'places of a wiki': (name, typed) => placesWith([{ id: 'SHOP', name }] as never, typed).length > 0,
  'pages for a meeting': (name, typed) => matchingPages([{ documentId: 'd', title: name, folder: ['Shop'] }], typed).length > 0,
  'projects of a programme': (name, typed) => projectsToAdd([{ id: 'p', key: 'SHOP', name }] as never, [], typed).length > 0,
  'skills in the chat': (name, typed) => matchRank({ name: 'order-check', title: name }, typed) !== null,
  'what a guest may read': (name, typed) => withWords([{ id: 'g', title: name, kind: 'feature', documents: [], below: [] }], typed).length > 0,
  'roles': (name, typed) => matchesRole(name, typed),
  'sets of rules': (name, typed) => matchesRuleSet({ name, description: '', places: { first: [] } } as never, typed),
  'workstreams': (name, typed) => foundHomes([{ workstream: { name }, room: { name: null }, title: null, workspace: { name: 'Shop' }, owner: null }] as never, typed).length > 0,
  'repositories with a review': (name, typed) => isMatch({ fullName: name }, typed),
  'machines': (name, typed) => matchesMachine({ name, labels: [], system: 'linux', systemVersion: '12', facts: null } as never, typed),
  'pools': (name, typed) => matchesPool({ name, repositories: [], people: [] }, typed),
  'private systems': (name, typed) => foundSystems([{ id: 's', name }], typed).length > 0,
}

describe.each(Object.entries(LISTS))('%s', (_, has) => {
  test('a word without its accent, and signs of another keyboard', () => {
    for (const [name, typed] of [['Größe der Bestellung', 'grosse'], ['Søren', 'soren'], ['Café', 'cafe\u0301'], ['O’Connor', 'oconnor'], ['O’Connor', "o'connor"], ['10–20 Tage', '10-20'], ['Réclamation', 'RECLAMATION']] as const) {
      expect([name, typed, has(name, typed)]).toEqual([name, typed, true])
    }
  })
  test('two words in any order, a part of a word, and a sign as it is', () => {
    for (const typed of ['order late', 'late order', 'rde', '  late ', '100%', 'a_b', '']) expect([typed, has('Late order 100% a_b', typed)]).toEqual([typed, true])
  })
  test('nothing for a word that is not there', () => {
    for (const typed of ['late zebra', 'grüße', '%%', 'xyz']) expect([typed, has('Late order 100% a_b', typed)]).toEqual([typed, false])
  })
})
