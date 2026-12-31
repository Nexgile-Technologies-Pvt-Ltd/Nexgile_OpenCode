/**
 * DOC-6: what the Connected tab of a feature shows, without React: the groups in their order, the words of each
 * status, and the optional graph as a Mermaid flowchart (drawn by the existing preview's renderer). Labels in the
 * graph are the items' own titles, so they are made harmless for Mermaid: no double quote (it would end the label),
 * no angle brackets (`beautiful-mermaid` reads `<b>` as bold) and no backtick, one line, at most 48 characters.
 */
import type { FeatureConnected } from '@nexgile/platform-client'
import { notConnected } from '../design-docs/links-model'

type Connected = FeatureConnected
export type ConnectedGroup = 'specs' | 'designs' | 'systemDesigns' | 'workItems' | 'codeLinks' | 'testCases' | 'themes'

/** The groups in the order the tab lists them. */
export const CONNECTED_GROUPS: readonly ConnectedGroup[] = ['specs', 'designs', 'systemDesigns', 'workItems', 'codeLinks', 'testCases', 'themes']

export const GROUP_KEYS: Readonly<Record<ConnectedGroup, string>> = {
  specs: 'specs.features.connected.group.specs',
  designs: 'specs.features.connected.group.designs',
  systemDesigns: 'specs.features.connected.group.systemDesigns',
  workItems: 'specs.features.connected.group.workItems',
  codeLinks: 'specs.features.connected.group.codeLinks',
  testCases: 'specs.features.connected.group.testCases',
  themes: 'specs.features.connected.group.themes',
}

export const DIRECTION_KEYS: Readonly<Record<Connected['systemDesigns'][number]['direction'], string>> = {
  to: 'specs.features.connected.direction.to',
  from: 'specs.features.connected.direction.from',
  both: 'specs.features.connected.direction.both',
}

export const CODE_STATUS_KEYS: Readonly<Record<Connected['codeLinks'][number]['status'], string>> = {
  ok: 'specs.features.connected.codeStatus.ok',
  missing: 'specs.features.connected.codeStatus.missing',
  outside_repo: 'specs.features.connected.codeStatus.outsideRepo',
  unchecked: 'specs.features.connected.codeStatus.unchecked',
}

export const VIA_KEYS: Readonly<Record<NonNullable<Connected['themes']>[number]['via'][number], string>> = {
  feature: 'specs.features.connected.via.feature',
  mention: 'specs.features.connected.via.mention',
  spec: 'specs.features.connected.via.spec',
  work_item: 'specs.features.connected.via.workItem',
}

/** The groups a person sees: test cases and themes are left out when the answer has none for them (null). */
export function shownGroups(c: Connected): ConnectedGroup[] {
  return CONNECTED_GROUPS.filter((g) => c[g] !== null)
}

/** How many rows a group has in all (`counts`), and how many the answer lists. */
export function groupSize(c: Connected, group: ConnectedGroup): { listed: number; count: number } {
  return { listed: c[group]?.length ?? 0, count: c.counts[group] ?? 0 }
}

/** Nothing at all is connected (in the groups the person sees). */
export function nothingConnected(c: Connected): boolean {
  return shownGroups(c).every((g) => groupSize(c, g).count === 0)
}

/**
 * A code link's place: its path and lines, after the repository it names (RPO-1: `acme/api//src/cart.ts:10`, as the
 * document writes it); the link as written when it has no path in the repository.
 */
export function codePlace(link: Connected['codeLinks'][number]): string {
  if (!link.targetPath) return link.href
  const path = link.repository ? `${link.repository.name}//${link.targetPath}` : link.targetPath
  if (link.lineFrom === null) return path
  return link.lineTo === null || link.lineTo === link.lineFrom ? `${path}:${link.lineFrom}` : `${path}:${link.lineFrom}-${link.lineTo}`
}

/** What a code link's row says of its status. */
export function codeStatusKey(link: Connected['codeLinks'][number]): string {
  return notConnected(link) ? 'specs.designDocs.status.notConnected' : CODE_STATUS_KEYS[link.status]
}

// ── the graph ───────────────────────────────────────────────────────────────

/** The graph shows at most this many items of a group, then one node with how many more there are. */
export const GRAPH_PER_GROUP = 12
export const GRAPH_LABEL_CHARS = 48

