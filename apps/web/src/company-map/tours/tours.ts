/**
 * The short tours of the company map (PRV-5, docs/agents/tours.md), as data. A place is a part of a page that a test can find too, by its `data-*` name, and every step stands on one:
 * `apps/web/e2e/company-map-tours.e2e.ts` walks through both and fails when a place is missing. A map without an entry shows its first steps and no tour.
 */
import type { CompanyMapTourName } from '@nexgile/platform-client'
import type { Tour } from '@nexgile/ui/tour'

/** `read`: to read the map; `ask`: to ask the sources; `decide`: to write in the map or to approve. */
export type MapTourNeed = 'read' | 'ask' | 'decide'

export const MAP_TOURS = [
  {
    id: 'map_graph',
    title: 'companyMap.tours.graph.title',
    about: 'companyMap.tours.graph.about',
    needs: 'read',
    pages: { graph: { address: 'o/:org/map/graph', ready: '[data-map-view]' } },
    steps: [
      // on a phone one thing stands in the middle, and as a list it is the same map: the first step is about what is there
      { id: 'picture', on: 'graph', places: [{ at: '[data-map-picture]', says: 'companyMap.tours.graph.picture' }, { at: '[data-map-around]', says: 'companyMap.tours.graph.around' }, { at: '[data-map-list]', says: 'companyMap.tours.graph.list' }] },
      { id: 'find', on: 'graph', places: [{ at: '[data-map-find]', says: 'companyMap.tours.graph.find' }] },
      { id: 'show', on: 'graph', places: [{ at: '[data-map-show]', says: 'companyMap.tours.graph.show' }, { at: '[data-open-show]', says: 'companyMap.tours.graph.showOpen' }] },
      { id: 'colours', on: 'graph', places: [{ at: '[data-map-legend]', says: 'companyMap.tours.graph.colours' }] },
      { id: 'as', on: 'graph', places: [{ at: '[data-map-as="list"]', says: 'companyMap.tours.graph.asList' }, { at: '[data-map-as="graph"]', says: 'companyMap.tours.graph.asGraph' }] },
      { id: 'decide', on: 'graph', needs: 'decide', places: [{ at: '[data-map-waiting]', says: 'companyMap.tours.graph.decide' }] },
    ],
  },
  {
    id: 'map_ask',
    title: 'companyMap.tours.ask.title',
    about: 'companyMap.tours.ask.about',
    needs: 'ask',
    pages: { ask: { address: 'o/:org/map/ask', ready: '[data-ask-page]' } },
    steps: [
      {
        id: 'line', on: 'ask', places: [
          { at: '[data-waits]', says: 'companyMap.tours.ask.notYet', isEnd: true },
          { at: '[data-ask-line="new"]', says: 'companyMap.tours.ask.line' },
        ],
      },
      { id: 'examples', on: 'ask', places: [{ at: '[data-examples]', says: 'companyMap.tours.ask.examples' }] },
      { id: 'answer', on: 'ask', places: [{ at: '[data-asked-answer]', says: 'companyMap.tours.ask.answer' }] },
      { id: 'before', on: 'ask', places: [{ at: '[data-asked-before]', says: 'companyMap.tours.ask.before' }] },
      { id: 'sources', on: 'ask', places: [{ at: '[data-map-tab="sources"]', says: 'companyMap.tours.ask.sources' }] },
    ],
  },
] as const satisfies readonly (Tour<string, MapTourNeed> & { id: CompanyMapTourName })[]

type Said<T> = T extends { says: infer Words } ? Words : never
type One = (typeof MAP_TOURS)[number]
export type MapTourText = One['title' | 'about'] | Said<One['steps'][number]['places'][number]>
