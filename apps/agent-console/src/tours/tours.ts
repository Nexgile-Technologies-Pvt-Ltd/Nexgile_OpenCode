/**
 * The short tours of the Console (LIB-5, docs/agents/tours.md), as data: `Guide` of packages/ui walks them. A place is a part of a page with a `data-tour-at` of its
 * own, or another name that a test can find, and every step stands on one: `e2e/tours.e2e.ts` walks through each tour and fails when a place is missing.
 */
import type { Tour } from '@nexgile/ui/tour'
import type { TextKey } from '../i18n/index.ts'
import type { ConsolePage } from '../pages/index.ts'

export type TourName = 'budgets' | 'chat' | 'knowledge' | 'quality'
/** What somebody has to see for a tour, or for one step of it. */
export const NEEDS = {
  budgets: { needs: 'budgets.list', feature: 'budgets' },
  case_tests: { needs: 'case_tests.list' },
  knowledge: { needs: 'knowledge_bases.list', feature: 'knowledge', sees: 'bases' },
  quality: { needs: 'quality.list', feature: 'quality' },
  settings: { needs: 'settings.set', feature: 'settings' },
  stops: { needs: 'stops.set' },
} as const satisfies Record<string, Pick<ConsolePage, 'needs' | 'feature' | 'sees'>>
export type TourNeed = keyof typeof NEEDS
type ConsoleTour = Tour<TextKey, TourNeed> & { id: TourName }

/** The page has read all that it shows, and none of it is a mistake (`data-not-yet`). */
const READ = 'main:has(h1):not(:has([data-not-yet]))'

const TALK = 'work/:area/chat/*'
/** On the pages for employees. */
export const TOURS_AT_WORK: readonly ConsoleTour[] = [
  {
    id: 'chat',
    title: 'tour.chat.name',
    about: 'tour.chat.about',
    pages: {
      // with one agent there is nothing to choose, and the first page of a conversation stands at this address
      agents: { address: 'work/:area/chat', ready: '[data-tour-at="agents"], [data-tour-at="no-agents"]' },
      talk: { address: TALK, ready: 'main:has([data-tour-at="ask"], [data-tour-at="ended"]):not(:has([data-not-yet]))' },
      talks: { address: TALK, ready: READ },
      work: { address: 'work/:area/*', ready: READ },
    },
    steps: [
      {
        id: 'agents', on: 'agents', leads: true, places: [
          { at: '[data-tour-at="no-agents"]', says: 'tour.chat.noAgents', isEnd: true },
          { at: '[data-tour-at="agents"] > li', says: 'tour.chat.agents' },
        ],
      },
      { id: 'ask', on: 'talk', places: [{ at: '[data-tour-at="ask"]', says: 'tour.chat.ask' }] },
      {
        id: 'answer', on: 'talk', places: [
          { at: 'li:last-child > [data-tour-at="answer"]', says: 'tour.chat.answer' },
          { at: '[data-tour-at="ask"]', says: 'tour.chat.answerLater' },
        ],
      },
      {
        // on a phone they stand on a page of their own
        id: 'talks', on: 'talks', places: [
          { at: '[data-tour-at="talks"]', says: 'tour.chat.talks' },
          { at: '[data-tour-at="to-talks"]', says: 'tour.chat.toTalks' },
        ],
      },
      { id: 'forms', on: 'work', places: [{ at: 'nav [data-tour-at="forms"]', says: 'tour.chat.forms' }] },
      { id: 'cases', on: 'work', places: [{ at: 'nav [data-tour-at="cases"]', says: 'tour.chat.cases' }] },
      { id: 'about_me', on: 'work', places: [{ at: 'nav [data-tour-at="about-me"]', says: 'tour.chat.aboutMe' }] },
    ],
  },
]

