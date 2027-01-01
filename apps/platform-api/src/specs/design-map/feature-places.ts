/**
 * DGN-4: on which boxes of the map a feature lives (docs/specs/design-documents.md#the-features-on-the-map). Pure: feature-facts.ts reads the
 * rows. A feature stands on every box that one of these names, and says which of them it was:
 *
 * 1. **a person** put it there. That stays, whatever the code or a run says later; so does "it does not live here" of a box that the other
 *    two name.
 * 2. **its code**: the lines that its requirements name, where they are now, the code its page and its designs link, and, while none of these is there,
 *    the folders that a run read for it. A place belongs to the box whose own code it is, of several to the one that names it most closely; where it is
 *    nobody's, to the only one that is the whole repository. Whoever writes about one part also names the code around it, so two things say less:
 *    - a place that is no box's own and that the pages of some only cite (money.ts, which all of them use) counts while no other code of the feature has a box.
 *    - code that only designs of the feature name. Where its requirements or its page name code, that of its lasting design counts no more: both say how it
 *      is now. That of a change's design does, for it says what will be; but not where it is named in passing (`IN_PASSING`).
 * 3. **its design**: the boxes that its own design and the designs of its changes name, link or describe, and those that its page links.
 *
 * Nothing of the second and third is stored: after a push or a run the next look at the map has it.
 */
import type { MapFeatureBy } from '@nexgile/platform-client'
import { boxesOfDocuments, boxFinder, nameKey, type BoxesOfPlace, type MapBox, type Place, type SystemMap } from './build.ts'

/** A box as somebody meant it: the map has no table of boxes, so it is known again by more than its id. */
export interface SaidBox {
  id: string
  name: string
  component: string | null
  code: Place[]
}

/** What a person said about one feature. */
export interface SaidPlaces {
  lives: readonly SaidBox[]
  notHere: readonly SaidBox[]
}

export interface PlaceOfFeature extends Place {
  /** One for a file; of a folder that a run read, how many files are in it. */
  files: number
  /** How often it is named. */
  times: number
  /** A requirement of the feature names it, or its page. */
  inPage: boolean
  /** The design of a change names it. Neither of the two: only the lasting design of the feature does. */
  inChange: boolean
}

/** What says where a feature lives. */
export interface FeatureEvidence {
  id: string
  code: readonly PlaceOfFeature[]
  /** The design documents that are about it: its own, and those of its changes. */
  designs: readonly string[]
  /** What its own page links: design documents, and components by their names. */
  linked: ReadonlyArray<{ documentId: string } | { component: string }>
  said: SaidPlaces | null
}

export interface BoxOfFeature {
  box: string
  by: MapFeatureBy[]
  /** Files of this box that it names. */
  files: number
}

export interface PlacesOfFeature {
  boxes: BoxOfFeature[]
  /** What a person named and the map has no more, by the names that it had. */
  lost: string[]
}

/** A box is named in passing when its code is named less than this often, measured by the box that is named most. */
const IN_PASSING = 0.1

/** Places of a box by which it is known again when both its name and its document are other ones. */
const KNOWN_BY_PLACES = 3

export const saidBoxOf = (b: MapBox): SaidBox => ({ id: b.id, name: b.name.slice(0, 200), component: b.component, code: b.home.filter((p) => p.path !== '').slice(0, KNOWN_BY_PLACES) })

const placeKey = (p: Place): string => `${p.repository?.toLowerCase() ?? ''}//${p.path}`

/** Finds the box that a person meant: by its id, by the name of its block, by its name, then as the only one with a place of its code. */
export function saidBoxFinder(map: SystemMap): (said: SaidBox) => MapBox | null {
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  const byComponent = new Map(map.boxes.flatMap((b) => (b.component === null ? [] : [[nameKey(b.component), b] as const])).toReversed())
  const byName = new Map(map.boxes.map((b) => [nameKey(b.name), b] as const).toReversed())
  const byPlace = Map.groupBy(map.boxes.flatMap((b) => b.home.flatMap((p) => (p.path === '' ? [] : [{ b, key: placeKey(p) }]))), (x) => x.key)
  return (said) => {
    const found = byId.get(said.id) ?? (said.component === null ? undefined : byComponent.get(nameKey(said.component))) ?? byName.get(nameKey(said.name))
    if (found) return found
    const same = new Set(said.code.flatMap((p) => (byPlace.get(placeKey(p)) ?? []).map((x) => x.b)))
    return same.size === 1 ? [...same][0]! : null
  }
}

/** The boxes that each place of one feature's code is in. */
export function boxesOfCode(boxesAt: (place: Place) => BoxesOfPlace, code: readonly Place[]): (place: Place) => string[] {
  const isAnywhere = code.some((p) => boxesAt(p).own.length > 0)
  return (place) => boxesAt(place)[isAnywhere ? 'own' : 'cited']
}

