/**
 * The requirements of a page as the list of cases goes through them (`requirement-cases.ts`): each with its story and its
 * criteria, in the order of the text. For a requirements document, and for a feature document, whose rules are
 * requirements too. Pure and browser-safe.
 */
import { headingOf, specLines } from './grammar/spec/lines.ts';
import { sourceAnchorsOf, wordsOf, type SourceAnchor } from './source-anchors.ts';
import { requirementsAmong } from './source-coverage.ts';

/** The kinds of document whose requirements go through the cases. */
export const CASED_DOCUMENT_KINDS = ['requirements', 'feature'] as const;
export const hasCases = (kind: string): boolean => (CASED_DOCUMENT_KINDS as readonly string[]).includes(kind);

export interface CasedCriterion {
  anchor: string;
  text: string;
}

export interface CasedRequirement {
  /** `3`, `REQ-CHK-003`, `3~2` for the second one with the number 3. */
  anchor: string;
  title: string;
  /** 1-based line of its heading. */
  line: number;
  /** What stands between the heading and the first criterion, without headings: `As a customer, I want …`. */
  story: string;
  criteria: readonly CasedCriterion[];
}

/** The requirements of a page; one that is still the template's own text is none. Give `anchors` when they are read already. */
export function casedRequirementsOf(markdown: string, kind: string, anchors: readonly SourceAnchor[] = sourceAnchorsOf(markdown, kind)): CasedRequirement[] {
  if (!hasCases(kind)) return [];
  const byId = new Map(anchors.map((a) => [a.id, a]));
  const requirements = requirementsAmong(anchors);
  if (requirements.length === 0) return [];
  const lines = specLines(markdown);
  return requirements.map(({ id, title, line, places }) => {
    const criteria = places.flatMap((place) => {
      const anchor = byId.get(place)!;
      return anchor.kind === 'criterion' ? [anchor] : [];
    });
    // a requirement without criteria ends where it says, one with them has its story above the first
    const end = criteria.length > 0 ? Math.min(...criteria.map((c) => c.line)) - 1 : byId.get(id)!.endLine;
    const story = lines
      .slice(line, end)
      .filter((l) => !headingOf(l))
      .map((l) => l.text)
      .join('\n')
      .trim();
    return { anchor: id, title, line, story, criteria: criteria.map((c) => ({ anchor: c.id, text: c.text })) };
  });
}

/**
 * All that a requirement says, in one string that stays the same while only marks, spaces or numbers of criteria change:
 * two texts with the same one need not be read twice.
 */
export function wordsOfRequirement({ title, story, criteria }: Pick<CasedRequirement, 'title' | 'story' | 'criteria'>): string {
  return [title, story, ...criteria.map((c) => c.text)].map((text) => wordsOf(text).join(' ')).join('\n');
}
