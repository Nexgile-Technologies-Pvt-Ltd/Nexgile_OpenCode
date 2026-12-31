/**
 * The redaction of secrets, as it always was here. The code is in `packages/redaction`, which imports nothing, so that
 * a program without `@nexgile/shared` (the Runtime of ADR 0033, through `@nexgile/db`) uses the same rules.
 */
import { redactSecretsInText } from '@nexgile/redaction';
import { withoutEscapes } from './markdown-escapes.ts';

export * from '@nexgile/redaction';

/** The same for Markdown, in which `ghp_a1B2` can stand as `ghp\_a1B2`. A text that holds no secret comes back as it was written. */
export function redactSecretsInMarkdown(text: string): string {
  const read = withoutEscapes(text);
  const clean = redactSecretsInText(read);
  return clean === read ? text : clean;
}
