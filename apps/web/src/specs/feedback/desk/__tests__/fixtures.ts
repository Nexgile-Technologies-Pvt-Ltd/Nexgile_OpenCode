/** What the tests of the Feedback screen share (FDB-2): a work item that covers a theme, what the agent said, a decision, a report. */
import type { ThemeAnswerGiven, ThemeDetail, ThemeReport, ThemeVerdict } from '@nexgile/platform-client'
import { NO_ANSWER, NO_LOOK, NOT_LIVE, T0, theme, uuid } from '../../__tests__/fixtures'

export const ITEM: NonNullable<ThemeDetail['next']['workItem']> = { id: uuid('1e00', 2), key: 'SHOP-2', title: 'Keep the basket', status: 'in_progress', priority: 'high', assignee: { userId: uuid('0501', 1), name: 'Mia Member' } }

export const verdict = (o: Partial<ThemeVerdict> = {}): ThemeVerdict => ({
  id: uuid('0ed0', 1),
  verdict: 'known_gap',
  against: false,
  sentence: 'Saved basket 001 asks for it and SHOP-2 builds it.',
  question: null,
  answer: 'raise',
  back: null,
  restsOn: [],
  read: { items: 1, itemsGiven: 1, requirements: 0, workItems: 1 },
  source: 'agent',
  madeAt: T0,
  checkedAt: T0,
  ...o,
})

export const given = (o: Partial<ThemeAnswerGiven> = {}): ThemeAnswerGiven => ({
  id: uuid('a500', 1),
  answer: 'raise',
  reason: null,
  lookAgainOn: null,
  workItem: ITEM,
  spec: null,
  asked: false,
  suggested: null,
  decidedBy: { userId: uuid('0501', 2), name: 'Olivia Owner' },
  decidedAt: T0,
  endedAt: null,
  returned: false,
  ...o,
})

/** A theme as it is opened, with what the agent said and what can be answered. */
export const detail = (o: { theme?: Partial<ThemeDetail>; next?: Partial<ThemeDetail['next']>; look?: Partial<ThemeDetail['look']>; live?: Partial<ThemeDetail['live']> } = {}): ThemeDetail =>
  ({ ...theme(1), brief: null, case: null, links: [], ...o.theme, next: { ...NO_ANSWER, ...o.next }, look: { ...NO_LOOK, ...o.look }, live: { ...NOT_LIVE, ...o.live } }) as ThemeDetail

export const report = (n: number, o: Partial<ThemeReport> = {}): ThemeReport => ({
  id: uuid('fb00', n),
  key: `FB-${n}`,
  title: `Item ${n}`,
  source: 'web_form',
  kind: null,
  status: 'triaged',
  words: [`Words of item ${n}`],
  quoteIds: [],
  quoted: false,
  cut: false,
  from: { sender: null, page: null, device: null, version: null },
  fixedIn: null,
  times: 1,
  lastAt: T0,
  inTheme: true,
  createdAt: T0,
  updatedAt: T0,
  ...o,
})
