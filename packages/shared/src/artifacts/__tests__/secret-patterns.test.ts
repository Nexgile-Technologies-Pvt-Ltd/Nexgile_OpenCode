/** The credential shapes on their own (`secret-patterns.ts`), as a browser runs them. */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { credentialsInText } from '../secret-patterns.ts';
import { findSecretsInContent } from '../secret-check.ts';

// made up, and put together here so that no scan of this file takes one for a key
const AWS = ['AKIA', 'QWERTYUIOPASDFGH'].join('');
const GITHUB = ['ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');

describe('credentialsInText', () => {
  test('names the rule and the line, never the value; each rule once, at its first line', () => {
    const text = `name: X\nsign_in: ${AWS}\nnote: ${AWS}\ncontract: https://shop:h4rdT0guess@api.cardway.test/v2\n`;
    const found = credentialsInText(text);
    expect(found.map(f => [f.rule, f.line])).toEqual([['secret.aws-access-key', 2], ['secret.url-credentials', 4]]);
    expect(JSON.stringify(found)).not.toContain(AWS);
    expect(JSON.stringify(found)).not.toContain('h4rdT0guess');
  });

  test('the kind of a sign-in and a placeholder are not credentials', () => {
    for (const text of ['', 'sign_in: OAuth client credentials', 'sign_in: a key in the setting CARDWAY_KEY', 'sign_in: Bearer token in the header', 'https://user:password@api.test/', 'https://docs.cardway.test/charges']) expect(credentialsInText(text)).toEqual([]);
  });

  test('says of a text what the check of a document says', () => {
    const text = `a\n${GITHUB}\n${AWS}`;
    expect(credentialsInText(text).map(f => ({ ...f, place: { in: 'content' } }))).toEqual(findSecretsInContent(text) as never);
  });

  test('imports no Node module', async () => {
    const built = await Bun.build({ entrypoints: [fileURLToPath(new URL('../secret-patterns.ts', import.meta.url))], target: 'browser' });
    const code = await built.outputs[0]!.text();
    expect(code).not.toMatch(/node:|require\(|Buffer|process\./);
  });
});
