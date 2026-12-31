import { describe, expect, test } from 'bun:test';
import { redactSecretsInMarkdown } from '../redaction-in-markdown.ts';

const key = ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');

describe('secrets in Markdown', () => {
  test('a key is found with and without the backslash that Markdown puts before a sign', () => {
    expect(redactSecretsInMarkdown(`Use ${key} for it`)).toBe('Use ghp_[REDACTED] for it');
    expect(redactSecretsInMarkdown(`Use ${key.replace('_', '\\_')} for it`)).toBe('Use ghp_[REDACTED] for it');
    expect(redactSecretsInMarkdown('Password: Winter\\_Garden\\_2026')).toBe('Password: [REDACTED]');
  });
  test('a text without one comes back as it was written', () => {
    const text = 'Set `max\\_rows` to \\*all\\* rows\\.\n\n\\# no heading';
    expect(redactSecretsInMarkdown(text)).toBe(text);
    expect(redactSecretsInMarkdown('')).toBe('');
  });
});
