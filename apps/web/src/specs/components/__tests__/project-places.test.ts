/**
 * SHL-1: one list says which places of a project a person has. Until 28 December 2026 they were a line of tabs, built in
 * `ProjectFrame.tsx` with its rights and switches; that code is kept here, so that nobody loses a place or gets one they had no right to:
 * both lists are compared for every role, every kind of access and every switch.
 */
import { describe, expect, test } from 'bun:test'
import { FLAG_KEYS, SPECS_ROLES, type FlagKey } from '@nexgile/platform-client'
import { ALLOWED, en } from '../../__tests__/fixtures'
import { GUEST_PAGES, PART_PAGES_IN_DEPTH } from '../../areas/places'
import * as paths from '../../paths'
import { seesLess, visibleSettingsTabs } from '../../permissions'
import { FEATURE_TOOLS, groupsOf, MENU_GROUPS, menuPlaceOf, PLACES, placesFor, REQUIREMENT_PLACES, TOOL_GROUPS, type PlaceAccess, type PlaceId } from '../project-places'

type Project = PlaceAccess['project']
/** Tens of thousands of lists are compared: each word is looked up once. */
const known = new Map<string, string>()
const words = (key: string) => known.get(key) ?? known.set(key, en(key)).get(key)!
const ORG = 'acme-dev'

const PART_TABS = new Set(['specs', 'items', 'tests', 'features', 'knowledge', 'ask'])
const GUEST_TABS = new Set([...PART_TABS, 'product', 'design', 'openPoints'])

/** Everything in them is an agent's work: an organisation that uses no AI has none of the three (Settings > AI). */
const OF_AGENTS = new Set(['skills', 'ask', 'automations'])

/** The tabs as they were built before there was a list of places. */
function tabsBefore(at: PlaceAccess) {
  return at.isOn('cloud.ai') ? everyTabBefore(at) : everyTabBefore(at).filter(({ id }) => !OF_AGENTS.has(id))
}

function everyTabBefore({ project, isOn, agentOff }: PlaceAccess): Array<{ id: string; label: string; href: string }> {
  const orgSlug = ORG
  const firstTab = visibleSettingsTabs(project)[0] ?? 'members'
  const toCheckOn = isOn('specs.requirement_sources') && (isOn('specs.source_changes') || isOn('specs.rule_evidence'))
  const questionsOn = isOn('specs.question_sets') && project.allowed.includes('document.edit')
  const tab = (id: string, href: string, key = `specs.project.tabs.${id}`) => ({ id, label: words(key), href })
  const all = [
    ...(project.kind === 'programme' && isOn('specs.programmes') ? [tab('programme', paths.programmePath(orgSlug, project.key), 'specs.programmes.page.projects')] : []),
    tab('specs', paths.requirementsPath(orgSlug, project.key)),
    tab('items', paths.workItemsPath(orgSlug, project.key)),
    tab('knowledge', paths.knowledgePath(orgSlug, project.key)),
    ...(isOn('specs.tests') ? [tab('tests', paths.testsPath(orgSlug, project.key))] : []),
    tab('feedback', paths.feedbackPath(orgSlug, project.key)),
    tab('product', paths.productPath(orgSlug, project.key)),
    tab('features', paths.featuresPath(orgSlug, project.key)),
    tab('design', paths.designPath(orgSlug, project.key)),
    tab('skills', paths.skillsPath(orgSlug, project.key)),
    tab('ask', paths.askPath(orgSlug, project.key)),
    tab('automations', paths.automationsPath(orgSlug, project.key)),
    ...(project.securityFindings ? [tab('security', paths.securityFindingsPath(orgSlug, project.key))] : []),
    ...(isOn('specs.open_points') ? [tab('openPoints', paths.openPointsPath(orgSlug, project.key))] : []),
    ...(questionsOn ? [tab('questionSets', paths.questionSetsPath(orgSlug, project.key))] : []),
    ...(isOn('specs.missing_topics') ? [tab('topics', paths.topicsPath(orgSlug, project.key))] : []),
    ...(toCheckOn ? [tab('sourcesToCheck', paths.sourcesToCheckPath(orgSlug, project.key))] : []),
    ...(isOn('specs.demands') ? [tab('demands', paths.demandsPath(orgSlug, project.key))] : []),
    ...(isOn('specs.scope') ? [tab('scope', paths.scopePath(orgSlug, project.key))] : []),
    ...(isOn('specs.releases') ? [tab('releases', paths.releasesPath(orgSlug, project.key))] : []),
    ...(isOn('specs.change_requests') ? [tab('changes', paths.changesPath(orgSlug, project.key))] : []),
    tab('history', paths.projectHistoryPath(orgSlug, project.key)),
    tab('settings', paths.projectSettingsPath(orgSlug, project.key, firstTab)),
  ]
  // DGN-4: with a role on a part they have the map too, on which only the parts of their own features have a name
  const shown = project.guest ? GUEST_TABS : isOn('specs.full_depth') ? new Set([...PART_TABS, 'design']) : PART_TABS
  return seesLess(project) ? all.filter(t => shown.has(t.id) && !(agentOff && t.id === 'ask')) : all
}

