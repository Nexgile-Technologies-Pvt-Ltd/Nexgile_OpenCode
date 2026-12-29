/**
 * SGN-6: the text of one requirement apart from the document it stands in, for one that several projects use
 * (docs/specs/shared-requirements.md).
 *
 * - `requirementTextOf` cuts it out: its heading and everything under it, up to the next heading of its level.
 * - `placedAs` writes it for another document: with the ID it has there, the level of its headings there, and the word
 *   for "Requirement" in that document's language. What the text says of itself (`REQ-SEC-003`, `AC-SEC-003.2`,
 *   `Requirement 3.2`) names the new ID too. Every other word stays.
 * - `sharingProblem` says why a requirement cannot be shared: the text must hold for a reader who can open nothing else of
 *   the project, so a picture, an embedded file, or a link to a document or a file of the project keeps it from that.
 *
 * Pure and browser-safe.
 */
import { EARS_LANGUAGES, SPEC_LANGUAGES, type SpecLanguage } from './ears-languages.ts';
import { headingOf, specLines, type SpecLine } from './grammar/spec/lines.ts';
import { parseRequirements } from './grammar/spec/requirements.ts';
import { criterionIdFor, isStableRequirementId, requirementHeadingText } from './requirement-ids.ts';
import { resolveSourceAnchor, sourceAnchorsOf, writtenAnchorId } from './source-anchors.ts';
import { replaceCodeSpans } from './text-ends.ts';

/** The longest requirement that can be shared, in characters. */
export const SHARED_REQUIREMENT_MAX_CHARS = 20_000;

export interface RequirementText {
  /** `3`, `REQ-SEC-003`: as its heading has it. */
  id: string;
  title: string;
  /** The level of its heading, 2 to 4. */
  level: number;
  /** Its heading and all lines under it, with LF line endings, without blank lines or a rule at the end. */
  markdown: string;
}

/** Where a requirement's text is written. */
export interface RequirementPlaceText {
  id: string;
  level: number;
  /** The language of the document: of the word before a number. */
  language: SpecLanguage;
}

/** Why a requirement cannot be shared. */
export type SharingProblem = 'not_found' | 'repeated' | 'too_long' | 'not_only_text';

const RULE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** The requirements of one document, which is read once however many of them are asked for. */
export interface RequirementTexts {
  /** The requirement `id` (`3`, `REQ-SEC-003`; `3~2` for the second with that number), or null. */
  text(id: string): RequirementText | null;
  /** Why the requirement `id` cannot be shared; null when it can. */
  problem(id: string): SharingProblem | null;
}

export function requirementTextsOf(markdown: string): RequirementTexts {
  const places = sourceAnchorsOf(markdown, 'requirements');
  const all = specLines(markdown);
  const placeOf = (id: string) => {
    const place = resolveSourceAnchor(id, places);
    return place?.kind === 'requirement' ? place : null;
  };
  const text = (id: string): RequirementText | null => {
    const place = placeOf(id);
    if (!place) return null;
    const lines = all.slice(place.line - 1, place.endLine);
    while (lines.length > 1 && (lines.at(-1)!.text.trim() === '' || (!lines.at(-1)!.fenced && RULE.test(lines.at(-1)!.text)))) lines.pop();
    return { id: writtenAnchorId(place.id).id, title: place.text, level: headingOf(lines[0]!)?.level ?? 2, markdown: `${lines.map((l) => l.text).join('\n')}\n` };
  };
  return {
    text,
    problem(id) {
      const place = placeOf(id);
      if (!place) return 'not_found';
      if (place.repeated) return 'repeated';
      const { markdown: own } = text(id)!;
      if (Array.from(own).length > SHARED_REQUIREMENT_MAX_CHARS) return 'too_long';
      return onlyText(own) ? null : 'not_only_text';
    },
  };
}

export const requirementTextOf = (markdown: string, id: string): RequirementText | null => requirementTextsOf(markdown).text(id);

