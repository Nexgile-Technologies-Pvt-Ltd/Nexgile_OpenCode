import { redactSecretsInText } from '@nexgile/redaction';
import { withoutEscapes } from './markdown-escapes.ts';

/** The redaction of secrets for Markdown, in which `ghp_a1B2` can stand as `ghp\_a1B2`. A text that holds no secret comes back as it was written. */
export function redactSecretsInMarkdown(text: string): string {
  const read = withoutEscapes(text);
  const clean = redactSecretsInText(read);
  return clean === read ? text : clean;
}
