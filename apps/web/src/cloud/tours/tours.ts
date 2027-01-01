/**
 * The short tour of Cowork (LST-6, docs/agents/tours.md), as data: where the larger parts stand. Each step stands on a part of the page that a test can find too, and one whose part is
 * not on in the organisation, or not on this page, is left out. `apps/web/e2e/cowork-tour.e2e.ts` walks through all of them, on a wide window and on a phone.
 */
import type { CoworkTourName } from '@nexgile/platform-client'
import type { Tour } from '@nexgile/ui/tour'

export const COWORK_TOUR = {
  id: 'cowork_places',
  title: 'cloud.tour.title',
  about: 'cloud.tour.about',
  // The start page, and a workspace that is open: both are the same app with the same side bar, or on a phone the same menu
  pages: { cowork: { address: 'o/:org/agents/*', usual: { '*': 'open' }, ready: '[data-tutorial="new-chat-button"], [data-mobile-menu-open]' } },
  steps: [
    { id: 'box', on: 'cowork', places: [{ at: '[data-composer-mode]', says: 'cloud.tour.box' }, { at: '[data-personal-chat] form', says: 'cloud.tour.box' }] },
    { id: 'talk', on: 'cowork', places: [{ at: '[data-talk-link]', says: 'cloud.tour.talk' }] },
    { id: 'work', on: 'cowork', places: [{ at: '[data-tutorial="all-work-nav"]', says: 'cloud.tour.work' }] },
    { id: 'overviews', on: 'cowork', places: [{ at: '[data-tutorial="overviews-nav"]', says: 'cloud.tour.overviews' }] },
    { id: 'toolkit', on: 'cowork', places: [{ at: '[data-tutorial="sources-nav"]', says: 'cloud.tour.toolkit' }, { at: '[data-mobile-menu-open]', says: 'cloud.tour.menu' }] },
    { id: 'help', on: 'cowork', places: [{ at: '[data-help-menu]', says: 'cloud.tour.help' }] },
  ],
} as const satisfies Tour<string, never> & { id: CoworkTourName }

export type CoworkTourText = (typeof COWORK_TOUR)['title' | 'about'] | (typeof COWORK_TOUR)['steps'][number]['places'][number]['says']
