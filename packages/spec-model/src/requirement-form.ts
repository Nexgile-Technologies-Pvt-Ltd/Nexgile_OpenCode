/**
 * The form of a requirement (DPH-1), the same on the page of a change (`requirements.md`) and on the page of a feature:
 *
 * ```
 * ### REQ-MAT-001: Match a line to an order      (or "Requirement 3: …" on the page of a change)
 *
 * **User Story:** As a clerk, I want each line matched to its order, so that I only look at the ones left over.
 *
 * #### Acceptance Criteria
 *
 * 1. WHEN a line has the number of an order THEN THE system SHALL match it     → AC-MAT-001.1
 * 2. …
 * ```
 *
 * This module knows its parts: the heading, the story and the word that opens the criteria, in every language of the
 * specs. `grammar/spec/requirements.ts` reads the page of a change with it, `feature-rules.ts` the page of a feature.
 * Pure and browser-safe.
 */
import { englishRequirementHeading, isTranslatedCriteriaLabel, isTranslatedHeading, plainWords, translatedHeadingSource, translatedUserStory } from './ears-languages.ts';
import { STABLE_CRITERION_ID_SOURCE, STABLE_REQUIREMENT_ID_SOURCE } from './requirement-ids.ts';

const REQUIREMENT_HEADING = new RegExp(
  `^(?:requirement\\s+(\\d+)\\b|(?:requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-]))\\s*(?:[:.\\-–—]\\s*)?(?!\\s)(.*)$`,
  'i',
);

/** A requirement's heading as its number (`3`, or `REQ-CHK-003` in capitals) and its title, in any language; null for any other heading. */
export function requirementHeadingOf(text: string): { id: string; title: string } | null {
  const m = REQUIREMENT_HEADING.exec(text) ?? REQUIREMENT_HEADING.exec(englishRequirementHeading(text));
  if (!m) return null;
  return { id: m[1] !== undefined ? String(Number(m[1])) : m[2]!.toUpperCase(), title: (m[3] ?? '').trim() };
}

const CRITERIA_HEADING = /^acceptance\s+criteria\b/i;
const CRITERIA_LABEL = /^\s*(?:\*\*|__)acceptance\s+criteria:?(?:\*\*|__):?\s*$/i;
const USER_STORY = /^\s*(?:\*\*|__)user\s+story:?(?:\*\*|__):?\s*(?!\s)(.*)$/i;

/** Whether a heading's text opens the criteria of the requirement above it. */
export const opensCriteria = (text: string): boolean => CRITERIA_HEADING.test(text) || isTranslatedHeading('criteria', text);
/** Whether a line is only the bold label of the criteria (`**Acceptance Criteria:**`). */
export const isCriteriaLabel = (line: string): boolean => CRITERIA_LABEL.test(line) || isTranslatedCriteriaLabel(line);
/** The user story that a line of a change holds, without its label, or null. */
export const userStoryOf = (line: string): string | null => USER_STORY.exec(line)?.[1]?.trim() ?? translatedUserStory(line)?.trim() ?? null;

// ── the page of a feature ──────────────────────────────────────────────────
// Its other lines are rules in anybody's words, so a word of the form counts only where nothing else can be meant: the
// whole heading, and a label with its colon.

const CRITERIA_WORDS = `(?:acceptance\\s+criteria|${translatedHeadingSource('criteria')})`;
const STORY_WORDS = `(?:user\\s+story|${translatedHeadingSource('userStory')})`;
const WHOLE_CRITERIA_HEADING = new RegExp(`^${CRITERIA_WORDS}\\s*:?$`, 'iu');
const WHOLE_CRITERIA_LABEL = new RegExp(`^(?:(\\*\\*|__)${CRITERIA_WORDS}\\s*:?\\1\\s*:?|${CRITERIA_WORDS}\\s*:)$`, 'iu');
const STORY_LINE = new RegExp(`^(?:[-*+]\\s+)?(?:(\\*\\*|__)${STORY_WORDS}\\s*(:?)\\s*\\1\\s*(:?)|${STORY_WORDS}\\s*(:))\\s*(.*)$`, 'iu');
/** How a story begins, for a bold label that has no colon. */
const STORY_START = /^(?:as an?|als|en tant que)(?![\p{L}\p{N}])/iu;
/** Any word of the form: a page without one has no requirement in this form. */
const ANY_WORD = /crit|krit|stor(?:y|ies)|geschichte|utilisateur/i;

