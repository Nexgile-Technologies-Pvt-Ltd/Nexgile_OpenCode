/**
 * GRN-9: the two ways a requirements document names its requirements and criteria, and the project's writing
 * standard that chooses between them.
 *
 *   numbered  `### Requirement 3: Payment confirmation`, criteria `3.1`, `3.2` (as before)
 *   stable    `### REQ-CHK-003: Payment confirmation`, criteria `AC-CHK-003.1`, `AC-CHK-003.2`
 *
 * Either way an ID is what is written, never a position: a requirement moved above another keeps its ID, and a new
 * one takes the next free number (the highest written plus one), so designs, tasks and tests that cite a criterion
 * keep pointing at it. A stable ID's prefix names the feature (`CHK` for checkout) and may carry a sub-feature's
 * suffix (`REQ-AUTH-PR-001`). The grammar (`grammar/spec/requirements.ts`), `parseRequirementsMd` (`ears.ts`) and the
 * traceability check read both forms, side by side in one document too. Pure and browser-safe.
 *
 * LNG-3: the IDs are the same in every language; only the word before a number changes (`### Anforderung 3: …`).
 */
import { DEFAULT_SPEC_LANGUAGE, EARS_LANGUAGES, labelled, type SpecLanguage } from './ears-languages.ts';
import { plainLetters } from './plain-letters.ts';

/** How a project's new requirements documents name requirements: `Requirement 3` or `REQ-<PREFIX>-003`. */
export const REQUIREMENT_ID_STYLES = ['numbered', 'stable'] as const;
export type RequirementIdStyle = (typeof REQUIREMENT_ID_STYLES)[number];

/**
 * A project's writing standard for requirements documents (Project settings, Templates): the ID style, whether the
 * template has a **Terminology** section (before the requirements) and a **Behaviour and rules** section (after), and
 * the language of the project's documents (LNG-3). Off and English by default: a project that never changed it writes
 * exactly what it wrote before.
 */
export interface RequirementsStandard {
  requirementIds: RequirementIdStyle;
  terminology: boolean;
  behaviourRules: boolean;
  /** LNG-3: the language new documents start in and the agent writes; absent: English. */
  language?: SpecLanguage;
}

export const DEFAULT_REQUIREMENTS_STANDARD: Readonly<Required<RequirementsStandard>> = Object.freeze({
  requirementIds: 'numbered',
  terminology: false,
  behaviourRules: false,
  language: DEFAULT_SPEC_LANGUAGE,
});

export function isDefaultRequirementsStandard(standard: RequirementsStandard | undefined | null): boolean {
  return !standard || (standard.requirementIds === 'numbered' && !standard.terminology && !standard.behaviourRules && (standard.language ?? DEFAULT_SPEC_LANGUAGE) === DEFAULT_SPEC_LANGUAGE);
}

/** A prefix as a regular expression source: segments of a capital letter then capitals and digits, joined by `-`. */
const PREFIX = '[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*';

/** `REQ-CHK-003`, as a source for other expressions (match it case-insensitively; IDs are kept in capitals). */
export const STABLE_REQUIREMENT_ID_SOURCE = `REQ-${PREFIX}-\\d{1,6}`;
/** `AC-CHK-003.1`, as a source for other expressions. */
export const STABLE_CRITERION_ID_SOURCE = `AC-${PREFIX}-\\d{1,6}\\.\\d{1,4}`;

const STABLE_REQUIREMENT = new RegExp(`^REQ-(${PREFIX})-(\\d{1,6})$`, 'i');
const STABLE_CRITERION = new RegExp(`^AC-(${PREFIX})-(\\d{1,6})\\.(\\d{1,4})$`, 'i');

/** A prefix a person may choose: 1 to 4 segments of 1 to 10 capitals and digits, each starting with a capital (`CHK`, `AUTH-PR`). */
export const ID_PREFIX_REGEX = /^[A-Z][A-Z0-9]{0,9}(?:-[A-Z][A-Z0-9]{0,9}){0,3}$/;

export interface StableRequirementId {
  /** `CHK`, `AUTH-PR`. */
  prefix: string;
  number: number;
  /** The number as written (`003`), so the criteria keep its width. */
  digits: string;
}

/** `REQ-CHK-003` (any case) as its parts, or null when it is not a stable requirement ID. */
export function parseStableRequirementId(text: string): StableRequirementId | null {
  const m = STABLE_REQUIREMENT.exec(text.trim());
  if (!m) return null;
  return { prefix: m[1]!.toUpperCase(), number: Number(m[2]), digits: m[2]! };
}

export function isStableRequirementId(text: string): boolean {
  return STABLE_REQUIREMENT.test(text.trim());
}

/** `AC-CHK-003.1` (any case) as the requirement it belongs to (`REQ-CHK-003`) and its item, or null. */
export function parseStableCriterionId(text: string): { requirementId: string; item: number } | null {
  const m = STABLE_CRITERION.exec(text.trim());
  if (!m) return null;
  return { requirementId: `REQ-${m[1]!.toUpperCase()}-${m[2]}`, item: Number(m[3]) };
}

const WRITTEN_CRITERION_ID = new RegExp(`^(?:\\*\\*|__)?${STABLE_CRITERION_ID_SOURCE}(?:\\*\\*|__)?[.):]?(?:\\*\\*|__)?\\s+`, 'i');

