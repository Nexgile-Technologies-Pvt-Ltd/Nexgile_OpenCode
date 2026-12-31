/** SHL-1: what the side menu and All tools decide without a page. What a person sees and presses is in `e2e/specs/specs-project-menu.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { SpecProjectListItem } from '@nexgile/platform-client'
import { ALLOWED, en } from '../../__tests__/fixtures'
import { FEATURE_TOOLS, MENU_GROUPS, menuPlaceOf, PLACES, placesFor, TOOL_GROUPS, type PlaceAccess, type PlaceId } from '../../components/project-places'
import { featureToolOf, placeOf } from '../../components/SpecsPageBoundary'
import { placesFound } from '../../pages/AllToolsPage'
import { matchSpecsRoute } from '../../paths'
import { letterOf } from '../letter-keys'
import { MAX_NEAR, MAX_PINS, nearOf, openedIn, pinsIn, pinsOf } from '../menu-choices'
import { menuGroups } from '../ProjectMenu'
import { projectsFound } from '../ProjectSwitcher'
import { atMostEvery } from '../use-menu-counts'

const project = { key: 'NEX', kind: 'project', myRole: 'owner', allowed: ALLOWED.owner, securityFindings: true } as unknown as PlaceAccess['project']
const everything = placesFor({ project, isOn: () => true, agentOff: false })
const ids = (places: readonly { id: PlaceId }[]) => places.map(place => place.id)

describe('the pinned tools', () => {
  test('are read in the order they were pinned; what is no tool, or stands there twice, is left out', () => {
    expect(pinsIn('["releases","scope","releases","specs","nonsense",3,null]')).toEqual(['releases', 'scope'])
    for (const nothing of [null, '', '{}', '"releases"', '["releases"', 'null', '7']) expect(pinsIn(nothing)).toEqual([])
  })

  test('are three at most, of those the person has: one they lost gives its place to the next', () => {
    const kept: PlaceId[] = ['demands', 'releases', 'scope', 'history']
    expect(MAX_PINS).toBe(3)
    // All tools says the number in words
    expect(en('specs.menu.tools.intro')).toContain('three')
    expect(en('specs.menu.tools.full')).toContain('Three')
    expect(pinsOf(kept, () => true)).toEqual(['demands', 'releases', 'scope'])
    expect(pinsOf(kept, id => id !== 'demands')).toEqual(['releases', 'scope', 'history'])
  })
})

type Shown = Array<[group: string, places: PlaceId[]]>

describe('the groups of the menu', () => {
  const shown = (pins: PlaceId[], current: PlaceId | null, seesFew = false, places = everything): Shown => menuGroups(places, pins, current, seesFew).map(group => [group.id, ids(group.places)])
  const EIGHT: Shown = [['plan', ['specs', 'design']], ['build', ['items', 'tests']], ['learn', ['feedback', 'knowledge']], ['agents', ['automations', 'skills']]]

  test('are the eight places in four groups, whatever is open in them', () => {
    expect(shown([], 'home')).toEqual(EIGHT)
    expect(shown([], null)).toEqual(EIGHT)
    expect(shown([], 'items')).toEqual(EIGHT)
  })

  test('then the pinned tools under the groups of All tools, and the tool that is or was open', () => {
    expect(shown(['history', 'releases'], 'home')).toEqual([...EIGHT, ['planning', ['releases']], ['history', ['history']]])
    expect(shown(['releases'], 'scope')).toEqual([...EIGHT, ['planning', ['releases', 'scope']]])
    expect(shown(['releases'], 'releases')).toEqual([...EIGHT, ['planning', ['releases']]])
  })

  test('a place that is switched off leaves its group, and an empty group leaves the menu', () => {
    const without = (...gone: PlaceId[]) => everything.filter(place => !gone.includes(place.id))
    expect(shown([], null, false, without('tests'))[1]).toEqual(['build', ['items']])
    expect(shown([], null, false, without('tests', 'items')).map(([id]) => id)).toEqual(['plan', 'learn', 'agents'])
  })

  test('a guest and somebody with a part have all their tools in it', () => {
    const guest = placesFor({ project: { ...project, guest: true } as PlaceAccess['project'], isOn: () => true, agentOff: false })
    expect(shown([], null, true, guest)).toEqual([['plan', ['specs', 'design']], ['build', ['items', 'tests']], ['learn', ['knowledge']], ['quality', ['openPoints']], ['history', ['ask']]])
  })
})

describe('All tools', () => {
  const find = (query: string) => ids(placesFound(everything, query, en))

  test('finds a tool by its new name, by its old one and by what people call it, with capitals, accents and spaces as they come', () => {
    expect(find('Demand lists')).toEqual(['demands'])
    expect(find('  dEMAND   lists ')).toEqual(['demands'])
    expect(find('Drift')).toEqual(['differences'])
    // WHL-6: the start over the whole product reads "from your code and documents"
    expect(find('Code and documents')).toEqual(['differences', 'wholeProduct'])
    expect(find('parity')).toEqual(['parity'])
    expect(find('chats')).toContain('ask')
    expect(find('zzz')).toEqual([])
  })

  test('finds every place by the word that stood on its tab, those of the menu too', () => {
    const lost = everything.filter(place => place.tab && !find(en(place.tab.words)).includes(place.id)).map(place => place.id)
    expect(lost).toEqual([])
    expect(find('work items')).toContain('items')
  })
})

describe('the place of a page', () => {
  const of = (rest: string) => menuPlaceOf(placeOf(matchSpecsRoute(rest)))

  test('is marked in the menu, for the pages under it too', () => {
    expect(of('NEX')).toBe('home')
    expect(of('NEX/requirements')).toBe('specs')
    expect(of('NEX/features')).toBe('specs')
    expect(of('NEX/product')).toBe('specs')
    expect(of('NEX/requirements-without-source')).toBe('specs')
    expect(['', '/requirements', '/tasks', '/impact'].map(page => of(`NEX/s/checkout${page}`))).toEqual(Array(4).fill('specs'))
    // as the tree beside it
    expect(of('NEX/s/checkout/design')).toBe('design')
    expect(of('NEX/items/NEX-1')).toBe('items')
    expect(of('NEX/tools')).toBe('tools')
    expect(of('NEX/settings/members')).toBe('settings')
    expect(of('NEX/settings/drift-checks')).toBe('settings')
    expect(of('NEX/differences')).toBe('differences')
    expect(of('NEX/differences/12')).toBe('differences')
    expect(of('NEX/parity')).toBe('parity')
    expect(['requirements', 'designs', 'tests'].map(list => of(`NEX/progress/${list}`))).toEqual(['specs', 'design', 'tests'])
    expect(of('new')).toBeNull()
    // WHL-6: who writes down the whole product did not open "What the old system does", which the menu would keep
    const inDepth = (rest: string) => menuPlaceOf(placeOf(matchSpecsRoute(rest), true))
    expect([of('NEX/recovery'), inDepth('NEX/recovery'), inDepth('NEX/old-system'), inDepth('NEX/parity')]).toEqual(['recovery', 'specs', 'recovery', 'parity'])
  })

  test('is one of the places, for the page that each place leads to', () => {
    for (const place of PLACES) {
      const route = matchSpecsRoute(place.path('acme-dev', project).replace('/o/acme-dev/specs/', '').replace(/\?.*$/, ''))
      const isTool = (FEATURE_TOOLS as readonly PlaceId[]).includes(place.id)
      // to compare two systems is a page of the organisation, without the project's menu
      if (place.id === 'compareSystems') expect([route.page, placeOf(route), featureToolOf(route)]).toEqual(['compareSystems', null, null])
      // WHL-6: the one start writes requirements, and is marked there
      else if (place.id === 'wholeProduct') expect([route.page, placeOf(route, true)]).toEqual(['recovery', 'specs'])
      // NXT-1: what is to be done in connected systems comes from the work, and is marked there
      else if (place.id === 'outsideActions') expect([route.page, placeOf(route)]).toEqual(['outsideActions', 'items'])
      else expect([place.id, isTool ? featureToolOf(route) : placeOf(route)]).toEqual([place.id, place.id])
      // EAS-1: without `specs.full_depth` those pages belong to the features, as before
      if (isTool && place.id !== 'compareSystems') expect(placeOf(route)).toBe('features')
    }
    expect([...MENU_GROUPS, ...TOOL_GROUPS].flatMap(group => group.places).filter(id => !PLACES.some(place => place.id === id))).toEqual([])
  })
})

describe('the letter of a key', () => {
  const key = (key: string, code: string, more: object = {}) => letterOf({ key, code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, isComposing: false, defaultPrevented: false, ...more })

  test('is what is written on it; on a keyboard of another script it is the letter in the same place', () => {
    expect(key('g', 'KeyG')).toBe('g')
    // Caps Lock
    expect(key('G', 'KeyG')).toBe('g')
    // Dvorak: the key in the place of U types G
    expect(key('g', 'KeyU')).toBe('g')
    expect(key('п', 'KeyG')).toBe('g')
    expect(key('ㅎ', 'KeyG')).toBe('g')
  })

  test('is none for a shortcut, a sign, a digit, and while a word is put together', () => {
    for (const more of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { isComposing: true }, { defaultPrevented: true }]) expect(key('g', 'KeyG', more)).toBeNull()
    for (const [sign, code] of [['1', 'Digit1'], ['?', 'Slash'], ['Enter', 'Enter'], [';', 'KeyG'], ['é', 'Digit2'], ['Dead', 'KeyG']] as const) expect(key(sign, code)).toBeNull()
  })
})

describe('the other projects', () => {
  const list = [{ id: '1', key: 'SHOP', name: 'Storefront checkout' }, { id: '2', key: 'CAF', name: 'Café à Paris' }, { id: '3', key: 'NEX', name: 'Nexgile' }] as unknown as SpecProjectListItem[]
  const find = (query: string) => projectsFound(list, query).map(p => p.key)

  test('are found by any words of their name or key', () => {
    expect(find('')).toEqual(['SHOP', 'CAF', 'NEX'])
    expect(find('check store')).toEqual(['SHOP'])
    expect(find('cafe')).toEqual(['CAF'])
    expect(find('nex')).toEqual(['NEX'])
    expect(find('shop paris')).toEqual([])
  })
})

describe('the numbers are read', () => {
  const EVERY = 30
  const reader = (takes: number) => {
    const at = { reads: 0, open: 0, mostOpen: 0 }
    const read = async () => {
      at.reads++
      at.mostOpen = Math.max(at.mostOpen, ++at.open)
      await Bun.sleep(takes)
      at.open--
    }
    return { at, ...atMostEvery(read, EVERY) }
  }

  test('at once, and then once for whatever was asked meanwhile, never two at a time', async () => {
    const { at, ask, stop } = reader(20)
    for (let i = 0; i < 50; i++) ask()
    expect(at.reads).toBe(1)
    await Bun.sleep(150)
    expect(at).toEqual({ reads: 2, open: 0, mostOpen: 1 })
    await Bun.sleep(100)
    // nobody asked again
    expect(at.reads).toBe(2)
    ask()
    expect(at.reads).toBe(3)
    stop()
  })

  test('not after the page is gone, and again after a read that failed', async () => {
    const gone = reader(5)
    gone.ask()
    gone.ask()
    gone.stop()
    await Bun.sleep(100)
    expect(gone.at.reads).toBe(1)

    let reads = 0
    const failing = atMostEvery(async () => {
      reads++
      throw new Error('no answer')
    }, EVERY)
    failing.ask()
    await Bun.sleep(80)
    failing.ask()
    await Bun.sleep(10)
    expect(reads).toBe(2)
    failing.stop()
  })
})
