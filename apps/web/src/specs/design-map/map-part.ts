/**
 * The map for somebody with a role on a part of the project (DGN-4), made from the `part` of `specs.mapFeatures.get`: the parts that their features live on
 * have a name, and of each other one there is a box without a word, so that they see where theirs stand in the whole. Pure.
 */
import type { DesignMap, DesignMapBox, MapPart } from '@nexgile/platform-client'

/** A box of which this person is told nothing. */
export const isUnnamed = (box: Pick<DesignMapBox, 'name'>): boolean => box.name === ''

/** As the map of a system that says nothing else, so that it is laid out, drawn and read as every other map is. */
export function systemOfPart(part: MapPart): DesignMap {
  return {
    level: 'system', documents: [], waiting: [], decisions: [], marks: [], features: [], others: [], differences: [], shows: [], release: null, failed: [], truncated: false,
    arrows: part.arrows,
    boxes: part.boxes.map(({ id, name, kind, place }): DesignMapBox => ({
      id, name: name ?? '', kind: kind ?? 'service', place, level: 'part', line: null, parent: null, state: 'unknown', differences: 0, missing: 0, decided: 0, checkedAt: null, work: [], workCount: 0, tests: null, since: null, pieces: 0,
      usedBy: 0, documents: [], component: null, code: [], changes: [],
    })),
  }
}
