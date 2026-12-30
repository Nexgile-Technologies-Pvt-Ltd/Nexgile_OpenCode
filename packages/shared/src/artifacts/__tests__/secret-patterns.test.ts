/** The credential shapes on their own (`secret-patterns.ts`), as a browser runs them. */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { credentialLines, credentialsInSheet, credentialsInText, holdsMixedRun, namedPasswordLines, passwordsSaidIn } from '../secret-patterns.ts';
import { findSecretsInContent } from '../secret-check.ts';

// made up, and put together here so that no scan of this file takes one for a key
const AWS = ['AKIA', 'QWERTYUIOPASDFGH'].join('');
const GITHUB = ['ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
const PASSWORD = ['Sup3r', 'Guess9x'].join('');

describe('credentialsInText', () => {
  test('names the rule and the line, never the value; each rule once, at its first line', () => {
    const text = `name: X\nsign_in: ${AWS}\nnote: ${AWS}\ncontract: https://shop:h4rdT0guess@api.cardway.test/v2\n`;
    const found = credentialsInText(text);
    expect(found.map(f => [f.rule, f.line])).toEqual([['secret.aws-access-key', 2], ['secret.url-credentials', 4]]);
    expect(JSON.stringify(found)).not.toContain(AWS);
    expect(JSON.stringify(found)).not.toContain('h4rdT0guess');
  });

  test('the secret half of an AWS key, by its name; no variable, other length or sample of Amazon', () => {
    const secret = ['pL8vN2qR5tY7wZ1xC4bM', '6nK9jH3gF0dSaQ2wE4rT'].join('');
    for (const text of [`aws_secret_access_key = ${secret}`, `AWS_SECRET_ACCESS_KEY=${secret}`, `"awsSecretKey": "${secret}"`]) {
      expect([text, credentialsInText(text).map(f => f.rule)]).toEqual([text, ['secret.aws-secret-key']]);
    }
    const sample = ['wJalrXUtnFEMI/K7MDENG', '/bPxRfiCYEXAMPLEKEY'].join('');
    for (const text of ['AWS_SECRET_ACCESS_KEY=${{ secrets.AWS_SECRET_ACCESS_KEY }}', 'aws_secret_access_key = from the vault', `aws_secret_access_key = ${sample}`, `aws_secret_access_key = ${secret}9`, `sha1 = ${secret}`]) expect([text, credentialsInText(text)]).toEqual([text, []]);
  });

  test("the platform's own tokens, GitLab's, Atlassian's and a webhook's secret; not their prefixes in a sentence", () => {
    const mixed = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V2w3X4y';
    for (const [text, rule] of [
      [`ngp_${mixed}`, 'secret.nexgile-token'], [`ngat_${mixed}`, 'secret.nexgile-token'], [`nrb_${mixed}`, 'secret.nexgile-token'],
      [`glpat-${mixed.slice(0, 20)}`, 'secret.gitlab-token'], [`gldt-${mixed.slice(0, 20)}`, 'secret.gitlab-token'],
      [`ATATT3xFfGF0${mixed}=8B1C2D3E`, 'secret.atlassian-token'], [`ATBB${mixed.slice(0, 32)}`, 'secret.atlassian-token'],
      [`whsec_${mixed.slice(0, 32)}`, 'secret.stripe-webhook'],
    ] as const) {
      expect([text, credentialsInText(`The call went out with ${text}, and came back.`).map(f => f.rule)]).toEqual([text, [rule]]);
    }
    for (const text of ['Tokens begin with ngp_ and are 53 characters long', 'export GITLAB_TOKEN=glpat-<your token>', 'whsec_… is in the vault', 'the glpat-prefixed tokens of 2027', 'ATBB, ATATT and ATCTT are prefixes']) {
      expect([text, credentialsInText(text)]).toEqual([text, []]);
    }
  });

  test('the kind of a sign-in and a placeholder are not credentials', () => {
    for (const text of ['', 'sign_in: OAuth client credentials', 'sign_in: a key in the setting CARDWAY_KEY', 'sign_in: Bearer token in the header', 'https://user:password@api.test/', 'https://docs.cardway.test/charges']) expect(credentialsInText(text)).toEqual([]);
  });

  test('in the sheet of an outside system a password next to its name counts too, and the kind of a sign-in does not', () => {
    for (const text of [`sign_in: password=${PASSWORD}`, `sign_in: coral, password: ${PASSWORD}`, `sign_in: "api key: ${PASSWORD}"`]) {
      expect([text, credentialsInText(text)]).toEqual([text, []]);
      expect(credentialsInSheet(`name: X\r\n${text}\r\n`)).toEqual([{ rule: 'secret.named-password', label: 'a password or a key next to its name', line: 2 }]);
    }
    expect(credentialsInSheet(`name: X\nsign_in: ${AWS}\n`).map(f => [f.rule, f.line])).toEqual([['secret.aws-access-key', 2]]);
    for (const text of ['sign_in: user name and password', 'sign_in: password: in the secret store', 'sign_in: API key: CARDWAY_KEY', 'sign_in: "password: ${CARDWAY_PASSWORD1}"', 'limits:\n  - 100 calls a minute']) expect([text, credentialsInSheet(text)]).toEqual([text, []]);
  });

  test('says of a text what the check of a document says', () => {
    const text = `a\n${GITHUB}\n${AWS}`;
    expect(credentialsInText(text).map(f => ({ ...f, place: { in: 'content' } }))).toEqual(findSecretsInContent(text) as never);
  });

  // Found in #1122: the text of a ticket became `ghp\_…` as Markdown, and was copied with its token
  test('a key is found in Markdown too, where a backslash stands before its signs, on the same line', () => {
    const escaped = (text: string) => text.replace(/[_*+-]/g, '\\$&');
    const secret = ['pL8vN2qR5tY7wZ1xC4bM', '6nK9jH3gF0dSaQ2wE4rT'].join('');
    for (const [value, rule] of [[GITHUB, 'secret.api-token'], [`aws_secret_access_key = ${secret}`, 'secret.aws-secret-key'], ['postgres://shop_app:h4rd_T0guess@db.internal/x', 'secret.url-credentials']] as const) {
      const text = `a \\* b\n\n${escaped(value)}\n${AWS}`;
      expect(text).toContain('\\_');
      expect(credentialsInText(text).map(f => [f.rule, f.line]).sort()).toEqual([[rule, 3], ['secret.aws-access-key', 4]].sort());
      expect(credentialLines(text)).toEqual([{ rule, from: 3, to: 3 }, { rule: 'secret.aws-access-key', from: 4, to: 4 }]);
    }
    expect(namedPasswordLines(['a', `DB\\_API\\_KEY: ${PASSWORD}`])).toEqual([2]);
    // each once, also when both readings show it
    expect(credentialLines(`\\_ ${AWS}`)).toHaveLength(1);
  });

  test('SCP-13: a long run of letters and digits that take turns, as a key of no known shape has; no word, number, id or path', () => {
    const key = ['kd9f31c0', '7a52e84b16'].join('');
    for (const text of [key, `sms.ts:3 holds "${key}"`, `KEY=${key.toUpperCase()}`, `x_${key}_y`, 'c'.repeat(8) + '1a2b3c4d']) expect([text, holdsMixedRun(text)]).toEqual([text, true]);
    const plain = ['', key.slice(0, 15), 'internationalization2026', '20261223200512345678', '01a2a47f-1015-7c3e-9b1a-3f5e7a9c1b2d', 'src/pages/board-tablet.tsx:7', 'REQ-WKB-001 and WKB-1204', 'https://example.test/orders/2026/12/23?page=2', 'version1prototype2board'.slice(0, 17), '修理ボード 2026'];
    for (const text of plain) expect([text, holdsMixedRun(text)]).toEqual([text, false]);
  });

  test('the passwords that a text says, to look for them in another one; rules about passwords, places to fill in and addresses are none', () => {
    const said: Array<[string, string[]]> = [
      ['The admin password is hunter2-staging.', ['hunter2-staging']],
      ['Sign in.\n**Password:** `Ab12cd34`\nPasswort lautet „Sommer-24!“', ['Ab12cd34', 'Sommer-24']],
      ['api key = k1-abcdef, and the password is Right-5678) or, again, password: Right-5678', ['k1-abcdef', 'Right-5678']],
    ];
    for (const [text, values] of said) expect([text, passwordsSaidIn(text)]).toEqual([text, values]);
    for (const text of ['', 'The password is required.', 'The password is 8-character long', 'The token is expired', 'password: $ADMIN_PASSWORD1', 'password: STAGING_ADMIN_PASSWORD', 'the password is https://vault.test/a1', 'password: changeme', 'password: 123456', 'a password hunter2-staging'])
      expect([text, passwordsSaidIn(text)]).toEqual([text, []]);
  });

  test('imports no Node module', async () => {
    const built = await Bun.build({ entrypoints: [fileURLToPath(new URL('../secret-patterns.ts', import.meta.url))], target: 'browser' });
    const code = await built.outputs[0]!.text();
    expect(code).not.toMatch(/node:|require\(|Buffer|process\./);
  });
});
