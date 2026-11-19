/**
 * "Make something new" (ART-29, #262): the types a tile starts, and what **Blank** creates for each.
 *
 * Blank makes an artifact the person fills in themselves: an empty doc, an empty sheet and an empty
 * board; slides, a design and a data dashboard start from a small starter template (a title slide,
 * one desktop frame, an empty table) because an empty one has nothing to draw. Every blank passes the
 * same content checks as an agent's `create_artifact` (`validateArtifactContent`), and its name is
 * "Untitled …", 2 words, as names must be.
 */

import type { ArtifactCreateRequest, ArtifactType } from '@nexgile/core/types'

/** The tiles of the "Make something new" row and the + menu, in their order. */
export const MAKE_NEW_TYPES = ['doc', 'slides', 'sheet', 'design', 'data', 'whiteboard'] as const satisfies readonly ArtifactType[]
export type MakeNewType = (typeof MAKE_NEW_TYPES)[number]

/** Types still in beta: their tile carries a Beta badge. */
export const MAKE_NEW_BETA: ReadonlySet<MakeNewType> = new Set<MakeNewType>(['whiteboard'])

export function isMakeNewType(value: unknown): value is MakeNewType {
  return typeof value === 'string' && (MAKE_NEW_TYPES as readonly string[]).includes(value)
}

/** Types that open straight into editing after Blank (the others are edited in their own view). */
export const BLANK_EDITS_ON_OPEN: ReadonlySet<MakeNewType> = new Set<MakeNewType>(['doc'])

const json = (value: unknown) => JSON.stringify(value, null, 2)

/** The labels a blank carries, in the person's language (the caller passes them translated). */
export interface BlankLabels {
  /** "Untitled doc", "Untitled deck" … : 2 words */
  name: string
  /** One sentence */
  description: string
}

/** The content Blank starts each type with. */
export function blankArtifactContent(type: MakeNewType, name: string): string {
  switch (type) {
    case 'doc':
      return ''
    case 'slides':
      return json({ title: name, theme: 'light', aspectRatio: '16:9', slides: [{ layout: 'title', title: name, subtitle: '' }] })
    case 'sheet':
      return json({ sheets: [{ name: 'Sheet1', cells: {} }] })
    case 'design':
      return json({ title: name, frames: [{ id: 'frame-1', name: 'Frame 1', preset: 'desktop', elements: [] }] })
    case 'data':
      return json({
        title: name,
        tiles: [{ kind: 'table', title: 'Items', table: 'items' }],
        data: { tables: { items: { columns: ['Item', 'Value'], rows: [] } } },
      })
    case 'whiteboard':
      return json({ title: name, nodes: [], edges: [] })
  }
}

/** The icon word each blank is saved with. */
const BLANK_ICONS: Record<MakeNewType, string> = {
  doc: 'file',
  slides: 'presentation',
  sheet: 'table',
  design: 'palette',
  data: 'chart',
  whiteboard: 'pen',
}

/** The `createArtifact` request for a blank of `type`. */
export function blankArtifactRequest(type: MakeNewType, labels: BlankLabels): ArtifactCreateRequest {
  return {
    type,
    name: labels.name,
    description: labels.description,
    icon: BLANK_ICONS[type],
    content: blankArtifactContent(type, labels.name),
  }
}