const tabsNow = (at: PlaceAccess) =>
  placesFor(at).flatMap(({ id, tab, path }) => (tab ? [{ id: id as string, label: words(tab.words), href: path(ORG, at.project) }] : []))

const ACCESS = {
  whole: {},
  part: { areas: [{ documentId: '00000000-0000-4000-8000-000000000701', title: 'Shipping' }] },
  'part without a feature': { areas: [] },
  guest: { guest: true },
} as unknown as Record<string, Partial<Project>>

/** Everything on, everything off, each switch off alone, and each on alone. */
const SWITCHES: ReadonlyArray<[string, (flag: FlagKey) => boolean]> = [
  ['all on', () => true],
  ['all off', () => false],
  ...FLAG_KEYS.map(key => [`${key} off`, (flag: FlagKey) => flag !== key] as [string, (flag: FlagKey) => boolean]),
  ...FLAG_KEYS.map(key => [`only ${key} on`, (flag: FlagKey) => flag === key] as [string, (flag: FlagKey) => boolean]),
]

function* everybody(): Generator<{ who: string; at: PlaceAccess }> {
  for (const role of SPECS_ROLES)
    for (const [access, parts] of Object.entries(ACCESS))
      for (const kind of ['project', 'programme'] as const)
        for (const security of [true, false])
          for (const agentOff of [false, true])
            for (const [switches, isOn] of SWITCHES) {
              const project = { key: 'NEX', kind, myRole: role, allowed: ALLOWED[role], ...(security ? { securityFindings: true as const } : {}), ...parts } as Project
              yield { who: `${role}, ${access}, ${kind}, findings ${security}, agent off ${agentOff}, ${switches}`, at: { project, isOn, agentOff } }
            }
}

const inMenuOrTools = new Set<PlaceId>([...MENU_GROUPS, ...TOOL_GROUPS].flatMap(group => group.places))

