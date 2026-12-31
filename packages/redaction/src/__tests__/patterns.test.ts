/**
 * Tests for the shared secret-redaction utilities (used by both Sentry
 * beforeSend hooks and the Pages action audit log).
 */

import { describe, it, expect } from 'bun:test';
import {
  isSensitiveKeyName,
  redactSecretsInMarkup,
  redactSecretsInText,
  redactSensitiveHeaders,
  redactSensitiveHeadersInPlace,
  redactSensitiveKeysInPlace,
  redactSensitiveValues,
  REDACTED_VALUE,
} from '../index.ts';

describe('utils/redaction', () => {
  it('hides the keys of payment providers and other services in a sentence, by the letters that they begin with (#1110)', () => {
    // put together here, so that no scanner of this repository takes them for keys
    const mixed = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
    const keys: Array<[begin: string, rest: string]> = [
      ['sk_live_', mixed], ['rk_test_', mixed], ['whsec_', mixed], ['github_pat_', `11AAAAAAA0${mixed}_${mixed}`], ['glpat-', mixed.slice(0, 20)],
      ['AIza', `Sy${mixed.slice(0, 33)}`], ['ASIA', 'ABCDEFGHIJKLMNOP'], ['hooks.slack.com/services/', `T0123ABCD/B0123ABCD/${mixed}`], ['eyJ', `hbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.${mixed}`],
    ];
    for (const [begin, rest] of keys) expect(redactSecretsInText(`Call the refund API with ${begin}${rest}, then wait.`)).toBe(`Call the refund API with ${begin}${REDACTED_VALUE}, then wait.`);
    // names and examples that only look alike
    for (const kept of ['task_live_updates_of_the_whole_team', 'sk_live_…', 'the prefix whsec_ stands before it', 'glpat-<your token>', 'eyJhbGciOiJIUzI1NiJ9', 'pk_live_ keys are public']) expect(redactSecretsInText(kept)).toBe(kept);
  });

  it('hides the tokens of the services that Cowork connects, and our own (LST-5)', () => {
    const mixed = 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0';
    const keys: Array<[begin: string, rest: string]> = [
      ['xapp-', `1-A0123ABCD-1234567890-${mixed}`], ['xoxe-', `1-${mixed}`], ['xoxe.xoxb-', `1-${mixed}`], ['xoxe.xapp-', `1-${mixed}`],
      ['gloas-', mixed], ['gldt-', mixed.slice(0, 20)], ['glrt-', `t1_${mixed}`], ['glptt-', mixed], ['glsoat-', mixed],
      ['ATATT', `3xFfGF0${mixed}_${mixed}=ABCDEF01`], ['ATCTT', `3xFfGN0${mixed}`], ['lin_api_', mixed], ['lin_oauth_', mixed + mixed], ['lin_wh_', mixed], ['figd_', `${mixed}-_x`],
      ['ngp_', `${mixed}-_abc`], ['ngs_', mixed], ['ngat_', mixed], ['ngrt_', mixed], ['ngac_', mixed], ['ngdc_', mixed], ['nrb_', mixed], ['nrs_', mixed], ['nxs_', mixed + mixed], ['nfs_', mixed], ['nfa_', mixed], ['nxkp_', mixed], ['nxr_', mixed], ['ngt_', `0192_${mixed}`], ['NXM-', 'AB12-CD34-EF56-GH78'],
    ];
    for (const [begin, rest] of keys) expect(redactSecretsInText(`Use ${begin}${rest}, then wait.`)).toBe(`Use ${begin}${REDACTED_VALUE}, then wait.`);
    expect(redactSecretsInText(`curl https://app.example.test/api/v1/starts/nxs_${mixed}`)).toBe(`curl https://app.example.test/api/v1/starts/nxs_${REDACTED_VALUE}`);
    for (const name of ['nexgile_session', '__Host-nexgile_session', '__Host-nexgile_signin', '__Host-nexgile-preview']) expect(redactSecretsInText(`document.cookie: ${name}=${mixed}; Path=/`)).toBe(`document.cookie: ${name}=${REDACTED_VALUE}; Path=/`);
    // the public key of a sender is no secret; names, hints and examples only look alike
    for (const kept of [`nfb_${mixed}`, 'ngp_…', 'lin_api_key_of_the_project_and_its_owner', 'nxs_<the secret of the address>', 'NXM-0000', 'figma_frames_of_the_whole_project_and_its_parts', 'glrt-<token>', 'ngs_kept_for_builds', 'nfs_mount_options_for_the_server', 'nexgile_session=…; Path=/']) expect(redactSecretsInText(kept)).toBe(kept);
  });

  it('leaves a sentence that goes on after the colon as it is (#1918)', () => {
    for (const said of [
      'Signed in with a wrong password: the lamp is still in the basket.', 'With the old password: it says "They do not fit together".', 'An empty password: nothing happens.', 'Without a token: The page asks for one.',
      'We do not want accounts with a password: everybody gets a link by email.', 'No password: each of them gets a code.', 'Kein Passwort: jeder bekommt einen Link.', 'Sans mot de passe : chacun reçoit un lien.', 'Sin contraseña: cada persona recibe un enlace.',
      'Falsches Passwort: die Lampe ist noch im Korb.', 'Mauvais mot de passe : le panier reste.', 'Contraseña: la cesta sigue.',
    ]) expect(redactSecretsInText(said)).toBe(said);
    // a value that begins like one, stands alone, in quotes or behind another sign
    for (const [text, hidden] of [
      ['password: theBasket9 is it', 'password: * is it'], ['password: it', 'password: *'], ['password: the', 'password: *'], ['password: the.', 'password: *'], ['password=the lamp', 'password=* lamp'], ['password: "the lamp"', 'password: "* lamp"'],
      ['password:the lamp', 'password:* lamp'], ['the password: a9', 'the password: *'], ['password: a 9', 'password: * 9'], ['password: everybody', 'password: *'], ['password: Everybody9 gets it', 'password: * gets it'], ['password=everybody gets', 'password=* gets'], ['password: "each of"', 'password: "* of"'], ['password: hunter2 the lamp', 'password: * the lamp'], ['{"password": "it was"}', '{"password": "* was"}'],
    ] as const) expect(redactSecretsInText(text)).toBe(hidden.replace('*', REDACTED_VALUE));
  });

  it('leaves a rule about passwords as it is, and what the built-in skills say about secrets (QAL-4)', () => {
    for (const said of [
      'Password: at least 12 characters, one of them a digit.', 'Password: minimum 8 characters', 'Password: between 8 and 64 characters', 'Token: must end after 15 minutes', 'Password: max 64',
      'Never write a password, token, key or other secret: write where the tester finds it.', 'Passwort: mindestens 12 Zeichen', 'Passwort: muss eine Ziffer haben',
      'Mot de passe : au moins 12 caractères', 'Contraseña: al menos 12 caracteres', 'Contraseña: debe tener una cifra', 'Password: if it is wrong three times, wait a minute',
    ]) expect(redactSecretsInText(said)).toBe(said);
    for (const [text, hidden] of [
      ['password: must', 'password: *'], ['password: minimum9 is it', 'password: * is it'], ['password: min 12ab34cd', 'password: * 12ab34cd'], ['password: write', 'password: *'],
      ['password=write where', 'password=* where'], ['password: "at least 12"', 'password: "* least 12"'], ['secret: useWhere a', 'secret: * a'], ['password: atleast12 characters', 'password: * characters'],
    ] as const) expect(redactSecretsInText(text)).toBe(hidden.replace('*', REDACTED_VALUE));
  });

  it('leaves the shortest length of a password in code, and what a page puts into a field when it is shown (#2284)', () => {
    for (const said of [
      'export const SHORTEST_PASSWORD = 10', 'const minPassword = 8;', '{"minPassword": 12, "lang": "en"}', 'MIN_PASSWORD := 8', 'if (password.length < SHORTEST_PASSWORD) refuse()', 'MAX_TOKEN = 256', 'min-password: 8', 'check({ maximumPassword: 64 })',
      'export async function signIn(email: string, password: string): Promise<Account> {', 'interface Card { token: string; lastFour: string }', 'def sign_in(name: str, password: str | None = None) -> str:',
      '<add key="MinPassword" value="8"/>', '<input type="hidden" name="token" value="${url.searchParams.get(\'token\') ?? \'\'}">', '<input type="hidden" name="csrf_token" value="{{ csrf_token }}">',
      '<input name="token" type="hidden" value="<%= link.token %>">', '<input type="hidden" name="token" value="<?= $_GET[\'token\'] ?>">',
    ]) expect(redactSecretsInText(said)).toBe(said);
    // a number that is no length, a name that only looks alike, and a value that stands in the page itself
    for (const [text, hidden] of [
      ['SHORTEST_PASSWORD = 1234', 'SHORTEST_PASSWORD = *'], ['SHORTEST_PASSWORD = "10"', 'SHORTEST_PASSWORD = "*"'], ['SHORTEST_PASSWORD = 10ab', 'SHORTEST_PASSWORD = *'], ['MIN_PASSWORD = 8-4', 'MIN_PASSWORD = *'],
      ['password: string9', 'password: *'], ['password=string', 'password=*'], ['password: string.x', 'password: *'],
      ['PASSWORD = 10', 'PASSWORD = *'], ['adminPassword = 123', 'adminPassword = *'], ['admin_password = 123', 'admin_password = *'], ['gemini_api_key: 123', 'gemini_api_key: *'], ['MAX_USER_PASSWORD = 123', 'MAX_USER_PASSWORD = *'],
      ['<add key="MinPassword" value="Summer8"/>', '<add key="MinPassword" value="*"/>'], ['<add key="AdminPassword" value="123"/>', '<add key="AdminPassword" value="*"/>'],
      ['<input name="token" value="a81f">', '<input name="token" value="*">'], ['<input name="password" value="${typed ?? \'Summer8\'}">', '<input name="password" value="*">'], ['<input name="token" value="${a} b81f">', '<input name="token" value="*">'],
      ['<input name="token" value="${pick(\'x9 z\')}">', '<input name="token" value="*">'],
    ] as const) expect(redactSecretsInText(text)).toBe(hidden.replace('*', REDACTED_VALUE));
  });

  it('takes time with the length of a text only: what somebody sends must not hold up a server (#1619)', () => {
    const pieces = ['a-', 'a.', '+a', '-DE', '-eyJ1', 'eyJ--', 'eyJabcdefgh.', '-eyJabcdefgh', 'https://', '://a:', 'a://', 'password=', 'password ', 'password: the ', 'password: everybody ', 'password: at least ', 'secret: write ', '="', '<add ', '<', '&quot;', 'N\'', 'bearer ', 'sig=', '=', ' ', '\n'];
    for (const piece of pieces) {
      const text = piece.repeat(200_000 / piece.length);
      const begun = performance.now();
      redactSecretsInText(text);
      // some milliseconds each. Before, one word of 200,000 letters and dashes took ten seconds
      expect({ piece, isFast: performance.now() - begun < 1_000 }).toEqual({ piece, isFast: true });
    }
  });

  it('hides a value of a hundred thousand letters as fast as a short one, and nothing behind it', () => {
    for (const [before, after, kept] of [[';password=', ';Server=db', ';password=*;Server=db'], ['&quot;x&quot;;pwd=&quot;', '&quot;>', '&quot;x&quot;;pwd=*>'], ['password="', '" x', 'password="*" x'], ['token=', ' x', 'token=* x']] as const) {
      const begun = performance.now();
      const redacted = redactSecretsInText(before + 'x'.repeat(100_000) + after);
      // one millisecond. Letter by letter it took a hundred
      expect({ before, isFast: performance.now() - begun < 40 }).toEqual({ before, isFast: true });
      expect(redacted).toBe(kept.replace('*', REDACTED_VALUE));
    }
  });

  it('finds the token and the password of an address behind anything that only begins like one', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0In0', 'a1B2c3D4e5F6g7H8i9J0'].join('.');
    for (const before of ['', 'eyJ-', 'eyJabcdefgh.', 'eyJabcdefgh.eyJ.', 'eyJabcdefgh.eyJabcdefgh.', 'x-', 'a.b.']) {
      expect(redactSecretsInText(`${before} ${jwt}`)).toBe(`${before} eyJ${REDACTED_VALUE}`);
    }
    for (const before of ['eyJ-', 'eyJabcdefgh.eyJ.', 'x-', 'a.b.']) expect(redactSecretsInText(`${before}${jwt}`)).not.toContain('a1B2c3D4e5F6g7H8i9J0');
    for (const scheme of ['postgres', 'mongodb+srv', 'https', 'a.b-c', '1', 'jdbc:postgresql', '-ssh']) expect(redactSecretsInText(`open ${scheme}://ada:Qx7pp@db.acme.test/x`)).toBe(`open ${scheme}://ada:${REDACTED_VALUE}@db.acme.test/x`);
    expect(redactSecretsInText('see ://ada:Qx7pp@db')).toBe('see ://ada:Qx7pp@db');
  });

  it('matches key names broadly (historical beforeSend semantics)', () => {
    expect(isSensitiveKeyName('apiToken')).toBe(true);
    expect(isSensitiveKeyName('SECRET_VALUE')).toBe(true);
    expect(isSensitiveKeyName('Authorization')).toBe(true);
    expect(isSensitiveKeyName('password')).toBe(true);
    expect(isSensitiveKeyName('x-api-key')).toBe(true);
    expect(isSensitiveKeyName('cookie')).toBe(true);
    expect(isSensitiveKeyName('page')).toBe(false);
    expect(isSensitiveKeyName('total')).toBe(false);
  });

  it('redacts sensitive headers case-insensitively, preserving casing', () => {
    const redacted = redactSensitiveHeaders({
      Authorization: 'Bearer sk-123',
      'X-API-Key': 'abc',
      'Content-Type': 'application/json',
    });
    expect(redacted).toEqual({
      Authorization: REDACTED_VALUE,
      'X-API-Key': REDACTED_VALUE,
      'Content-Type': 'application/json',
    });
  });

  it('mutates headers/data records in place (Sentry hook shape)', () => {
    const headers: Record<string, unknown> = { authorization: 'Bearer x', accept: 'json' };
    redactSensitiveHeadersInPlace(headers);
    expect(headers).toEqual({ authorization: REDACTED_VALUE, accept: 'json' });

    const data: Record<string, unknown> = { refreshToken: 'r', count: 3 };
    redactSensitiveKeysInPlace(data);
    expect(data).toEqual({ refreshToken: REDACTED_VALUE, count: 3 });
  });

  it('deep-redacts nested values without mutating the input', () => {
    const input = {
      query: { page: 1 },
      auth: { nested: 'whole subtree goes' },
      list: [{ apiKey: 'k', keep: 'me' }],
    };
    const result = redactSensitiveValues(input);

    expect(result.auth).toBe(REDACTED_VALUE as never);
    expect(result.list[0]).toEqual({ apiKey: REDACTED_VALUE, keep: 'me' } as never);
    expect(result.query.page).toBe(1);
    // Input untouched
    expect(input.list[0]!.apiKey).toBe('k');
    expect(input.auth.nested).toBe('whole subtree goes');
  });

  it('handles cycles and depth caps without throwing', () => {
    const cyclic: Record<string, unknown> = { name: 'x' };
    cyclic.self = cyclic;
    const result = redactSensitiveValues(cyclic) as Record<string, unknown>;
    expect(result.name).toBe('x');
    expect(result.self).toBe('[Circular]');

    let deep: Record<string, unknown> = { v: 1 };
    for (let i = 0; i < 20; i++) deep = { child: deep };
    expect(() => redactSensitiveValues(deep)).not.toThrow();
  });

  it('masks the value beside a name that is a credential in the metadata of Salesforce, and nothing else (CIX-7)', () => {
    const record = (field: string, value: string) => `<values>\n        <field>${field}</field>\n        <value xsi:type="xsd:string">${value}</value>\n    </values>`;
    expect(redactSecretsInMarkup(record('Carrier_Api_Key__c', 'abc-123'))).toBe(record('Carrier_Api_Key__c', REDACTED_VALUE));
    expect(redactSecretsInMarkup(record('SmtpPassword__c', 'two\nlines'))).toBe(record('SmtpPassword__c', `${REDACTED_VALUE}\n`));
    const constant = (name: string, value: string) => `<name>${name}</name>\n<dataType>String</dataType>\n<value>\n  <stringValue>${value}</stringValue>\n</value>`;
    expect(redactSecretsInMarkup(constant('Api_Token', 'abc'))).toBe(constant('Api_Token', REDACTED_VALUE));
    for (const kept of [record('Max_Weight__c', '31.5'), record('Password_Min_Length__c', '12'), record('Sort_Key__c', 'name'), constant('Region', 'EMEA'), '<name>Api_Token</name><label>x</label><value>shown</value>']) {
      expect(redactSecretsInMarkup(kept)).toBe(kept);
    }
  });

  it('masks the whole value that code gives a password, whatever stands between the name and it', () => {
    const made = 'Tr0ub4dor-3xYz';
    const forms = [
      `DECLARE password text := '${made}';`, `  v_password CONSTANT VARCHAR2(30) := '${made}';`, `DECLARE @password nvarchar(50) = N'${made}'`, `  db_password character varying(200) DEFAULT '${made}' NOT NULL,`,
      `password text COLLATE "C" not null default '${made}'`, `password := '${made}';`, `password => '${made}',`, `if password == '${made}':`, `password = b'${made}'`, `password='it''s ${made}'`,
      `const password: string = "${made}"`, `apiKey: string | null = '${made}'`, `password: Optional[str] = "${made}"`, `var password string = "${made}"`, `char password[32] = "${made}";`,
      `create user ops identified by "${made}";`, `alter role ops with login password '${made}'`,
    ];
    for (const form of forms) {
      const shown = redactSecretsInText(form);
      expect([form, shown.includes('ub4dor'), shown.includes(REDACTED_VALUE)]).toEqual([form, false, true]);
      // what gives the value and the quotes around it stay
      expect(shown.replace(/\[REDACTED\]/g, '')).toContain(/['"]['"]/.exec(shown.replace(/\[REDACTED\]/g, ''))![0]);
    }
    expect(redactSecretsInText(`password text := '${made}'; -- of the pager`)).toBe(`password text := '${REDACTED_VALUE}'; -- of the pager`);
    expect(redactSecretsInText(`password := '${made}';`)).toBe(`password := '${REDACTED_VALUE}';`);
    // a column, a condition and what a parser reads are no value
    for (const kept of ["  password text not null,", "  password character varying(200),", "IF password IS NULL THEN role := 'guest'; END IF;", "The password is asked for by default 'every day'", 'create user ops without login;', '# asks for the password\n  command = "ls -la"'])
      expect(redactSecretsInText(kept)).toBe(kept);
    expect(redactSecretsInMarkup("while token == 'EOF': pass")).toBe("while token == 'EOF': pass");
  });

  it('masks a password in JSON that stands in a text of JSON, and the text can still be read', () => {
    const call = (password: string, header: string, cookie: string) => ({ user: 'a', password, headers: { Authorization: header, Cookie: cookie }, count: 2, note: 'it stays' });
    let [text, wanted] = [call('Tr0ub4dor\\3xYz', 'Basic YWRtaW46eA==', 'sid=1; b=2'), call(REDACTED_VALUE, REDACTED_VALUE, REDACTED_VALUE)].map(one => JSON.stringify(one)) as [string, string];
    for (let depth = 1; depth <= 4; depth++) {
      expect([depth, redactSecretsInText(text)]).toEqual([depth, wanted]);
      [text, wanted] = [JSON.stringify({ body: text }), JSON.stringify({ body: wanted })];
    }
  });

  it('masks a password in the header of a SOAP call, in a command and in other languages', () => {
    const made = 'Tr0ub4dor-3xYz';
    for (const form of [
      `<wsse:Password Type="http://docs.oasis-open.org/wss#PasswordText">${made}</wsse:Password>`, `<Password xml:lang="en">${made}</Password>`,
      `deploy --password ${made} --user a`, `deploy --token "${made}"`, `Passwort: ${made}, danke`, `Kennwort = "${made}"`, `Mi contraseña: ${made}.`, `mot de passe : ${made}`,
      `'Authorization' => 'Basic ${made}'`, `{"authorization": ["Basic ${made}"]}`, `{"set-cookie":"sid=${made}; Path=/"}`,
    ]) expect([form, redactSecretsInText(form).replace(/\.$/, '')]).toEqual([form, form.replace(form.includes('cookie') ? /sid=[^"]+/ : form.includes('Basic') ? `Basic ${made}` : made, REDACTED_VALUE).replace(/\.$/, '')]);
    for (const kept of ['deploy --password --user a', 'set --token-file /run/token', 'Das Passwort ist zu kurz.', '<input name="password" type="password">', '{"authorization":null,"cookie":""}', '{"authorization":{"level":2}}', 'PWD=/home/a']) {
      expect(redactSecretsInText(kept)).toBe(kept);
    }
  });

  it('masks a password that a Chinese sentence gives, and leaves a rule about passwords alone', () => {
    const shown = ['数据库密码：Ro0t#2026，账号：root', '密码是abc12345。', 'password：Ro0t#2026', '密鑰="x9y8z7w6"', '口令 = 8888'].map((text) => redactSecretsInText(text));
    expect(shown).toEqual([`数据库密码：${REDACTED_VALUE}，账号：root`, `密码是${REDACTED_VALUE}。`, `password：${REDACTED_VALUE}`, `密鑰="${REDACTED_VALUE}"`, `口令 = ${REDACTED_VALUE}`]);
    for (const kept of ['密码：不能为空，长度6-20位', '忘记密码时发送验证码', '密码为空则拒绝', '令牌：由网关检查']) expect(redactSecretsInText(kept)).toBe(kept);
  });
});
