/**
 * Where each side panel of a document stands in its frame (PGE-3). The panel beside the text has four tabs, the same for
 * every document, and each is named by what a person asks. Two more come before them, each only while the page has something for it:
 *
 * - **A value changed** (SOU-3): a value, a name or a rule of the page is another one now, and other places still have the old one.
 * - **Depth** (DPH-6): a page of requirements, case by case: what is answered, open or not needed.
 * - **Agent**: ask it, and see what it does.
 * - **Comments**: what people, the agent and the checks said about the text.
 * - **Connections**: what the document is connected to, what it rests on and where it belongs.
 * - **History**: what happened to it: versions, approvals, publishing.
 *
 * Every panel that is registered with `registerSpecSidePanel` needs a line here (`__tests__/side-panel-places.test.ts` compares the
 * two), and stands in its tab in the order of this list. `showSpecSidePanel(id)` opens the tab and goes to the section.
 */
export const SIDE_TABS = ['value', 'depth', 'agent', 'comments', 'connections', 'history'] as const
export type SideTab = (typeof SIDE_TABS)[number]
/** A tab that is there only while a component of the page says so (`useSideTabThere`). */
export type OfferedTab = Extract<SideTab, 'value' | 'depth'>
export const isOfferedTab = (tab: SideTab): tab is OfferedTab => tab === 'value' || tab === 'depth'
/** One of them that goes when its question is answered. It is never the tab that a person keeps open. */
export type PassingTab = Extract<OfferedTab, 'value'>
export const isPassingTab = (tab: SideTab): tab is PassingTab => tab === 'value'

export interface PanelPlace {
  tab: SideTab
  /** What its section is called, where that is not the name of the tab it was. */
  titleKey?: string
  /** The panel writes its heading itself. */
  hasOwnHeading?: true
  /** Only its heading is there until somebody opens it: a card or a mark in the text says what is in it. */
  isFolded?: true
  /** The tab itself is what the panel led to. */
  isTab?: true
}

export const PANEL_PLACES: Readonly<Record<string, PanelPlace>> = {
  // Depth
  depth: { tab: 'depth', hasOwnHeading: true },
  // Agent
  'agent-chat': { tab: 'agent', isTab: true },
  agent: { tab: 'agent', hasOwnHeading: true },
  // Comments
  comments: { tab: 'comments', hasOwnHeading: true },
  suggestions: { tab: 'comments', hasOwnHeading: true },
  checks: { tab: 'comments', isFolded: true },
  standards: { tab: 'comments', isFolded: true },
  'agent-analyze': { tab: 'comments', isFolded: true },
  // Connections
  skill: { tab: 'connections' },
  'skill-use': { tab: 'connections' },
  'front-matter': { tab: 'connections' },
  'feature-rules': { tab: 'connections' },
  'spec-rule-changes': { tab: 'connections' },
  // the first list of the tab has these too; this one has them with their states, and as a graph
  'feature-connected': { tab: 'connections', titleKey: 'specs.frame.allOfFeature', isFolded: true },
  sources: { tab: 'connections', hasOwnHeading: true },
  demands: { tab: 'connections', hasOwnHeading: true },
  'design-docs.feature': { tab: 'connections' },
  'design-docs.links': { tab: 'connections', titleKey: 'specs.frame.code' },
  'design-docs.backlinks': { tab: 'connections' },
  'front-matter-text': { tab: 'connections', isFolded: true },
  // History
  approvals: { tab: 'history' },
  history: { tab: 'history' },
  'feature-changes': { tab: 'history' },
  // it is there only when something was taken over from the history of the code
  'feature-came-to-be': { tab: 'history', hasOwnHeading: true },
}

/** A panel that nobody gave a place is shown all the same, at the end of Connections. */
export const placeOfPanel = (id: string): PanelPlace => (Object.hasOwn(PANEL_PLACES, id) ? PANEL_PLACES[id]! : { tab: 'connections' })

const ORDER = Object.keys(PANEL_PLACES)

/** The panels of a tab, in the order of the list above; those without a place come last. */
export function panelsOfTab<T extends { id: string }>(panels: readonly T[], tab: SideTab): T[] {
  const at = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length)
  return panels.filter(({ id }) => placeOfPanel(id).tab === tab && !placeOfPanel(id).isTab).sort((a, b) => at(a.id) - at(b.id))
}
