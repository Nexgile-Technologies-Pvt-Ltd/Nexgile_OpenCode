/**
 * The short tours of Studio (LIB-5, docs/agents/tours.md), as data: `Guide` of packages/ui walks them. A place is a part of a page that a test can find too, by its
 * `data-*` name, and every step stands on one: `apps/web/e2e/studio/tours.e2e.ts` walks through each tour and fails when a place is missing.
 */
import type { StudioAction, StudioTourName } from '@nexgile/platform-client'
import type { Tour } from '@nexgile/ui/tour'

/** `talk`: to write to an agent of a project (CHT-6). */
export type TourNeed = StudioAction | 'talk'

const PROJECT = 'o/:org/studio/projects/:project'
/** The page to try a version says so with any of its views. */
const TRY = '[data-try-view][data-ready], [data-try-view] [data-ready]'

export const TOURS = [
  {
    id: 'first_project',
    title: 'studio.tours.first.title',
    about: 'studio.tours.first.about',
    needs: 'studio.project.create',
    pages: {
      home: { address: 'o/:org/studio', ready: '[data-studio-home][data-ready]' },
      store: { address: 'o/:org/studio/store', ready: '[data-studio-store][data-ready]' },
      look: { address: 'o/:org/studio/store/ready/:ready', ready: '[data-store-look][data-ready]' },
      picture: { address: PROJECT, ready: '[data-studio-project][data-ready]:not(:has([data-view-loads]))' },
      map: { address: `${PROJECT}/map`, ready: '[data-studio-map][data-ready]' },
      try: { address: `${PROJECT}/try`, ready: TRY },
    },
    steps: [
      { id: 'home', on: 'home', places: [{ at: 'div:has(> [data-studio-store-link])', says: 'studio.tours.first.home' }] },
      { id: 'store', on: 'store', leads: true, places: [{ at: '[data-store-look-inside][href*="/store/ready/"]', says: 'studio.tours.first.store' }] },
      { id: 'look', on: 'look', leads: true, places: [{ at: '[data-store-use]', says: 'studio.tours.first.look' }] },
      { id: 'picture', on: 'picture', places: [{ at: '[data-studio-project] [data-step-key]', says: 'studio.tours.first.picture' }] },
      {
        // on a narrow page the list stands alone
        id: 'rules', on: 'map', places: [
          { at: '[data-map-start] > div', says: 'studio.tours.first.rules' },
          { at: '[data-map-list]', says: 'studio.tours.first.rules' },
        ],
      },
      {
        id: 'try', on: 'try', places: [
          { at: '[data-start-try]', says: 'studio.tours.first.try' },
          { at: '[data-to-runtimes]', says: 'studio.tours.first.noRuntime' },
        ],
      },
    ],
  },
  {
    id: 'chat',
    title: 'studio.tours.chat.title',
    about: 'studio.tours.chat.about',
    needs: 'talk',
    pages: {
      chat: { address: `${PROJECT}/try?chat=:chat`, usual: { chat: 'new' }, ready: '[data-try-view="chat"][data-ready]' },
      // no step stands here: from every page of a project the tour knows the way
      project: { address: `${PROJECT}/*`, ready: '[data-studio-project]' },
    },
    steps: [
      {
        id: 'agent', on: 'chat', places: [
          { at: '[data-nobody-talks], [data-no-chat-area], [data-no-area]', says: 'studio.tours.chat.notYet', isEnd: true },
          { at: '[data-chat-part="agent"]', says: 'studio.tours.chat.agent' },
          { at: '[data-chat-title]', says: 'studio.tours.chat.oneAgent' },
        ],
      },
      { id: 'who', on: 'chat', places: [{ at: '[data-chat-part="who"]', says: 'studio.tours.chat.who' }] },
      { id: 'where', on: 'chat', places: [{ at: '[data-chat-part="where"]', says: 'studio.tours.chat.where' }] },
      { id: 'models', on: 'chat', places: [{ at: '[data-chat-models]', says: 'studio.tours.chat.models' }] },
      { id: 'write', on: 'chat', places: [{ at: '[data-chat-below]', says: 'studio.tours.chat.write' }] },
      { id: 'told', on: 'chat', places: [{ at: '[data-chat-part="told"]', says: 'studio.tours.chat.told' }] },
      {
        id: 'test', on: 'chat', places: [
          { at: '[data-chat-part="keep"]', says: 'studio.tours.chat.test' },
          { at: '[data-chat-below]', says: 'studio.tours.chat.testLater' },
        ],
      },
    ],
  },
] as const satisfies readonly (Tour<string, TourNeed> & { id: StudioTourName })[]

type Said<T> = T extends { says: infer Words } ? Words : never
type One = (typeof TOURS)[number]
export type TourText = One['title' | 'about'] | Said<One['steps'][number]['places'][number]>