const BASE = 'areas/:area/knowledge-bases/:base'
/** On the pages for whoever looks after the area. */
export const TOURS: readonly ConsoleTour[] = [
  {
    id: 'knowledge',
    title: 'tour.knowledge.name',
    about: 'tour.knowledge.about',
    needs: 'knowledge',
    pages: {
      list: { address: 'areas/:area/knowledge-bases', ready: READ },
      documents: { address: BASE, ready: READ },
      how: { address: `${BASE}/how`, ready: READ },
      test: { address: `${BASE}/test`, ready: READ },
      who: { address: `${BASE}/who`, ready: READ },
      versions: { address: `${BASE}/versions`, ready: READ },
    },
    steps: [
      {
        id: 'list', on: 'list', leads: true, places: [
          { at: '[data-tour-at="first-base"]', says: 'tour.knowledge.first', isEnd: true },
          { at: '[data-tour-at="no-base"]', says: 'tour.knowledge.none', isEnd: true },
          { at: '[data-base]', says: 'tour.knowledge.list' },
        ],
      },
      {
        id: 'documents', on: 'documents', places: [
          { at: '[data-tour-at="documents"]', says: 'tour.knowledge.documents' },
          { at: '[data-tour-at="add-files"]', says: 'tour.knowledge.addFiles' },
        ],
      },
      { id: 'how', on: 'how', places: [{ at: '[data-tour-at="how"]', says: 'tour.knowledge.how' }] },
      { id: 'test', on: 'test', places: [{ at: '[data-tour-at="test"]', says: 'tour.knowledge.test' }] },
      { id: 'who', on: 'who', places: [{ at: '[data-tour-at="who"]', says: 'tour.knowledge.who' }] },
      { id: 'versions', on: 'versions', places: [{ at: '[data-tour-at="versions"]', says: 'tour.knowledge.versions' }] },
    ],
  },
  {
    id: 'budgets',
    title: 'tour.budgets.name',
    about: 'tour.budgets.about',
    needs: 'budgets',
    pages: { limits: { address: 'areas/:area/limits', ready: READ }, cost: { address: 'areas/:area/cost/*', ready: READ } },
    steps: [
      {
        id: 'list', on: 'limits', places: [
          { at: '[data-tour-at="budgets"]', says: 'tour.budgets.list' },
          { at: '[data-tour-at="no-budgets"]', says: 'tour.budgets.none' },
        ],
      },
      { id: 'new', on: 'limits', needs: 'settings', places: [{ at: '[data-tour-at="budgets-line"]:has(a)', says: 'tour.budgets.new' }] },
      {
        id: 'at_end', on: 'limits', places: [
          { at: '[data-tour-at="at-end"]', says: 'tour.budgets.atEnd' },
          { at: '[data-tour-at="more-for-once"]', says: 'tour.budgets.more' },
        ],
      },
      { id: 'spent', on: 'cost', places: [{ at: '[data-tour-at="spent"]', says: 'tour.budgets.spent' }] },
      { id: 'stop', on: 'cost', needs: 'stops', places: [{ at: '[data-tour-at="stop"]', says: 'tour.budgets.stop' }] },
    ],
  },
  {
    id: 'quality',
    title: 'tour.quality.name',
    about: 'tour.quality.about',
    needs: 'quality',
    pages: {
      scores: { address: 'areas/:area/quality/*', ready: '[data-tour-at="scores"]' },
      judged: { address: 'areas/:area/quality/judged', ready: READ },
      tests: { address: 'areas/:area/quality/tests', ready: READ },
    },
    steps: [
      {
        id: 'scores', on: 'scores', places: [
          { at: '[data-tour-at="scored"] > li', says: 'tour.quality.scores' },
          { at: '[data-tour-at="no-scores"]', says: 'tour.quality.none' },
        ],
      },
      { id: 'days', on: 'scores', places: [{ at: '[data-tour-at="days"]', says: 'tour.quality.days' }] },
      { id: 'low_runs', on: 'scores', places: [{ at: '[data-tour-at="low-runs"]', says: 'tour.quality.lowRuns' }] },
      {
        id: 'judged', on: 'judged', places: [
          { at: '[data-tour-at="judged"] > li', says: 'tour.quality.judged' },
          { at: '[data-tour-at="first-judged"]', says: 'tour.quality.firstJudged' },
          { at: '[data-tour-at="none-judged"]', says: 'tour.quality.noneJudged' },
        ],
      },
      {
        id: 'tests', on: 'tests', needs: 'case_tests', places: [
          { at: '[data-tour-at="tests"]', says: 'tour.quality.tests' },
          { at: '[data-tour-at="no-tests"]', says: 'tour.quality.noTests' },
        ],
      },
    ],
  },
]