/** Whether a text can have a requirement in this form at all (a quick look, for pages that have none). */
export const mayHaveRequirementForm = (markdown: string): boolean => ANY_WORD.test(markdown);
/** Whether a heading of a feature (its words, without marks) is the one above the criteria of a requirement. */
export const isWholeCriteriaHeading = (text: string): boolean => WHOLE_CRITERIA_HEADING.test(plainWords(text));
/** Whether a line of a feature is only the label of the criteria. */
export const isWholeCriteriaLabel = (line: string): boolean => WHOLE_CRITERIA_LABEL.test(plainWords(line));

/** What a line of a feature says after the label of a user story ('' for the label alone), or null for any other line. */
export function storyLineOf(line: string): string | null {
  const m = STORY_LINE.exec(plainWords(line));
  if (!m) return null;
  const story = m[5]!.trim();
  return m[2] || m[3] || m[4] || STORY_START.test(story) ? story : null;
}

const LEADING_CRITERION_ID = new RegExp(`^(?:\\*\\*|__)?(${STABLE_CRITERION_ID_SOURCE})(?![\\w-])(?:\\*\\*|__)?[ \\t]*[:.)\\u2013\\u2014-]?(?:\\*\\*|__)?[ \\t]*`, 'i');

/** `AC-MAT-001.2: WHEN …` as the number that is written there, what stands before the words (`lead`) and the words. */
export function splitCriterionId(source: string): { id: string | null; lead: string; rest: string } {
  const m = LEADING_CRITERION_ID.exec(source);
  return m ? { id: m[1]!.toUpperCase(), lead: m[0], rest: source.slice(m[0].length) } : { id: null, lead: '', rest: source };
}

// ── criteria with the number of their requirement in front ─────────────────

/** `1.2. WHEN …`, `- **1.2** WHEN …`, `1.2) WHEN …`: no list in Markdown, so a page shows all of them as one block of text. */
const COUNTED = /^([ \t]*)(?:[-*+][ \t]+)?(\*\*|__)?(\d{1,3})\.(\d{1,3})([.):]?)(?:\2([.):]?))?[ \t]+(?=\S)/;
const MAY_BE_COUNTED = /^[ \t]*(?:[-*+][ \t]+)?(?:\*\*|__)?\d{1,3}\.1(?!\d)/m;
const HEADING_LINE = /^ {0,3}#{1,6}[ \t]+(.*)$/s;
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * The criteria that somebody numbered with their requirement (`1.1.`, `1.2.` …, as agents like to do) as the numbered list
 * that they are meant to be: `1.`, `2.`. Every line stays in its place. Only what counts up from one directly below the
 * heading or the label of the criteria is one; a sentence that begins with `2.5 EUR` is none.
 */
export function countedCriteria(markdown: string): string {
  if (!MAY_BE_COUNTED.test(markdown)) return markdown;
  const lines = markdown.split('\n');
  let fence: string | null = null;
  /** The number that comes next; 1: nothing stands below the heading yet. Null: these criteria are no such list. */
  let next: number | null = null;
  let of = '';
  lines.forEach((line, i) => {
    const f = FENCE_LINE.exec(line);
    if (fence !== null) {
      if (f && f[1]!.startsWith(fence) && line.trim() === f[1]) fence = null;
      return;
    }
    if (f) {
      fence = f[1]!;
      if (next === 1) next = null;
      return;
    }
    const heading = HEADING_LINE.exec(line);
    if (heading || isCriteriaLabel(line) || isWholeCriteriaLabel(line)) {
      next = !heading || opensCriteria(plainWords(heading[1]!)) ? 1 : null;
      return;
    }
    if (next === null || !line.trim()) return;
    const m = COUNTED.exec(line);
    const isNext = m !== null && Number(m[4]) === next && (next === 1 || m[3] === of);
    // `1.1 WHEN …` without a sign after the number says what it is only by the next one that goes on
    const goesOn = () => lines.slice(i + 1).find((l) => COUNTED.exec(l)?.[3] === m![3] || HEADING_LINE.test(l));
    if (isNext && (next > 1 || m[5] || m[6] || m[2] || Number(COUNTED.exec(goesOn() ?? '')?.[4]) === 2)) {
      lines[i] = `${m[1]}${next}. ${line.slice(m[0].length)}`;
      of = m[3]!;
      next++;
    } else if (next === 1) next = null;
  });
  return lines.join('\n');
}
