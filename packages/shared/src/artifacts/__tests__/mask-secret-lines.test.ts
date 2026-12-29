/**
 * DRD-9 (#884): every line with a secret is hidden and the rest stays. Key-shaped test values are built from parts, so
 * this file holds no key a scanner would flag.
 */
import { describe, expect, it } from 'bun:test';
import { findSecretsInContent, maskSecretLines } from '../secret-check.ts';
import { HIDDEN_SECRET_LINE, secretLabel } from '../secret-patterns.ts';

const j = (...parts: string[]) => parts.join('');
const AWS = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD');
const AWS_2 = j('AKIA', 'B2MN8KLP', 'QRST6VWX');
const GITHUB = j('gh', 'p_', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8');
const DB_URL = j('postgres://', 'admin:', 'Hunter2Secret', '@db.internal:5432/app');
const KEY_BEGIN = j('-----BEGIN ', 'RSA PRIVATE KEY-----');
const KEY_END = j('-----END ', 'RSA PRIVATE KEY-----');
const keyRow = (i: number) => `MIIEow${String(i).padStart(2, '0')}IBAAKCAQEA7Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0Lz9Xc8Vb7Nm6Qw5E`;
/** `n` lines from its first to its last. */
const privateKey = (n: number) => [KEY_BEGIN, ...Array.from({ length: n - 2 }, (_, i) => keyRow(i)), KEY_END];
const prose = (n: number, from = 1) => Array.from({ length: n }, (_, i) => `Step ${from + i}: restart the service and look at its log.`);
/** Which lines of the result are hidden, from 1. */
const hiddenLines = (text: string) => text.split('\n').flatMap((line, i) => (line.includes(HIDDEN_SECRET_LINE) ? [i + 1] : []));

describe('maskSecretLines', () => {
  it('hides one line of 200 and leaves every other one as it is', () => {
    const lines = [...prose(120), `The key is ${AWS}, keep it.`, ...prose(79, 121)];
    const masked = maskSecretLines(lines.join('\n'));
    expect(masked).toEqual({ text: lines.map((line, i) => (i === 120 ? HIDDEN_SECRET_LINE : line)).join('\n'), places: [{ rules: ['secret.aws-access-key'], from: 121, to: 121 }], hidden: 1, lines: 200 });
    expect(findSecretsInContent(masked.text)).toEqual([]);
  });

  it('hides every place, not only the first of a rule: neighbours, the same key twice, two on one line', () => {
    const masked = maskSecretLines(['one', AWS, `x ${GITHUB}`, DB_URL, 'five', AWS, `${AWS} and ${AWS_2}`, 'eight'].join('\n'));
    expect(hiddenLines(masked.text)).toEqual([2, 3, 4, 6, 7]);
    expect(masked.places.map((p) => p.from)).toEqual([2, 3, 4, 6, 7]);
    expect(masked.hidden).toBe(5);
    expect(masked.text.split('\n')[4]).toBe('five');
  });

  it('a private key of 27 lines goes from its first to its last line, and nothing around it', () => {
    const masked = maskSecretLines([...prose(3), ...privateKey(27), ...prose(3, 4)].join('\n'));
    expect(masked.places).toEqual([{ rules: ['secret.private-key'], from: 4, to: 30 }]);
    expect(hiddenLines(masked.text)).toEqual(Array.from({ length: 27 }, (_, i) => i + 4));
    expect(masked.text).not.toMatch(/MIIEow|PRIVATE KEY/);
    expect(masked.text.split('\n').slice(30)).toEqual(prose(3, 4));
  });

  it('a key with blank lines between its lines, in a quote, in a list and with headers', () => {
    const key = [KEY_BEGIN, 'Proc-Type: 4,ENCRYPTED', '', keyRow(1), keyRow(2), 'Ab3dEf==', KEY_END];
    for (const shape of [key, key.flatMap((l) => [l, '']), key.map((l) => `> ${l}`), key.map((l) => `- ${l}`)]) {
      const masked = maskSecretLines(['before', ...shape, 'after'].join('\n'));
      expect(masked.text).not.toMatch(/MIIEow|Ab3dEf|ENCRYPTED|PRIVATE KEY/);
      expect(masked.text.split('\n')[0]).toBe('before');
      expect(masked.text.split('\n').at(-1)).toBe('after');
    }
  });

  it('a key whose end is missing goes as far as its lines, also at the end of the text', () => {
    const cut = privateKey(12).slice(0, -1);
    const masked = maskSecretLines([...cut, '', 'Then restart the service.', KEY_BEGIN, keyRow(1)].join('\n'));
    expect(masked.text.split('\n').slice(11, 13)).toEqual(['', 'Then restart the service.']);
    expect(masked.text).not.toMatch(/MIIEow|PRIVATE KEY/);
    expect(masked.places.map((p) => [p.from, p.to])).toEqual([[1, 11], [14, 15]]);
  });

  it('an example of a key, too short to be one, stays: on one line, on several, in JSON', () => {
    const example = [KEY_BEGIN, '897238huhbsdbjh12==', KEY_END]; // gitleaks:allow: a test value, not a secret (OPS-05)
    for (const text of [example.join('\n'), JSON.stringify({ example: example.join('\n') }), [KEY_BEGIN, '<your key>', '...', KEY_END].join('\r\n'), `${KEY_BEGIN}${KEY_END}`]) {
      expect({ text, found: findSecretsInContent(text) }).toEqual({ text, found: [] });
      expect(maskSecretLines(text).text).toBe(text);
    }
    // the shortest key there is, Ed25519, has 64 letters
    const short = [KEY_BEGIN, 'MC4CAQAwBQYDK2VwBCIEI'.padEnd(64, 'x7Qz'), KEY_END]; // gitleaks:allow: a test value, not a secret (OPS-05)
    for (const text of [short.join('\n'), JSON.stringify({ key: short.join('\n') }), short.slice(0, 2).join('\n')]) expect(findSecretsInContent(text)).toHaveLength(1);
    // one example does not hide the key after it
    expect(maskSecretLines([...example, '', ...privateKey(5)].join('\n')).places).toEqual([{ rules: ['secret.private-key'], from: 5, to: 9 }]);
  });

  it('a key that began on the page before goes from its first line here to its end', () => {
    const rest = privateKey(9).slice(3);
    for (const above of [[], ['Page 4 of 9', ''], ['']]) {
      const masked = maskSecretLines([...above, ...rest, 'Then restart the service.'].join('\n'));
      const from = above.length + 1;
      expect(masked.places).toEqual([{ rules: ['secret.private-key'], from, to: from + 5 }]);
      expect(masked.text).not.toMatch(/MIIEow|PRIVATE KEY/);
      expect(masked.text.split('\n').slice(0, above.length)).toEqual(above);
      expect(masked.text.split('\n').at(-1)).toBe('Then restart the service.');
    }
  });

  it('the words for the end of a key, without a line of one before them, are not a key', () => {
    const text = ['The file ends with this line:', KEY_END, 'Restart the service.'].join('\n');
    expect(maskSecretLines(text)).toMatchObject({ text, places: [], hidden: 0 });
    expect(maskSecretLines([...privateKey(5), 'and its end is', KEY_END].join('\n')).places.map((p) => [p.from, p.to])).toEqual([[1, 5]]);
  });

  it('one line with two secrets is one place that names both, in words too', () => {
    const { places } = maskSecretLines(`${AWS} ${DB_URL}`);
    expect(places).toEqual([{ rules: ['secret.aws-access-key', 'secret.url-credentials'], from: 1, to: 1 }]);
    expect(places[0]!.rules.map(secretLabel)).toEqual(['an AWS access key', 'a password in a connection string or URL']);
    expect(secretLabel('secret.of-another-release')).toBe('secret.of-another-release');
  });

  it('two keys, one after the other, are two', () => {
    const masked = maskSecretLines([...privateKey(5), 'and', ...privateKey(4)].join('\n'));
    expect(masked.places.map((p) => [p.from, p.to])).toEqual([[1, 5], [7, 10]]);
    expect(masked.text.split('\n')[5]).toBe('and');
  });

  it('Windows line ends stay', () => {
    const masked = maskSecretLines(['one', AWS, ...privateKey(4), 'last'].join('\r\n'));
    expect(masked.text).toBe(['one', ...Array.from({ length: 5 }, () => HIDDEN_SECRET_LINE), 'last'].join('\r\n'));
  });

  it('a token on the line after its word hides both', () => {
    expect(hiddenLines(maskSecretLines(['Send', 'Authorization: Bearer', j('a1B2c3D4e5F6g7H8', 'i9J0k1L2m3'), 'done'].join('\n')).text)).toEqual([2, 3]);
  });

  it('a row of a table stays a row, and what the caller wrote stays on the line', () => {
    const table = ['| Name | Key |', '| --- | --- |', `| build | ${AWS} |`, '| other | none |'].join('\n');
    expect(maskSecretLines(table).text.split('\n')[2]).toBe(`| ${HIDDEN_SECRET_LINE} |`);
    expect(maskSecretLines(`See [Picture 2: not read] with ${AWS}`, /\[Picture \d+: not read\]/g).text).toBe(`${HIDDEN_SECRET_LINE} [Picture 2: not read]`);
  });

  it('a key inside an embedded file hides the line that holds the file', () => {
    const embedded = Buffer.from(`metadata ${AWS} end`, 'latin1').toString('base64');
    const masked = maskSecretLines(['one', `![x](data:image/png;base64,${embedded})`, 'three'].join('\n'));
    expect(masked.text).toBe(['one', HIDDEN_SECRET_LINE, 'three'].join('\n'));
    expect(masked.places).toEqual([{ rules: ['secret.aws-access-key'], from: 2, to: 2 }]);
  });

  it('counts the lines with something on them, and changes nothing without a secret', () => {
    const text = 'Keep your keys safe.\n\n  \npostgres://user:password@localhost/app\n';
    expect(maskSecretLines(text)).toEqual({ text, places: [], hidden: 0, lines: 2 });
    expect(maskSecretLines('')).toEqual({ text: '', places: [], hidden: 0, lines: 0 });
  });

  it('a long text with many places takes no time to speak of', () => {
    const text = Array.from({ length: 200_000 }, (_, i) => (i % 1000 === 0 ? AWS : `Line ${i} of a long log with nothing on it.`)).join('\n');
    const started = performance.now();
    expect(maskSecretLines(text).hidden).toBe(200);
    expect(maskSecretLines(Array.from({ length: 5_000 }, () => KEY_BEGIN).join('\n')).hidden).toBe(5_000);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  describe('a password next to its name', () => {
    const named = (line: string) => maskSecretLines(['above', line, 'below'].join('\n'), undefined, { named: true });

    it.each([
      j('Password: ', 'hunter2-Boiler-998'),
      j('password = ', 'Winter-2026-bench!'),
      j('- **WLAN password of the lab:** ', '`Blue-Kettle-77`'),
      j('user: bench, password: ', 'Winter-2026-bench!', ' (changed in May)'),
      j('| Kennwort | ', 'Winter2026bench', ' |'),
      j('DB_PASSWORD=', 'w1nter-b3nch'),
      j('  "api_key": "', 'k3y0fTh3B0iler', '",'),
      j('Mot de passe : ', 'Chaudiere-12'),
      j('password_1 = ', 'Xk1v9Qw3zT1pLm'),
      j('DB_PASSWORD_PROD=', 'w1nter-b3nch'),
      j('Password 2: ', 'hunter2-Boiler-998'),
      // Found in #1116: the runbook of a night shift says it in half a sentence
      j('The password is: ', 'hunter2-Boiler-998'),
      j('- The password of the pager is now: ', '`Blue-Kettle-77`', '.'),
      j('Das Passwort lautet: ', 'Winter2026bench'),
      j('Le mot de passe est : ', 'Chaudiere-12'),
      j('dbPassword: ', 'w1nter-b3nch'),
      j('Adminpasswort: ', 'Winter2026bench'),
      j('spring.datasource.password=', 'w1nter-b3nch'),
      j('API_TOKEN=', 'zz9QwErTyUiOp7919'),
      j('Access token: ', 'zz9-Blue-Kettle-77'),
      j('  registryToken: "', 'zz9QwErTyUiOp7919', '"'),
      j('SLACK_BOT_TOKEN_2=', 'zz9QwErTyUiOp7919'),
      j('Zugangstoken: ', 'zz9QwErTyUiOp7919'),
      j('数据库密码：', 'Kx7_example_Pw92'),
      j('- **测试环境登录密码（只读）：** ', '`Blue-Kettle-77`', '。'),
      j('管理员密码是 ', 'Winter-2026-bench!', '（五月已更换）'),
      j('| 接口密钥 | ', 'k3y0fTh3B0iler', ' |'),
      j('資料庫密碼：', 'Winter2026bench'),
      // Found in #1123: a ticket says it in the middle of a sentence, and a paragraph is one long line
      j('The counter program signs in as counter-app, password: ', 'Harbour-2027-secret!', ' and calls the activate address.'),
      j('Use the password: ', '`hunter2-Boiler-998`', ', then restart the pump.'),
      j('Access token: ', 'zz9QwErTyUiOp7919', ' (of the test system), valid until May.'),
      j(`${'The night shift restarts the pump. '.repeat(12)}Password: `, 'Winter-2026-bench!', ' and nothing else.'),
    ])('hides "%s"', (line) => {
      const masked = named(line);
      expect(hiddenLines(masked.text)).toEqual([2]);
      expect(masked.places).toEqual([{ rules: ['secret.named-password'], from: 2, to: 2 }]);
      expect(maskSecretLines(line).hidden).toBe(0);
    });

    it.each([
      'Password: required, at least 12 characters',
      'Password: required',
      'The password is reset after 3 wrong tries.',
      'Password length: 12',
      'password: ${DB_PASSWORD_1}',
      'password: <your-password-1>',
      'password = process.env.DB_PASSWORD_2',
      'password=changeme123',
      'API keys: see https://wiki.example.com/keys2',
      'API key: https://wiki.example.com/keys2',
      'Secret key: ask Marta',
      'Password rules: ISO27001-A9',
      'The password is: required',
      'The password is: at least 12 characters, one of them a digit',
      'Password is island: north-4-east',
      'Compass word: north-4-east',
      'password_policy: ISO27001-A9',
      'DB_PASSWORD_FILE=/run/secrets/db1',
      'Password 12 of the list is on page 4711a',
      'Access token: expires after 15 minutes',
      'access_token_ttl: 3600seconds',
      'refresh_token_lifetime=30days-max',
      'access_token_type: RS256-JWT',
      'API_TOKEN=${CI_TOKEN_2}',
      'Token 3 of 9: Ticket-4711a',
      '密码：至少 12 位，须含数字和字母',
      '密码长度：12',
      '密码规则：ISO27001-A9',
      '密码：见https://wiki.example.com/keys2',
      '密钥：<your-password-1>',
      '密码是8位以上的字母和数字组合',
      '令牌有效期：30min_or_60min',
      'API key: SHA256-hashed before it is stored',
      'Password: OAuth2-based sign-in needs none',
      'Password: Windows11 asks for it once',
      'Access token: RS256-signed, 15 minutes',
      'Password: 8-character minimum for everybody',
      'Password reset: write to desk2@hotel.example.com and wait',
      'Password: ${DB_PASSWORD_1!} is filled in by the pipeline',
    ])('leaves "%s"', (line) => {
      expect(named(line).hidden).toBe(0);
    });

    it('says what it looks like', () => {
      expect(secretLabel('secret.named-password')).toBe('a password or a key next to its name');
    });

    it('looks at a long line of one letter within a moment', () => {
      const start = performance.now();
      named(Array.from({ length: 2_000 }, () => 'password '.repeat(33)).join('\n'));
      expect(performance.now() - start).toBeLessThan(1_500);
    });
  });
});
