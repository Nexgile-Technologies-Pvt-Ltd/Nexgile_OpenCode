/** DGN: what stands beside the map: the pages about the whole system, and the place for the design of a feature that nobody designed yet. */
import { describe, expect, test } from 'bun:test'
import type { DesignMap, DesignMapDocument, FeatureOfDesigns, MapAbout } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { PlaceWordContext, type PlaceWord } from '../../help/place-word'
import { AboutDesigns } from '../AboutLists'
import { FeatureTray } from '../FeatureTray'
import { MapBar } from '../MapBar'
import { MapTree } from '../MapTree'
import { SHOP } from './a-system'

const at = { orgSlug: 'acme', projectKey: 'SHOP' }
const OVERVIEW: DesignMapDocument = { id: 'd1', title: 'System <overview>', name: 'system-overview', spec: null, scope: 'overview' }
const place: FeatureOfDesigns = { featureId: 'f1', title: 'Winter cover', name: 'winter-cover', level: 1, isPlace: true }
const tree = (more: Partial<DesignMap>) => render(<MapTree at={at} system={{ ...SHOP, documents: [OVERVIEW], ...more }} current={null} isWhole hrefOf={() => '/map'} onBox={() => {}} />)

describe('the tree beside the map', () => {
  test('has the overview below the whole system, one step in, where every feature has its place', () => {
    const html = tree({ byFeature: [place] })
    expect(html).toMatch(/data-map-tree-whole=""[\s\S]*<a href="\/o\/acme\/specs\/SHOP\/design\/system-overview"[^>]*data-map-tree-document="d1"[\s\S]*data-map-tree-group="runs"/)
    expect(html).toContain('System &lt;overview&gt;')
    expect(html.match(/--level:1/g)).toHaveLength(1)
    expect(tree({ byFeature: [], documents: [] })).not.toContain('data-map-tree-document')
  })
  test('is as before where the features have none', () => {
    expect(tree({})).not.toContain('system-overview')
  })
})

test('the hint of a feature that nothing places says its name and then what is open, also when the name is written from right to left', () => {
  const of = (title: string) => render(<FeatureTray features={[{ id: 'f1', name: 'f1', title, parentId: null, flags: 3, work: 'not_built', hasTests: false, code: 0, boxes: [], said: null, lost: [], version: 1 }]} look={null} onLook={() => {}} onGrab={null} />)
  expect(of('Gift cards')).toContain('title="Gift cards: 3 flags')
  expect(of('سلة')).toContain('title="\u2068سلة\u2069: 3 flags')
})

describe('the designs of a feature on the map', () => {
  const about = { designs: [] as DesignMapDocument[] } as MapAbout
  test('nobody wrote one: the place where it will be, with its page one press away', () => {
    const html = render(<AboutDesigns about={about} at={at} place={{ name: 'winter-cover', title: 'Winter cover' }} />)
    expect(html).toMatch(/<a href="\/o\/acme\/specs\/SHOP\/design\/winter-cover"/)
    expect(textOf(html)).toContain('Not written yet')
    expect(textOf(html)).not.toContain('No design is connected yet.')
  })
  test('without a place it is said that there is none, and one that is written stands there', () => {
    expect(textOf(render(<AboutDesigns about={about} at={at} />))).toContain('No design is connected yet.')
    const html = render(<AboutDesigns about={{ ...about, designs: [OVERVIEW] }} at={at} place={null} />)
    expect(html).toContain('data-about-count="1"')
    expect(html).not.toContain('data-about-design-place')
  })
})

test('the (i) of the page stands right beside its name: who made the map is known later, and would push it to the side', () => {
  const word = { tip: { isOpen: false, toggle() {} }, words: { question: 'What is a design?' }, isEmpty: false, onEmpty() {} } as unknown as PlaceWord
  const html = render(
    <PlaceWordContext.Provider value={word}>
      <MapBar heading={null} part={null} view="map" onView={() => {}} onUpdate={null} isUpdating={false} onPicture={null} made={{ words: '5 of 6 features', href: null }} waits={false} />
    </PlaceWordContext.Provider>,
  )
  expect(html).toMatch(/<\/h1><button[^>]*map-bar-word[\s\S]*data-map-made=""/)
})
