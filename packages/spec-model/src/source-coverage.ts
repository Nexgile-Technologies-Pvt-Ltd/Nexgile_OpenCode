/**
 * TRC-7: which requirements of a document nobody has named a source for.
 *
 * A requirement has a source when one stands on it or on any place inside it: a criterion, or a heading of its own. The
 * browser (Checks and Sources tab), the checks of the API, the project's home and the agent all ask these functions, with
 * the places that have a source (`requirement_sources`), so their numbers are the same. Pure and browser-safe.
 *
 * Only a requirements document is counted: a bug report describes a fault, and how far a feature's rules can be relied on
 * is said by `rule-certainty.ts`. A requirement that is still the template's, with placeholders in its title and in every
 * criterion, is not one yet.
 */

import { findTemplatePlaceholders } from './placeholders.ts';
import { sourceAnchorsOf, writtenAnchorId, type SourceAnchor } from './source-anchors.ts';

/** A requirement, and every place a source of it can stand on. */
export interface RequirementPlaces {
  /** Its anchor: `3`, `REQ-CHK-003`, `3~2` for the second one with the number 3. */
  id: string;
  title: string;
  /** 1-based line of its heading. */
  line: number;
  /** Itself, its criteria and the headings inside it. */
  places: readonly string[];
}

const untouched = (text: string) => findTemplatePlaceholders(text).length > 0;

/** The requirements among the places of a requirements document (`sourceAnchorsOf`), in the order of the text. */
export function requirementsAmong(anchors: readonly SourceAnchor[]): RequirementPlaces[] {
  const out: RequirementPlaces[] = [];
  let next = 0;
  for (const requirement of anchors) {
    next++;
    if (requirement.kind !== 'requirement') continue;
    const inside: SourceAnchor[] = [];
    for (let i = next; i < anchors.length && anchors[i]!.line <= requirement.endLine && anchors[i]!.kind !== 'requirement'; i++) inside.push(anchors[i]!);
    const criteria = inside.filter((a) => a.kind === 'criterion');
    if (untouched(requirement.text) && criteria.every((c) => untouched(c.text))) continue;
    out.push({ id: requirement.id, title: requirement.text, line: requirement.line, places: [requirement.id, ...inside.map((a) => a.id)] });
  }
  return out;
}

/** The requirements of a requirements document, in the order of the text. */
export const requirementPlacesOf = (markdown: string): RequirementPlaces[] => requirementsAmong(sourceAnchorsOf(markdown, 'requirements'));

/** Of `requirements`, those without a source; `sourced` are the places that have one. */
export function withoutSource(requirements: readonly RequirementPlaces[], sourced: ReadonlySet<string>): RequirementPlaces[] {
  return requirements.filter((r) => !r.places.some((place) => sourced.has(place)));
}

export const SPEC_NO_SOURCE = 'SPEC_NO_SOURCE';

/** The finding's words, in English; `id` is what the document writes (`3`, `REQ-CHK-003`). */
export const noSourceMessage = (id: string): string => `Requirement ${writtenAnchorId(id).id} has no source: neither it nor any of its criteria says where it comes from.`;
