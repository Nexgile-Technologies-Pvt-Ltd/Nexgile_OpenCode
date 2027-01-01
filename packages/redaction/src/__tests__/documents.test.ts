/** The passwords that people write into a brief, a note or a ticket (#2231): bold names, tables and sentences. The values here are made up. */
import { describe, expect, it } from 'bun:test';
import { REDACTED_VALUE, redactSecretsInText } from '../index.ts';

const made = ['Quelle', '7781', 'Birke'].join('-');
const hidden = (text: string, value = made) => text.replaceAll(value, REDACTED_VALUE);

describe('a password in a document', () => {
  it('goes from a sentence, in the languages that a brief is written in', () => {
    for (const text of [
      `The test system opens with the password ${made}.`, `The password is ${made}`, `The password for the test system is ${made}, ask Tim.`, `Your new password is “${made}”.`, `The passphrase was \`${made}\`!`,
      `Das Passwort lautet ${made}.`, `Das Kennwort für das Testsystem ist ${made}, frag Tim.`, `Es geht mit dem Passwort ${made} auf.`, `Le mot de passe est ${made}.`, `La contraseña es ${made}.`,
      `The access key is ${made}; the secret key is ${made}`, `API key: ${made}, for the tests only`,
    ]) expect(redactSecretsInText(text)).toBe(hidden(text));
    // a large letter inside, a sign, or many letters and digits: what nobody writes as a word
    for (const word of ['Winter2027', 'winter-2027', 'k3y0fth3b01l3r2026', 'Tr4bant!x9', 'Winter\\_2027', 'a1b2#c3d4']) expect(redactSecretsInText(`The password is ${word}.`)).toBe(`The password is ${REDACTED_VALUE}.`);
  });

  it('goes from behind a bold name, and the bold stays', () => {
    for (const text of [`**Password:** ${made}`, `- **Password**: ${made} (changed in May)`, `__Password:__ ${made}`, `**WLAN password of the lab:** \`${made}\`.`, `**Admin password** : ${made}`, `**Token:** ${made} and then`, `***Kennwort:*** ${made}`]) {
      expect(redactSecretsInText(text)).toBe(hidden(text));
    }
    // alone on its line any word is one, as it is without the bold
    expect(redactSecretsInText('User: anna\n**Password:** sunshine\n\nMore')).toBe(`User: anna\n**Password:** ${REDACTED_VALUE}\n\nMore`);
  });

  it('goes from the row and from the column of a table, and the other cells stay letter by letter', () => {
    const table = (value: string) => `| User | Password | Role |\n| :--- | --- | --- |\n| anna1x | ${value} | clerk 7b |\n| ben-2 | \`${value}\` |  |\n\n| Name | Value |\n| --- | --- |\n| **Admin password** | ${value} |\n| Room | B-1207 |\n`;
    expect(redactSecretsInText(table(made))).toBe(table(REDACTED_VALUE));
    const quoted = `> | Password | ${made} |`;
    expect(redactSecretsInText(quoted)).toBe(hidden(quoted));
    // the column ends with its table
    const two = `| User | Password |\n| --- | --- |\n| anna | ${made} |\n\n| Case | Result |\n| --- | --- |\n| A | step-4711 |\n`;
    expect(redactSecretsInText(two)).toBe(hidden(two));
  });

  it('leaves what a text says about passwords', () => {
    for (const said of [
      'The password is required.', 'The password is reset after 3 wrong tries.', 'The password must have 12 characters.', 'A password reset link is sent.', 'IF the password is wrong, THEN THE SYSTEM SHALL say so.', 'The password is SHA-256 hashed.', 'The password is argon2id-hashed.',
      'The password is 12-character long.', 'The password is 8-character minimum.', 'The password policy ISO-27001 holds.', 'With the password OAuth2-based sign-in ends.', 'The password is 2FA-protected.', 'The password is REQ-AUTH-001.2 of the list.', 'The password is DB_PASSWORD_PROD_2.',
      'The password is https://vault.test/a1', 'The password is ${ADMIN_PASSWORD_1}', 'The password is <your-password-1>', 'The password is changeme123', 'Send the password desk2@hotel.example.com', 'The password is island: north-4-east', 'const passphrase: n8nPassphrase(key)', 'The password is hashOf2Words(secret)',
      '**Password:** at least 12 characters, one of them a digit', '**Password:** must have a digit', '**A new password:** under **I forgot my password** the customer gets a link.', '**Creating a token:**\n\n1. Open the settings.', '**Per token:** 600 requests a minute.',
      '**It is a secret**: whoever\nhas it can sign in.', '**Token:** <your-token-1>', '| Password | at least 12 characters |', '| Password | required |', '| Field | Password | Result |\n| --- | --- | --- |\n| wrong | wrong | refused |', '| Secret | Meaning |\n| --- | --- |\n| `WEBHOOK_SECRET_2` | of the webhook |',
      'if (kind === token || Password | a1b2c3d4) return', '| `password` | string | REQ-AUTH-001 |',
    ]) expect(redactSecretsInText(said)).toBe(said);
  });

  it('takes time with the length of a text only (#1619)', () => {
    for (const piece of ['the password ', 'password is ', 'password for ', 'password of a ', 'the password is a', '**password', '**password:** ', '**a password ', '**', '__', '| password ', '|', '|-', '| password | a1b2c3 |\n', '| password |\n| --- |\n', '|\n', '> |', 'the password a1', 'a1-', 'api key: ', '**token of ']) {
      const text = piece.repeat(200_000 / piece.length);
      const begun = performance.now();
      redactSecretsInText(text);
      expect({ piece, isFast: performance.now() - begun < 1_000 }).toEqual({ piece, isFast: true });
    }
  });
});
