/**
 * Filling in a document template (DOC-5): the two placeholders a template may hold, and the function that replaces
 * them. Kept apart from `templates.ts` so `starter-documents.ts` (which `templates.ts` reads for the built-in text)
 * can use it without a cycle.
 */

/** The placeholder a document's title replaces. */
export const TITLE_PLACEHOLDER = '{{title}}';
/** The placeholder a spec's description replaces (empty when the spec was created without one). */
export const DESCRIPTION_PLACEHOLDER = '{{description}}';

/** The values a template's placeholders take. */
export interface TemplateValues {
  title: string;
  description?: string | null;
}

/**
 * A template's text with its placeholders filled in: every `{{title}}` becomes the title and every `{{description}}`
 * the trimmed description (or nothing). Nothing else in the text changes; `$` and the other characters of the values
 * are copied as they are, and a value that holds a placeholder is not filled in again.
 */
export function renderTemplate(template: string, values: TemplateValues): string {
  const description = values.description?.trim() ?? '';
  return template
    .split(TITLE_PLACEHOLDER)
    .map((part) => part.split(DESCRIPTION_PLACEHOLDER).join(description))
    .join(values.title);
}