/** The stable ID that a criterion's text starts with, as it is written there (`AC-CHK-003.1: `, `**AC-CHK-003.1:** `), or ''. */
export const writtenCriterionId = (text: string): string => WRITTEN_CRITERION_ID.exec(text)?.[0] ?? '';

/** A criterion ID written in either form, as the grammar keeps it: `AC-…` in capitals, anything else as it is. */
export function normalizeCriterionId(text: string): string {
  return STABLE_CRITERION.test(text) ? text.toUpperCase() : text;
}

/** The ID of item `item` of a requirement: `3.2` under `3`, `AC-CHK-003.2` under `REQ-CHK-003`. */
export function criterionIdFor(requirementId: string, item: number | string): string {
  const stable = parseStableRequirementId(requirementId);
  return stable ? `AC-${stable.prefix}-${stable.digits}.${item}` : `${requirementId}.${item}`;
}

/** `REQ-CHK-004`: the number zero-padded to `width` digits (three, as 8090's standard writes them). */
export function formatStableRequirementId(prefix: string, number: number, width = 3): string {
  return `REQ-${prefix}-${String(number).padStart(width, '0')}`;
}

/** The heading text of a requirement: `Requirement 4: Title` or `REQ-CHK-004: Title`; in French `Exigence 4 : titre`. */
export function requirementHeadingText(id: string, title: string, language: SpecLanguage = 'en'): string {
  return labelled(language, isStableRequirementId(id) ? id : `${EARS_LANGUAGES[language].headings.requirement.text} ${id}`, title);
}

/** The style a document's requirement IDs are written in: stable once any is, numbered once any is, else null. */
export function requirementIdStyleOf(ids: readonly string[]): RequirementIdStyle | null {
  if (ids.some(isStableRequirementId)) return 'stable';
  if (ids.some((id) => /^\d+$/.test(id))) return 'numbered';
  return null;
}

/** The prefix most of a document's stable IDs use (the first written on a tie), or null without one. */
export function documentIdPrefix(ids: readonly string[]): string | null {
  const counts = new Map<string, number>();
  for (const id of ids) {
    const stable = parseStableRequirementId(id);
    if (stable) counts.set(stable.prefix, (counts.get(stable.prefix) ?? 0) + 1);
  }
  let best: string | null = null;
  for (const [prefix, count] of counts) if (best === null || count > counts.get(best)!) best = prefix;
  return best;
}

/**
 * The next free requirement ID of a document whose requirements have `ids`: the highest number written plus one, so an
 * ID never comes back after its requirement was deleted and never changes when one is moved. Stable IDs take
 * `prefix`, else the document's own (`documentIdPrefix`), else `fallbackPrefix`, and keep the widest number written
 * (at least three digits).
 */
export function nextRequirementId(
  ids: readonly string[],
  options: { style: RequirementIdStyle; prefix?: string | null; fallbackPrefix?: string },
): string {
  if (options.style === 'numbered') {
    const numbers = ids.filter((id) => /^\d+$/.test(id)).map(Number);
    return String((numbers.length ? Math.max(...numbers) : 0) + 1);
  }
  const prefix = options.prefix || documentIdPrefix(ids) || options.fallbackPrefix || 'REQ';
  let max = 0;
  let width = 3;
  for (const id of ids) {
    const stable = parseStableRequirementId(id);
    if (!stable || stable.prefix !== prefix) continue;
    max = Math.max(max, stable.number);
    width = Math.max(width, stable.digits.length);
  }
  return formatStableRequirementId(prefix, max + 1, width);
}

const STOP_WORDS: Readonly<Record<SpecLanguage, ReadonlySet<string>>> = {
  en: new Set(['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'with', 'by', 'or']),
  // without accents, as the words are when they are looked up
  de: new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einer', 'und', 'oder', 'fur', 'mit', 'von', 'vom', 'zu', 'zum', 'zur', 'im', 'in', 'am', 'an', 'auf', 'bei']),
  fr: new Set(['le', 'la', 'les', 'l', 'un', 'une', 'des', 'de', 'du', 'd', 'et', 'ou', 'a', 'au', 'aux', 'en', 'dans', 'par', 'pour', 'sur', 'avec']),
};
const VOWELS = new Set(['A', 'E', 'I', 'O', 'U']);

/**
 * A prefix for a spec or feature named `name`: the initials of up to four words (`Password reset` → `PR`), or for one
 * word its first letter and the next consonants it does not yet have (`Checkout` → `CHK`, `Search` → `SRC`). Only
 * the letters A to Z and digits count (accents are dropped), and a word's leading digits are skipped (`2FA setup` →
 * `FS`); a name with no letter gives `SPEC`. People may change it in the document: the IDs written are what count.
 * LNG-3: the words left out are those of `language` (`Zahlung und Rechnung` → `ZR`).
 */
export function idPrefixFromName(name: string, language: SpecLanguage = 'en'): string {
  const words = plainLetters(name)
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .map((w) => w.replace(/^\d+/, ''))
    .filter((w) => w.length > 0);
  const meaningful = words.filter((w) => !STOP_WORDS[language].has(w.toLowerCase()));
  const use = meaningful.length ? meaningful : words;
  if (use.length === 0) return 'SPEC';
  if (use.length > 1) return use.slice(0, 4).map((w) => w[0]).join('');
  const word = use[0]!;
  const out = [word[0]!];
  for (const ch of word.slice(1)) {
    if (out.length === 3) break;
    if (VOWELS.has(ch) || /\d/.test(ch) || out.includes(ch)) continue;
    out.push(ch);
  }
  return out.join('');
}
