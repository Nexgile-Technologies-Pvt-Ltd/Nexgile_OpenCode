/**
 * Whether a document of a spec is still the text it started with, or holds a blank of it that nobody filled in: there
 * is nothing to approve yet. The blanks are the EARS placeholders (`<system>`) and the `<…>` hints of the built-in
 * starter text of that document (`buildStarterDocument`), such as those of a bug report. A starter of headings alone
 * has none: such a document is started once it has a line of its own (`hasOwnText`). The tasks of a bug fix start as a
 * plan that can be used as it is. Inside backticks a blank is text.
 * Pure and browser-safe.
 */
import type { DesignLevel } from './flows.ts';
import { findTemplatePlaceholders, withoutCodeSpans } from './placeholders.ts';
import { buildStarterDocument } from './starter-documents.ts';
import { hasOwnText } from './starter-text.ts';
import type { SpecDocKind, SpecType } from './types.ts';

const HINT = /<\p{L}[^<>\n]*>/gu;

export function isStarterLeft(kind: SpecDocKind, markdown: string, spec: { type: SpecType; designLevel?: DesignLevel }): boolean {
  const starter = buildStarterDocument(kind, '', undefined, spec.type, spec.designLevel);
  if (!hasOwnText(markdown) || findTemplatePlaceholders(markdown).length > 0) return true;
  const hints = new Set(starter.match(HINT) ?? []);
  return markdown.split('\n').some((line) => (withoutCodeSpans(line).match(HINT) ?? []).some((hint) => hints.has(hint)));
}
