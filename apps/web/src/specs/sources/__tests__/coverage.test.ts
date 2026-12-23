/**
 * TRC-7 on the spec page: which requirements of the open text have no source, as the server counts them; and what the
 * checks are told: nothing while the project does not ask for sources, the switch is off or the sources are not read,
 * and again as soon as a source comes or goes.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { flagsStore } from '../../../shell/flags'
import { forgetStandards, rememberStandard } from '../../checks/id-style'
import { coverageOf, followCoverage, sourcedPlaces } from '../coverage'
import { placesOfList } from '../model'
import { resetSourcesStores, sourcesStoreFor, type SourcesSnapshot } from '../store'
import { A, B, DOCUMENT, ORG, places, PROJECT, source, text } from './fixtures'
import type { RequirementSource } from '@nexgile/platform-client'

const TWO = `${text([1, A], [2, B])}\n### Requirement 2: Pay it back\n\n#### Acceptance Criteria\n\n1. ${A}\n`
const tick = () => new Promise((done) => setTimeout(done, 5))

const snapshot = (sources: RequirementSource[], markdown: string | null, status: SourcesSnapshot['status'] = 'ready') => {
  const anchors = markdown === null ? null : places(markdown)
  return { status, active: sources, anchors, places: anchors ? placesOfList(sources, new Map(), anchors) : new Map() }
}

describe('what has a source', () => {
  test('a source on one criterion is one of its requirement; the rest is named in the order of the text', () => {
    expect(coverageOf(snapshot([], TWO))).toMatchObject({ requirements: 2, missing: [{ id: '1' }, { id: '2' }] })
    expect(coverageOf(snapshot([source({ anchor: '1.2', anchorText: B })], TWO))).toMatchObject({ requirements: 2, missing: [{ id: '2' }] })
    expect(coverageOf(snapshot([source({ anchor: '1.2', anchorText: B }), source({ anchor: '2', anchorText: 'Pay it back' })], TWO))?.missing).toEqual([])
  })

  test('a source whose place is gone, or that the agent only concluded, is none', () => {
    expect(sourcedPlaces(snapshot([source({ anchor: '9.9', anchorText: 'Not here', anchorGone: true })], TWO))).toEqual([])
    expect(sourcedPlaces(snapshot([source({ kind: 'conclusion' })], TWO))).toEqual([])
  })

  test('nothing is known before the sources, or the text, are read', () => {
    expect(sourcedPlaces(snapshot([], TWO, 'loading'))).toBeUndefined()
    expect(coverageOf(snapshot([], TWO, 'error'))).toBeNull()
    expect(coverageOf(snapshot([], null))).toBeNull()
    // the checks read the text themselves: the places as they were stored are enough
    expect(sourcedPlaces(snapshot([source()], null))).toEqual(['1.1'])
  })
})

describe('what the checks are told', () => {
  afterEach(() => {
    resetSourcesStores()
    forgetStandards()
  })

  const client = (sources: () => RequirementSource[]) => ({ call: async (id: string) => (id === 'specs.sources.list' ? { items: sources(), nextCursor: null } : { requirementIds: 'numbered', terminology: false, behaviourRules: false, language: 'en', sourceRequired: true }) }) as never
  const target = { orgId: ORG, projectId: PROJECT, documentId: DOCUMENT, kind: 'requirements' }

  test('the places with a source, once the project asks for them; again after a source came, and after the setting changed', async () => {
    let sources = [source()]
    const api = client(() => sources)
    let runs = 0
    const follow = followCoverage(api, target, () => runs++)!
    expect(follow.sourced()).toBeUndefined()
    await tick()
    // the setting is read, the sources are not
    expect(follow.sourced()).toBeUndefined()
    await sourcesStoreFor(api, ORG, DOCUMENT).refresh()
    expect(follow.sourced()).toEqual(['1.1'])
    expect(runs).toBe(1)
    sources = [...sources, source({ anchor: '1.2', anchorText: B })]
    await sourcesStoreFor(api, ORG, DOCUMENT).refresh()
    expect(follow.sourced()).toEqual(['1.1', '1.2'])
    expect(runs).toBe(2)
    // the same list again is no reason for another run
    await sourcesStoreFor(api, ORG, DOCUMENT).refresh()
    expect(runs).toBe(2)
    rememberStandard(PROJECT, { requirementIds: 'numbered', language: 'en', sourceRequired: false })
    expect(follow.sourced()).toBeUndefined()
    expect(runs).toBe(3)
    follow.stop()
    rememberStandard(PROJECT, { requirementIds: 'numbered', language: 'en', sourceRequired: true })
    expect(runs).toBe(3)
  })

  test('nothing for another kind of document, one that is only shared, or with a switch off', () => {
    const api = client(() => [])
    expect(followCoverage(api, { ...target, kind: 'design' }, () => undefined)).toBeNull()
    expect(followCoverage(api, { ...target, projectId: undefined }, () => undefined)).toBeNull()
    for (const flag of ['specs.source_coverage', 'specs.requirement_sources']) {
      const isOn = spyOn(flagsStore, 'isOn').mockImplementation((_scope, key) => key !== flag)
      try {
        expect(followCoverage(api, target, () => undefined)).toBeNull()
      } finally {
        isOn.mockRestore()
      }
    }
  })
})