describe('the places of a project', () => {
  test('are those that were tabs, for every role, access and switch', () => {
    let compared = 0
    const differs: string[] = []
    for (const { who, at } of everybody()) {
      compared++
      if (JSON.stringify(tabsNow(at)) !== JSON.stringify(tabsBefore(at))) differs.push(who)
    }
    expect(differs).toEqual([])
    expect(compared).toBe(SPECS_ROLES.length * 4 * 2 * 2 * 2 * (2 + 2 * FLAG_KEYS.length))
  })

  test('nobody loses one in the menu: each tab stands in it, in All tools, or behind Requirements', () => {
    const lost: string[] = []
    for (const { who, at } of everybody()) {
      const places = placesFor(at)
      const reached = new Set<PlaceId>(['home', 'programme', 'settings', ...REQUIREMENT_PLACES, ...groupsOf([...MENU_GROUPS, ...TOOL_GROUPS], places).flatMap(group => group.places.map(p => p.id))])
      for (const { id } of tabsBefore(at)) if (!reached.has(id as PlaceId)) lost.push(`${id}: ${who}`)
    }
    expect(lost).toEqual([])
  })

  test('of an organisation that uses no AI: what people do is there, and no group of agents', () => {
    const at = (usesAi: boolean): PlaceAccess => ({ project: { key: 'NEX', myRole: 'owner', allowed: ALLOWED.owner } as Project, isOn: flag => usesAi || flag !== 'cloud.ai', agentOff: !usesAi })
    const [before, now] = [placesFor(at(true)), placesFor(at(false))]
    expect(before.filter(place => !now.includes(place)).map(place => place.id)).toEqual(['skills', 'ask', 'automations', 'wholeProduct'])
    expect(groupsOf(MENU_GROUPS, now).map(group => group.id)).toEqual(['plan', 'build', 'learn'])
  })

  test('that are new are for people with the whole project, behind the switch of their page', () => {
    const editor = (flags: readonly FlagKey[], parts: Partial<Project> = {}) =>
      placesFor({ project: { key: 'NEX', kind: 'project', myRole: 'editor', allowed: ALLOWED.editor, ...parts } as Project, isOn: flag => flags.includes(flag), agentOff: false }).map(p => p.id)
    const news: PlaceId[] = ['home', 'tools', 'differences', 'recovery', 'results', 'parity']
    expect(news.filter(id => PLACES.find(p => p.id === id)!.tab)).toEqual([])
    expect(editor([]).filter(id => news.includes(id))).toEqual(['home', 'tools', 'results'])
    expect(editor(['specs.drift_differences', 'specs.recovery_runs', 'specs.parity']).filter(id => news.includes(id))).toEqual(news)
    // the page of the old system has the sorting of its code and the runs that write its rules: one of the two is enough
    expect(editor(['specs.code_sorts']).filter(id => news.includes(id))).toEqual(['home', 'tools', 'recovery', 'results'])
    // the results are those of its projects
    expect(editor([], { kind: 'programme' }).filter(id => news.includes(id))).toEqual(['home', 'tools'])
    for (const access of ['part', 'guest']) expect(editor([...FLAG_KEYS], ACCESS[access]).filter(id => news.includes(id))).toEqual(['home'])
  })

  test('SOU-5: why the rules are as they are is a tool of everybody who reads the whole project, while `specs.full_depth` is on', () => {
    const has = (role: (typeof SPECS_ROLES)[number], flags: FlagKey[], parts: Partial<Project> = {}) =>
      placesFor({ project: { key: 'NEX', kind: 'project', myRole: role, allowed: ALLOWED[role], ...parts } as Project, isOn: (flag) => flags.includes(flag), agentOff: false }).some(({ id }) => id === 'ruleReasons')
    for (const role of SPECS_ROLES) expect([has(role, ['specs.full_depth']), has(role, [])]).toEqual([true, false])
    for (const access of ['part', 'part without a feature', 'guest']) expect(has('viewer', ['specs.full_depth'], ACCESS[access])).toBe(false)
  })

  test('NXT-1: the lists of what to do in other systems are a tool of everybody who reads the whole project, while their switch is on', () => {
    const has = (role: (typeof SPECS_ROLES)[number], flags: FlagKey[], parts: Partial<Project> = {}) =>
      placesFor({ project: { key: 'NEX', kind: 'project', myRole: role, allowed: ALLOWED[role], ...parts } as Project, isOn: (flag) => flags.includes(flag), agentOff: false }).some(({ id }) => id === 'outsideActions')
    for (const role of SPECS_ROLES) expect([has(role, ['specs.outside_actions']), has(role, ['specs.full_depth'])]).toEqual([true, false])
    for (const access of ['part', 'part without a feature', 'guest']) expect(has('viewer', ['specs.outside_actions'], ACCESS[access])).toBe(false)
  })

  test('EAS-1: with `specs.full_depth` each page that was a tile below the features is a tool, for everybody who had the tile; without it none is', () => {
    const TILES: Record<(typeof FEATURE_TOOLS)[number], [FlagKey, (project: Project) => boolean]> = {
      cutover: ['specs.cutover', () => true], merge: ['specs.product_merge', () => true], places: ['specs.places', () => true], measurements: ['specs.measurements', () => true],
      sharedRequirements: ['specs.shared_requirements', () => true], lostPrograms: ['specs.lost_programs', () => true], upgrades: ['specs.platform_upgrades', () => true], whatChanged: ['specs.feature_rechecks', () => true],
      forks: ['specs.product_forks', () => true], compareSystems: ['specs.compare_systems', () => true],
      ruleChecks: ['specs.rule_checks', (p) => p.allowed.includes('document.suggest')], ruleCheckProgress: ['specs.rule_checks', (p) => p.allowed.includes('document.edit')],
    }
    const wrong: string[] = []
    for (const { who, at } of everybody()) {
      const now = placesFor(at).map(({ id }) => id).filter((id) => (FEATURE_TOOLS as readonly PlaceId[]).includes(id))
      const had = seesLess(at.project) || !at.isOn('specs.full_depth') ? [] : FEATURE_TOOLS.filter((id) => at.isOn(TILES[id][0]) && TILES[id][1](at.project))
      if (JSON.stringify([...now].sort()) !== JSON.stringify([...had].sort())) wrong.push(who)
    }
    expect(wrong).toEqual([])
    // the thirteenth, old and new compared, was a tool before
    expect(FEATURE_TOOLS).toHaveLength(12)
    const tools = TOOL_GROUPS.flatMap((group) => group.places)
    expect([...FEATURE_TOOLS, 'parity' as const].filter((id) => !tools.includes(id))).toEqual([])
  })

  test('#2544: once the system is switched off, what people answered stays in the menu for whoever wrote in the project, and for nobody else', () => {
    const has = (readsRecords?: true) => {
      const project = { key: 'NEX', kind: 'project', myRole: 'viewer', allowed: ALLOWED.viewer, ...(readsRecords && { readsRecords }) } as unknown as Project
      const ids = placesFor({ project, isOn: () => true, agentOff: false }).map(({ id }) => id)
      return (['questionSets', 'ruleCheckProgress', 'ruleChecks'] as const).filter((id) => ids.includes(id))
    }
    expect([has(true), has()]).toEqual([['questionSets', 'ruleCheckProgress'], []])
  })

  test('have one entry each, and stand in one group at most', () => {
    const ids = PLACES.map(place => place.id)
    expect(new Set(ids).size).toBe(ids.length)
    const grouped = [...MENU_GROUPS, ...TOOL_GROUPS].flatMap(group => group.places)
    expect(new Set(grouped).size).toBe(grouped.length)
    // the ones without a group have their own place in the menu, or stand behind Requirements
    expect(ids.filter(id => !inMenuOrTools.has(id))).toEqual(['home', 'programme', 'product', 'features', 'settings', 'tools'])
    expect(MENU_GROUPS.flatMap(group => group.places)).toHaveLength(8)
  })

  test('have words, a line that says what each tool is for, and one letter each for the places of the menu', () => {
    const keys = PLACES.flatMap(({ name, says, also, tab }) => [name, says, also, tab?.words]).concat([...MENU_GROUPS, ...TOOL_GROUPS].map(group => group.name)).filter(key => key !== undefined)
    expect(keys.filter(key => words(key) === key)).toEqual([])
    const tools = TOOL_GROUPS.flatMap(group => group.places)
    expect(PLACES.filter(place => tools.includes(place.id) && !place.says).map(p => p.id)).toEqual([])
    const letters = PLACES.flatMap(place => (place.letter ? [place.letter] : []))
    expect(new Set(letters).size).toBe(letters.length)
    expect(PLACES.filter(place => place.letter).map(p => p.id).sort()).toEqual((['home', ...MENU_GROUPS.flatMap(group => group.places)] as PlaceId[]).sort())
  })

  test('lead to an address that exists, which opens for somebody with a part of the project only', () => {
    for (const { at, who } of everybody()) {
      if (!who.endsWith(', all on')) continue
      const pages = at.project.guest ? GUEST_PAGES : at.project.areas ? PART_PAGES_IN_DEPTH : null
      for (const place of placesFor(at)) {
        const href = place.path(ORG, at.project)
        const { page } = paths.matchSpecsRoute(href.replace(`/o/${ORG}/specs/`, '').replace(/\?.*$/, ''))
        expect({ who, href, page, opens: page !== 'notFound' && (pages === null || pages.has(page)) }).toEqual({ who, href, page, opens: true })
      }
    }
  })

  test('the features and the product documents are in Requirements', () => {
    expect((['specs', 'features', 'product', 'items', 'home', 'releases', null] as const).map(menuPlaceOf)).toEqual(['specs', 'specs', 'specs', 'items', 'home', 'releases', null])
  })
})