/** Where each feature lives. The boxes with a person's word come first, then those with the most code, then in the order of the map. */
export function placesOfFeatures(map: SystemMap, features: readonly FeatureEvidence[]): Map<string, PlacesOfFeature> {
  const order = new Map(map.boxes.map((b, i) => [b.id, i]))
  const byDocument = new Map(map.boxes.flatMap((b) => (b.own ? [[b.own.id, b.id] as const] : [])))
  const byComponent = new Map(map.boxes.flatMap((b) => (b.component === null ? [] : [[nameKey(b.component), b.id] as const])))
  const boxesOfDesign = boxesOfDocuments(map)
  const boxesAt = boxFinder(map.boxes, { whole: true })
  const meant = saidBoxFinder(map)

  return new Map(
    features.map((f): [string, PlacesOfFeature] => {
      const found = new Map<string, { by: Set<MapFeatureBy>; files: number }>()
      const put = (box: string | undefined, by: MapFeatureBy, files = 0) => {
        if (box === undefined) return
        const at = found.get(box) ?? found.set(box, { by: new Set(), files: 0 }).get(box)!
        at.by.add(by)
        at.files += files
      }
      const lost: string[] = []
      for (const said of f.said?.lives ?? []) {
        const box = meant(said)
        if (box) put(box.id, 'person')
        else lost.push(said.name)
      }
      for (const design of f.designs) {
        put(byDocument.get(design), 'design')
        for (const box of boxesOfDesign(design)) put(box, 'design')
      }
      for (const link of f.linked) put('documentId' in link ? byDocument.get(link.documentId) : byComponent.get(nameKey(link.component)), 'design')
      const code = codeByBox(boxesOfCode(boxesAt, f.code), f.code)
      const most = Math.max(...[...code.values()].map((c) => c.times))
      const isInPage = [...code.values()].some((c) => c.inPage)
      for (const [box, c] of code) if (c.inPage || found.has(box) || ((c.inChange || !isInPage) && c.times >= most * IN_PASSING)) put(box, 'code', c.files)
      for (const said of f.said?.notHere ?? []) {
        const box = meant(said)
        if (box && !found.get(box.id)?.by.has('person')) found.delete(box.id)
      }
      const boxes = [...found].map(([box, { by, files }]): BoxOfFeature => ({ box, by: MAP_FEATURE_ORDER.filter((b) => by.has(b)), files }))
      boxes.sort((a, b) => Number(b.by[0] === 'person') - Number(a.by[0] === 'person') || b.files - a.files || order.get(a.box)! - order.get(b.box)!)
      return [f.id, { boxes, lost }]
    }),
  )
}

/** What the code of a feature says of each box. */
function codeByBox(boxesAt: (place: Place) => string[], code: readonly PlaceOfFeature[]): Map<string, Omit<PlaceOfFeature, keyof Place>> {
  const found = new Map<string, Omit<PlaceOfFeature, keyof Place>>()
  for (const place of code) {
    for (const box of boxesAt(place)) {
      const at = found.get(box) ?? { files: 0, times: 0, inPage: false, inChange: false }
      found.set(box, { files: at.files + place.files, times: at.times + place.times, inPage: at.inPage || place.inPage, inChange: at.inChange || place.inChange })
    }
  }
  return found
}

const MAP_FEATURE_ORDER: readonly MapFeatureBy[] = ['person', 'code', 'design']

/** What a person says now, together with what was said before. Null: a box is not on the map. */
export interface SaidNow {
  said: { lives: SaidBox[]; notHere: SaidBox[] }
  /** Whether the feature stands somewhere else than before, or a word of a person is new. */
  isChanged: boolean
}

/**
 * Adds and takes away boxes of one feature. Taking away a box that only a person named forgets that word; of one that the code or a design
 * names it is a word of its own ("not here"), and adding it again takes that back. What the map has no more (`lost`) stays as it was said.
 */
export function sayPlaces(map: SystemMap, evidence: FeatureEvidence, change: { add: readonly string[]; remove: readonly string[] }): SaidNow | { unknown: string } {
  const byId = new Map(map.boxes.map((b) => [b.id, b]))
  for (const id of [...change.add, ...change.remove]) if (!byId.has(id)) return { unknown: id }
  const meant = saidBoxFinder(map)
  // each word at the box that it means today
  const at = (list: readonly SaidBox[] | undefined) => (list ?? []).map((said) => ({ said, box: meant(said)?.id ?? null }))
  let lives = at(evidence.said?.lives)
  let notHere = at(evidence.said?.notHere)
  const derived = new Set(placesOfFeatures(map, [{ ...evidence, said: null }]).get(evidence.id)!.boxes.map((b) => b.box))
  let isChanged = false
  for (const id of change.add) {
    if (lives.some((x) => x.box === id)) continue
    const was = notHere.length
    notHere = notHere.filter((x) => x.box !== id)
    const isBack = notHere.length < was
    if (isBack) isChanged = true
    // where its code or its design has it, it stands without a word of a person
    if (derived.has(id)) continue
    lives.push({ said: saidBoxOf(byId.get(id)!), box: id })
    isChanged = true
  }
  for (const id of change.remove) {
    const was = lives.length
    lives = lives.filter((x) => x.box !== id)
    if (lives.length < was) isChanged = true
    if (!derived.has(id) || notHere.some((x) => x.box === id)) continue
    notHere.push({ said: saidBoxOf(byId.get(id)!), box: id })
    isChanged = true
  }
  return { said: { lives: lives.map((x) => x.said), notHere: notHere.map((x) => x.said) }, isChanged }
}