const IMAGE_OR_EMBED = /!\[(?:(?!!\[)[^\]])*\]\s*[([]|\{embed\}|<(?:img|iframe|video|object|embed)\b/i;
/** `#[[file:docs/rules.md]]`, `#[[folder:…]]`. */
const REFERENCE = /#\[\[(?:(?!#\[\[)[^\]\n])+\]\]/;
const LINK = /\]\(\s*<?([^)\s>]*)/g;
const LINK_DEFINITION = /^ {0,3}\[[^\]\n]+\]:\s*<?(\S*?)>?(?:\s|$)/;
const OUTSIDE = /^(?:https?:|mailto:|tel:)/i;
/** The whole address of a page or a file of a project, as people copy it from the browser: `https://…/o/acme/specs/PLAT/…`. */
const INTO_PROJECT = /https?:\/\/[^\s/?#()<>]+\/(?:o\/[^\s/?#()<>]+\/specs\/[A-Z][A-Z0-9]{1,5}(?![\w-])|api\/v1\/orgs\/)/;

/** A line without its inline code. */
const withoutCode = (line: string) => replaceCodeSpans(line, () => '``', 'last');

function onlyText(markdown: string): boolean {
  return specLines(markdown).every(({ fenced, text }) => {
    if (fenced) return true;
    const line = withoutCode(text);
    if (IMAGE_OR_EMBED.test(line) || REFERENCE.test(line) || INTO_PROJECT.test(line)) return false;
    const definition = LINK_DEFINITION.exec(line);
    return [...line.matchAll(LINK), ...(definition ? [definition] : [])].every((link) => OUTSIDE.test(link[1]!));
  });
}

/** Why the requirement `id` of a document cannot be shared; null when it can. */
export const sharingProblem = (markdown: string, id: string): SharingProblem | null => requirementTextsOf(markdown).problem(id);

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REQUIREMENT_WORDS = SPEC_LANGUAGES.map((language) => escaped(EARS_LANGUAGES[language].headings.requirement.text)).join('|');

/** What the text says of its own requirement, with the new ID. */
function ownNames(id: string, place: RequirementPlaceText): (text: string) => string {
  const word = EARS_LANGUAGES[place.language].headings.requirement.text;
  const requirement = isStableRequirementId(place.id) ? place.id : `${word} ${place.id}`;
  const criterion = (item: string) => (isStableRequirementId(place.id) ? criterionIdFor(place.id, item) : `${word} ${place.id}.${item}`);
  if (isStableRequirementId(id)) {
    const written = new RegExp(`(?<![\\w-])(?:${escaped(id)}(?![\\w-])|${escaped(id.replace(/^REQ-/i, 'AC-'))}\\.(\\d{1,4})(?![\\w-]))`, 'gi');
    return (text) => text.replace(written, (_, item?: string) => (item === undefined ? requirement : criterion(item)));
  }
  const written = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${REQUIREMENT_WORDS})\\s+${escaped(id)}(?:\\.(\\d{1,4}))?(?![\\p{L}\\p{N}-]|\\.\\d)`, 'giu');
  return (text) => text.replace(written, (_, item?: string) => (item === undefined ? requirement : criterion(item)));
}

/** The number a criterion's line writes out: `3.2 WHEN …`, `- AC-SEC-003.2: WHEN …`, `2. AC-SEC-003.2: WHEN …`. */
const WRITTEN_ITEM = /^( {0,3}\d+[.)][ \t]+)?( ?(?:[-*+][ \t]+)?)(\*\*|__)?(?:\d+|AC-[A-Z0-9-]+)\.(\d{1,4})(?:\*\*|__)?([.):]?)(?:\*\*|__)?([ \t]+)/i;

/** A requirement as it stands in another document: see the file comment. */
export function placedAs(requirement: Pick<RequirementText, 'id' | 'title' | 'level' | 'markdown'>, place: RequirementPlaceText): string {
  const rename = ownNames(requirement.id, place);
  const criteria = new Set(parseRequirements(requirement.markdown).requirements[0]?.criteria.map((c) => c.line) ?? []);
  const deeper = place.level - requirement.level;
  const lines = specLines(requirement.markdown).map((line) => {
    if (line.number === 1) return `${'#'.repeat(place.level)} ${requirementHeadingText(place.id, rename(requirement.title), place.language)}`.trimEnd();
    if (line.fenced) return line.text;
    const heading = headingOf(line);
    if (heading) return `${'#'.repeat(Math.min(6, Math.max(1, heading.level + deeper)))} ${rename(heading.text)}`.trimEnd();
    if (!criteria.has(line.number)) return rename(line.text);
    const rest = line.text.replace(WRITTEN_ITEM, (_, listed: string | undefined, bullet: string, bold: string | undefined, item: string, stop: string, space: string) => {
      // a list has its own numbers: only a stable ID is written after them
      if (listed && !isStableRequirementId(place.id)) return listed;
      return `${listed ?? ''}${bullet}${bold ?? ''}${criterionIdFor(place.id, item)}${stop}${bold ?? ''}${space}`;
    });
    return rename(rest);
  });
  return lines.join('\n');
}

/** Whether two texts of a requirement say the same, whatever ID, level and language of its heading each has. */
export function sameRequirement(a: RequirementText, b: RequirementText): boolean {
  const words = (r: RequirementText) => placedAs(r, { id: '1', level: 3, language: 'en' }).split('\n').map((line) => line.trimEnd()).join('\n').trimEnd();
  return words(a) === words(b);
}