/** Text made safe for a quoted Mermaid label (see the file comment). */
export function graphLabel(text: string, max = GRAPH_LABEL_CHARS): string {
  const one = text
    .replace(/["`]/g, "'")
    .replace(/</g, '‹')
    .replace(/>/g, '›')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...one]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : one
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/**
 * The graph as Mermaid source: the feature in the middle, its specs with their designs and work items, the system
 * designs with arrows the way the links go, its code links, test cases and themes. Each group shows at most
 * `GRAPH_PER_GROUP` items and a node saying how many more.
 */
export function connectedGraph(c: Connected, t: Translate, statusOf: (item: Connected['workItems'][number]) => string): string {
  const lines = ['flowchart LR', `  F(["${graphLabel(c.feature.title || c.feature.name)}"])`]
  const node = (id: string, label: string, shape: 'box' | 'round' = 'box') => lines.push(shape === 'round' ? `  ${id}("${label}")` : `  ${id}["${label}"]`)
  const more = (id: string, rest: number, from: string) => {
    if (rest <= 0) return
    node(id, graphLabel(t('specs.features.connected.graph.more', { count: rest })), 'round')
    lines.push(`  ${from} --- ${id}`)
  }
  const specIds = new Map<string, string>()
  c.specs.slice(0, GRAPH_PER_GROUP).forEach((s, i) => {
    specIds.set(s.id, `S${i}`)
    node(`S${i}`, graphLabel(s.title))
    lines.push(`  F --> S${i}`)
  })
  more('SM', c.counts.specs - Math.min(c.specs.length, GRAPH_PER_GROUP), 'F')
  c.designs
    .filter((d) => specIds.has(d.specId))
    .slice(0, GRAPH_PER_GROUP)
    .forEach((d, i) => {
      node(`D${i}`, graphLabel(t('specs.features.connected.design.of', { spec: d.specTitle })))
      lines.push(`  ${specIds.get(d.specId)} --> D${i}`)
    })
  // DPH-7: an item that was made from the page has no spec, and hangs on the feature itself
  const from = (w: Connected['workItems'][number]) => (w.specId === null ? 'F' : specIds.get(w.specId))
  const items = c.workItems.filter((w) => from(w) !== undefined)
  items.slice(0, GRAPH_PER_GROUP).forEach((w, i) => {
    node(`W${i}`, graphLabel(`${w.key} ${w.title} · ${statusOf(w)}`))
    lines.push(`  ${from(w)} --> W${i}`)
  })
  more('WM', c.counts.workItems - Math.min(items.length, GRAPH_PER_GROUP), 'F')
  c.systemDesigns.slice(0, GRAPH_PER_GROUP).forEach((d, i) => {
    node(`Y${i}`, graphLabel(d.title || d.name))
    lines.push(d.direction === 'to' ? `  F --> Y${i}` : d.direction === 'from' ? `  Y${i} --> F` : `  F <--> Y${i}`)
  })
  more('YM', c.counts.systemDesigns - Math.min(c.systemDesigns.length, GRAPH_PER_GROUP), 'F')
  c.codeLinks.slice(0, GRAPH_PER_GROUP).forEach((l, i) => {
    node(`C${i}`, graphLabel(codePlace(l)))
    lines.push(`  F -.-> C${i}`)
  })
  more('CM', c.counts.codeLinks - Math.min(c.codeLinks.length, GRAPH_PER_GROUP), 'F')
  if (c.testCases) {
    c.testCases.slice(0, GRAPH_PER_GROUP).forEach((tc, i) => {
      node(`T${i}`, graphLabel(`TC-${tc.number} ${tc.title}`))
      lines.push(`  T${i} -.-> F`)
    })
    more('TM', (c.counts.testCases ?? 0) - Math.min(c.testCases.length, GRAPH_PER_GROUP), 'F')
  }
  if (c.themes) {
    c.themes.slice(0, GRAPH_PER_GROUP).forEach((th, i) => {
      node(`H${i}`, graphLabel(`THM-${th.number} ${th.title}`), 'round')
      lines.push(`  H${i} -.-> F`)
    })
    more('HM', (c.counts.themes ?? 0) - Math.min(c.themes.length, GRAPH_PER_GROUP), 'F')
  }
  return lines.join('\n')
}
