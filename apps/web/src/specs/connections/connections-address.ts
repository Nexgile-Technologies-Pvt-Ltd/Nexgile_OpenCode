/**
 * What the sheet of connections shows, as an address (LNK-2): `?sheet=links:<ref>`, where `<ref>` is what the platform calls the thing
 * (`criterion:<document id>/1.3`, `document:<document id>`, docs/cloud/rest-api.md). So a copied link, a reload and a second tab show
 * the same: which view, which box is open and which groups are unfolded.
 *
 * - `links` is the view that fits the width: the map, and the list where the sheet is a page of its own. `links-map` and `links-list`
 *   are what the person chose.
 * - `~b<8 characters>` after the ref is the box that is open, by a short hash of its ref: two refs do not fit into an address.
 * - `~g<kind>.<kind>` are the groups that are unfolded.
 */
import { CONNECTION_KINDS, type ConnectionKind } from '@nexgile/platform-client'
import { kindOfAnchorId } from '@nexgile/spec-model/source-anchors'
import { SHEET_ID_MAX, type SheetRef } from '../components/sheet-address'

export type ConnectionsView = 'map' | 'list'

export interface ConnectionsPlace {
  /** What everything is connected to, as `of` of the platform's route names it. */
  of: string
  /** Null: the view that fits the width. */
  view: ConnectionsView | null
  /** The hash of the ref of the box that is open. */
  box: string | null
  /** The kinds whose group is unfolded. */
  open: readonly ConnectionKind[]
}

const KINDS: Record<string, ConnectionsView | null> = { links: null, 'links-map': 'map', 'links-list': 'list' }
const TAIL = /^(.*?)(?:~b([0-9a-f]{8}))?(?:~g([a-z_.]+))?$/

/** A short name of a ref (FNV-1a): only told apart from the few hundred others of one answer. */
export function boxHash(ref: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < ref.length; i++) hash = Math.imul(hash ^ ref.charCodeAt(i), 0x01000193)
  return (hash >>> 0).toString(16).padStart(8, '0')
}

const kindOfView = (view: ConnectionsView | null): string => (view === null ? 'links' : `links-${view}`)

/** The sheet of a place; null when its name is too long for an address (the name of a repository may have 512 characters). */
export function connectionsSheet({ of, view = null, box = null, open = [] }: Pick<ConnectionsPlace, 'of'> & Partial<ConnectionsPlace>): SheetRef | null {
  const kinds = CONNECTION_KINDS.filter((kind) => open.includes(kind))
  const id = `${of}${box ? `~b${box}` : ''}${kinds.length > 0 ? `~g${kinds.join('.')}` : ''}`
  return id.length <= SHEET_ID_MAX ? { kind: kindOfView(view), id } : null
}

/** The place of an open sheet, or null when the sheet shows something else. */
export function connectionsPlace(sheet: SheetRef | null): ConnectionsPlace | null {
  if (!sheet || !(sheet.kind in KINDS)) return null
  const [, of = '', box = null, groups = ''] = TAIL.exec(sheet.id) ?? []
  const named = new Set(groups.split('.'))
  return of === '' ? null : { of, view: KINDS[sheet.kind]!, box, open: CONNECTION_KINDS.filter((kind) => named.has(kind)) }
}

/** What the platform calls a place of a document's text. */
export const refOfPlace = (documentId: string, anchor: string): string => `${kindOfAnchorId(anchor) === 'criterion' ? 'criterion' : 'requirement'}:${documentId}/${anchor}`

/** The document that a ref is a place of (`criterion:<id>/1.3`), or that it stands for (`document:<id>`); null for any other thing. */
export function documentOfRef(of: string): { documentId: string; anchor: string | null } | null {
  const place = /^(?:criterion|requirement):([0-9a-f-]{36})\/(.+)$/i.exec(of)
  if (place) return { documentId: place[1]!.toLowerCase(), anchor: place[2]! }
  const page = /^document:([0-9a-f-]{36})$/i.exec(of)
  return page ? { documentId: page[1]!.toLowerCase(), anchor: null } : null
}
