/**
 * LNG-3: the language an agent writes a document in, and what keeps a document's own language when it answers with a
 * whole new text. Pure and browser-safe.
 */
import { EARS_LANGUAGES, plainWords, proseLanguage, SPEC_LANGUAGES, writtenLanguage, type SpecLanguage } from './ears-languages.ts';
import { parseRequirementsMd } from './ears.ts';
import { hasOwnText } from './starter-text.ts';
import { withoutEnd } from './text-ends.ts';

/** A document as its language is worked out: its kind (`requirements`, `design`, a steering document …) and its text. */
export interface LanguageDocument {
  kind: string;
  markdown: string;
}

const hasCriteria = (kind: string) => kind === 'requirements' || kind === 'bugfix';
const FENCED = /^ {0,3}(`{3,}(?!`)|~{3,}(?!~))[^\n]*\n[\s\S]*?^ {0,3}\1[^\n]*$/gm;

/** The language of the headings that hold a feature's requirements and rules, or null: a new page has no other words yet. */
function headingLanguage(markdown: string): SpecLanguage | null {
  for (const [, heading] of markdown.replace(FENCED, '').matchAll(/^ {0,3}#{2,6}[ \t]+(.+)$/gm)) {
    const words = plainWords(withoutEnd(heading!, ' \t#'));
    const found = SPEC_LANGUAGES.find((language) => {
      const { requirements, criteria, behaviourRules } = EARS_LANGUAGES[language].headings;
      return new RegExp(`^(?:${requirements.read}|${criteria.read}|${behaviourRules.read})$`, 'iu').test(words);
    });
    if (found && found !== 'en') return found;
  }
  return null;
}

/**
 * The language `document` is written in: requirements and a bug report say it or show it (`documentLanguage`); any
 * other document shows it in text of its own (a starting text with nothing added does not count), the page of a feature
 * else in its headings; else it follows its
 * spec's requirements or bug report (among `others`), else the project's language.
 */
export function writingLanguageOf(document: LanguageDocument, others: readonly LanguageDocument[], project: SpecLanguage): SpecLanguage {
  if (hasCriteria(document.kind)) return parseRequirementsMd(document.markdown, { language: project }).language ?? project;
  const own = hasOwnText(document.markdown) ? proseLanguage(document.markdown.replace(FENCED, '').replace(/`[^`\n]*`/g, '')) : null;
  if (own) return own;
  const headings = document.kind === 'feature' ? headingLanguage(document.markdown) : null;
  if (headings) return headings;
  const base = others.find((other) => hasCriteria(other.kind));
  return base ? writingLanguageOf(base, [], project) : project;
}

/** Where the text starts below the front matter that says a document's language, with the blank lines after it; 0 without one. */
function languageFrontMatterEnd(markdown: string): number {
  const written = writtenLanguage(markdown);
  if (!written) return 0;
  const lines = markdown.split(/(?<=\n)/);
  let end = written.endLine;
  while (end < lines.length && lines[end]!.trim() === '') end++;
  return lines.slice(0, end).join('').length;
}

/**
 * An agent's whole new text for a requirements document or a bug report, with the front matter of the document it is
 * for: an answer that leaves out the line that says the language does not take it away, and one that writes another or a
 * new one does not suggest it, since front matter takes no suggestions. The language is a person's choice (the Checks tab).
 */
export function keepLanguageFrontMatter(base: string, reply: string): string {
  const own = reply.slice(languageFrontMatterEnd(reply)).replace(/^\ufeff?\s*(?=\S)/, '');
  return base.slice(0, languageFrontMatterEnd(base)).replace(/^\ufeff/, '') + own;
}
