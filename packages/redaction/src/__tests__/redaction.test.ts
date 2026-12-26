/**
 * URL log redaction: query VALUES are a credential channel (query-auth
 * sources put the API key there), so redactUrlForLog must never let one
 * through — while keeping enough shape (origin, path, param names) for the
 * log line to stay useful.
 */

import { describe, test, expect } from 'bun:test';
import {
  eventTextRedactor,
  EMAIL_PLACEHOLDER,
  REDACTED_VALUE,
  redactEventInPlace,
  redactContent,
  redactSecretsInMarkup,
  redactSecretsInText,
  redactSensitiveHeaders,
  redactSensitiveValues,
  redactUrlForLog,
  SENSITIVE_HEADER_NAMES,
} from '../index.ts';

describe('redactContent', () => {
  test('values under secret-looking keys, and credentials inside every other text, however deep', () => {
    const input = { command: 'psql postgres://app:Pa55-w0rd!@db/app', steps: [{ old_string: 'password = "Pa55-w0rd!"', api_key: 'k' }], limit: 5, all: false, none: null };
    expect(redactContent(input)).toEqual({ command: 'psql postgres://app:[REDACTED]@db/app', steps: [{ old_string: 'password = "[REDACTED]"', api_key: '[REDACTED]' }], limit: 5, all: false, none: null });
    expect(input.command).toContain('Pa55'); // a copy: the value itself stays
    expect(redactContent('Authorization: Bearer abcdefghijkl')).toBe('Authorization: [REDACTED]');
    expect(redactContent(['数据库 🚀', ''])).toEqual(['数据库 🚀', '']);
    expect(redactSensitiveValues(input).command).toBe(input.command); // keys only
  });
});

describe('redactSensitiveValues cycle handling', () => {
  test('a diamond (same object under two keys, no cycle) is preserved in BOTH branches', () => {
    const shared = { total: 42, nested: { label: 'x' } };
    const out = redactSensitiveValues({ a: shared, b: shared, list: [shared] });
    expect(out.a).toEqual(shared);
    expect(out.b).toEqual(shared); // was '[Circular]' with visited-set semantics
    expect(out.list[0]).toEqual(shared);
  });

  test('a genuine cycle still collapses to [Circular]', () => {
    const node: Record<string, unknown> = { name: 'root' };
    node.self = node;
    const out = redactSensitiveValues(node) as Record<string, unknown>;
    expect(out.name).toBe('root');
    expect(out.self).toBe('[Circular]');
  });

  test('sensitive keys and the depth cap are unchanged', () => {
    const out = redactSensitiveValues({ apiKey: 'sk-live', safe: 1 });
    expect(out.apiKey).toBe(REDACTED_VALUE);
    expect(out.safe).toBe(1);

    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 12; i++) deep = { child: deep };
    expect(JSON.stringify(redactSensitiveValues(deep))).toContain('[MaxDepth]');
  });
});

describe('redactUrlForLog', () => {
  test('replaces every query value, keeps origin + path + param names', () => {
    const out = redactUrlForLog('https://api.example.com/v2/search?api_key=sk-live-9f8e7d&q=budapest');
    expect(out).toBe(`https://api.example.com/v2/search?api_key=${REDACTED_VALUE}&q=${REDACTED_VALUE}`);
    expect(out).not.toContain('sk-live-9f8e7d');
    expect(out).not.toContain('budapest');
  });

  test('dedupes repeated parameter names', () => {
    const out = redactUrlForLog('https://api.example.com/x?tag=a&tag=b&tag=c');
    expect(out).toBe(`https://api.example.com/x?tag=${REDACTED_VALUE}`);
  });

  test('no query → plain origin + path (no trailing "?")', () => {
    expect(redactUrlForLog('https://api.example.com/v1/ping')).toBe('https://api.example.com/v1/ping');
  });

  test('drops userinfo and fragment', () => {
    const out = redactUrlForLog('https://user:hunter2@api.example.com/path#access_token=abc');
    expect(out).toBe('https://api.example.com/path');
    expect(out).not.toContain('hunter2');
    expect(out).not.toContain('access_token');
  });

  test('unparseable input yields a fixed placeholder, never the raw string', () => {
    expect(redactUrlForLog('not a url ?api_key=leaky')).toBe('[unparseable-url]');
    expect(redactUrlForLog('')).toBe('[unparseable-url]');
  });
});

describe('headers and GitHub tokens (PLT-01)', () => {
  test('SENSITIVE_HEADER_NAMES covers the CSRF token, GitLab webhook token and GitHub webhook signature', () => {
    for (const name of ['x-csrf-token', 'x-gitlab-token', 'x-hub-signature-256'] as const) {
      expect(SENSITIVE_HEADER_NAMES).toContain(name);
    }
    const out = redactSensitiveHeaders({
      'X-CSRF-Token': 'csrf-secret-value',
      'X-Gitlab-Token': 'gitlab-secret-value',
      'X-Hub-Signature-256': 'sha256=abcdef0123456789',
      'Content-Type': 'application/json',
    });
    expect(JSON.stringify(out)).not.toContain('csrf-secret-value');
    expect(JSON.stringify(out)).not.toContain('gitlab-secret-value');
    expect(JSON.stringify(out)).not.toContain('abcdef0123456789');
    expect(out['Content-Type']).toBe('application/json');
  });

  test('a classic ghs_ token (36 letters and digits) is masked', () => {
    const token = `ghs_${'A1b2C3d4E5'.repeat(3)}abcdef`;
    expect(token.length).toBe(40);
    const out = redactSecretsInText(`git clone https://x-access-token:${token}@github.com/o/r.git failed`);
    expect(out).not.toContain(token);
    expect(out).not.toContain(token.slice(4));
  });

  test('a stateless ghs_<app id>_<JWT> installation token is masked whole', () => {
    const jwt = 'eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiIxMjM0NSIsImV4cCI6MTc2NDM2MDAwMH0.c2lnbmF0dXJlLXBhcnQtb2YtdGhlLWp3dA'; // gitleaks:allow: a test value, not a secret (OPS-05)
    const token = `ghs_123456_${jwt}`;
    const out = redactSecretsInText(`token: ${token} (expires soon)`);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain(jwt.split('.')[1]);
    expect(out).not.toContain(jwt.split('.')[2]);
    expect(out).toContain('(expires soon)');
  });

  test('the secret half of an AWS key and any other secret key is masked, whatever stands before the name', () => {
    const value = ['pL8vN2qR5tY7wZ1xC4bM', '6nK9jH3gF0dSaQ2wE4rT'].join('');
    for (const [name, sep] of [['aws_secret_access_key', ' = '], ['AWS_SECRET_ACCESS_KEY', '='], ['"secretAccessKey"', ': '], ['SECRET_KEY', '=']] as const) {
      expect(redactSecretsInText(`${name}${sep}${value} next`)).toBe(`${name}${sep}${REDACTED_VALUE} next`);
    }
  });

  test('short ghs_ look-alikes in ordinary text are left alone', () => {
    expect(redactSecretsInText('the ghs_x flag')).toBe('the ghs_x flag');
  });
});

describe('redactEventInPlace (DSK-08)', () => {
  const home = 'C:\\Users\\Asha Rao';
  const userName = 'Asha Rao';
  // Built from parts, so the repository holds no key-shaped string
  const key = ['sk', 'ant', 'api03', 'TESTKEY'].join('-');
  const prompt = 'Summarise the Q3 board minutes for Priya before Friday';

  /** A main-process event the way the Electron SDK builds it, with personal data in every place it can be */
  function windowsEvent() {
    return {
      event_id: 'a'.repeat(32),
      server_name: 'ASHA-LAPTOP',
      message: `Could not open C:\\Users\\Asha Rao\\project\\notes.md`,
      exception: {
        values: [{
          type: 'Error',
          value: `ENOENT: no such file or directory, open 'C:\\Users\\Asha Rao\\project\\notes.md' (key ${key})`,
          stacktrace: {
            frames: [
              { filename: 'C:\\Users\\Asha Rao\\AppData\\Local\\Programs\\nexgile-code\\resources\\app\\dist\\main.cjs', abs_path: 'C:\\Users\\Asha Rao\\AppData\\Local\\Programs\\nexgile-code\\resources\\app\\dist\\main.cjs', lineno: 4211, colno: 17, function: 'readNotes' },
              { filename: 'file:///c:/users/asha%20rao/AppData/Local/Programs/nexgile-code/resources/app/dist/renderer/assets/index-abc.js', abs_path: 'file:///C:/Users/Asha%20Rao/AppData/Local/Programs/nexgile-code/resources/app/dist/renderer/assets/index-abc.js', lineno: 88, colno: 3 },
              { filename: 'app:///dist/main.cjs', module: 'C:/Users/Asha Rao/project/tool', lineno: 12 },
            ],
          },
        }],
      },
      breadcrumbs: [
        { category: 'console', message: `[chat] sending for asha rao from C:/Users/Asha Rao/project`, data: { arguments: [{ prompt }], logger: 'console' } },
        { category: 'fetch', data: { url: 'https://api.example.test/v1/messages', body: prompt, status_code: 401 } },
        { category: 'ui.click', message: 'clicked Send' },
      ],
      extra: { userMessage: { text: prompt }, prompt, folder: 'C:\\Users\\Asha Rao\\project', attempts: 2 },
      contexts: { app: { app_name: 'Nexgile Code' }, runtime: { name: 'node', cwd: 'C:\\Users\\Asha Rao' } },
      tags: { workspace: 'C:/Users/Asha Rao/project', edition: 'standard' },
      debug_meta: { images: [{ type: 'sourcemap', code_file: 'C:\\Users\\Asha Rao\\AppData\\Local\\Programs\\nexgile-code\\resources\\app\\dist\\main.cjs', debug_id: '11111111-2222-3333-4444-555555555555' }] },
    };
  }

  test('the serialised event holds neither home spelling, the user name, the key nor the prompt, and keeps file names and line numbers', () => {
    const event = redactEventInPlace(windowsEvent(), { home, userName });
    const text = JSON.stringify(event);
    for (const gone of [home, 'C:/Users/Asha Rao', 'Asha%20Rao', JSON.stringify(home).slice(1, -1), userName, 'asha rao', key, prompt, 'ASHA-LAPTOP', 'C:\\Users\\', 'C:\\\\Users']) {
      expect(text.toLowerCase(), gone).not.toContain(gone.toLowerCase());
    }
    const frames = event.exception.values[0]!.stacktrace.frames;
    expect(frames.map(frame => frame.lineno)).toEqual([4211, 88, 12]);
    expect(frames[0]!.filename).toBe('~\\AppData\\Local\\Programs\\nexgile-code\\resources\\app\\dist\\main.cjs');
    expect(frames[1]!.abs_path).toBe('file:///~/AppData/Local/Programs/nexgile-code/resources/app/dist/renderer/assets/index-abc.js');
    expect(frames[2]!.module).toBe('~/project/tool');
    // The debug image's path is rewritten exactly as the frame's, so its source map still matches
    expect(event.debug_meta.images[0]!.code_file).toBe(frames[0]!.abs_path!);
    expect(event.exception.values[0]!.value).toBe(`ENOENT: no such file or directory, open '~\\project\\notes.md' (key sk-${REDACTED_VALUE})`);
    expect(event.message).toBe('Could not open ~\\project\\notes.md');
    expect(event.breadcrumbs[0]!.message).toBe('[chat] sending for <user> from ~/project');
    // The person's words go wherever a content key holds them; diagnostics stay
    expect(event.extra).toEqual({ userMessage: { text: REDACTED_VALUE }, prompt: REDACTED_VALUE, folder: '~\\project', attempts: 2 });
    expect(event.breadcrumbs[1]!.data).toEqual({ url: 'https://api.example.test/v1/messages', body: REDACTED_VALUE, status_code: 401 });
    expect(event.breadcrumbs[2]).toEqual({ category: 'ui.click', message: 'clicked Send' });
    expect(event.tags).toEqual({ workspace: '~/project', edition: 'standard' });
    expect(event.contexts.runtime.cwd).toBe('~');
    expect('server_name' in event).toBe(false);
  });

  test('macOS and Linux homes; Linux compares case as given', () => {
    const mac = redactEventInPlace({ message: 'open /Users/asha/Documents/a.md and /users/ASHA/b.md' }, { home: '/Users/asha/', userName: 'asha' });
    expect(mac.message).toBe('open ~/Documents/a.md and ~/b.md');
    const linux = redactEventInPlace({ message: 'open /home/asha/a.md, not /HOME/ASHA/b.md' }, { home: '/home/asha', caseInsensitive: false });
    expect(linux.message).toBe('open ~/a.md, not /HOME/ASHA/b.md');
  });

  test('the user name only as a whole word and only from 3 characters; no context removes only credentials', () => {
    const redact = eventTextRedactor({ userName: 'dev' });
    expect(redact('dev ran devtools for dev_ops and dev.')).toBe('<user> ran devtools for dev_ops and <user>.');
    expect(eventTextRedactor({ userName: 'al' })('al is short')).toBe('al is short');
    const event = redactEventInPlace({ message: `token ${key}`, extra: { output: 'model reply' } });
    expect(event).toEqual({ message: `token sk-${REDACTED_VALUE}`, extra: { output: REDACTED_VALUE } });
  });

  test('email addresses become <email> everywhere in the event; scoped packages, versions and file names stay (DSK-08)', () => {
    const event = redactEventInPlace({
      message: 'invite for asha.rao+beta@acme-corp.example.com failed',
      exception: { values: [{ value: 'git@github.com: Permission denied for Asha.Rao@Example.co.uk', stacktrace: { frames: [
        { filename: 'app:///node_modules/@sentry/electron/esm/main/index.js', lineno: 3 },
        { filename: '~/node_modules/.bun/electron@38.1.0/node_modules/electron/index.js', lineno: 9 },
        { filename: 'app:///dist/renderer/assets/icon@2x.png', lineno: 1 },
      ] } }] },
      breadcrumbs: [{ category: 'console', message: 'signed in as someone@example.test (org acme)' }],
      tags: { model: 'custom', release: 'nexgile-code@1.4.0' },
      user: { id: '6c1f1b8e-7a46-4d1d-9a59-6c1a8b7f0c2e' },
    });
    const text = JSON.stringify(event);
    for (const gone of ['asha.rao+beta@acme-corp.example.com', 'Asha.Rao@Example.co.uk', 'someone@example.test', 'git@github.com']) expect(text).not.toContain(gone);
    expect(event.message).toBe(`invite for ${EMAIL_PLACEHOLDER} failed`);
    expect(event.exception.values[0]!.value).toBe(`${EMAIL_PLACEHOLDER}: Permission denied for ${EMAIL_PLACEHOLDER}`);
    expect(event.breadcrumbs[0]!.message).toBe(`signed in as ${EMAIL_PLACEHOLDER} (org acme)`);
    expect(event.exception.values[0]!.stacktrace.frames.map(frame => frame.filename)).toEqual([
      'app:///node_modules/@sentry/electron/esm/main/index.js',
      '~/node_modules/.bun/electron@38.1.0/node_modules/electron/index.js',
      'app:///dist/renderer/assets/icon@2x.png',
    ]);
    expect(event.tags).toEqual({ model: 'custom', release: 'nexgile-code@1.4.0' });
    expect(event.user).toEqual({ id: '6c1f1b8e-7a46-4d1d-9a59-6c1a8b7f0c2e' });
  });

  test('survives cycles, deep nesting, numbers and missing parts, and returns the same object', () => {
    const cyclic: Record<string, unknown> = { path: '/home/asha/x' };
    cyclic.self = cyclic;
    let deep: Record<string, unknown> = { path: '/home/asha/deep' };
    for (let i = 0; i < 20; i++) deep = { next: deep };
    const event = { extra: { cyclic, deep }, breadcrumbs: [null, 7, { data: null }], level: 'error', timestamp: 1700000000.5 };
    expect(redactEventInPlace(event, { home: '/home/asha' })).toBe(event);
    expect(cyclic.path).toBe('~/x');
    expect(cyclic.self).toBe(cyclic);
    expect(event.timestamp).toBe(1700000000.5);
    expect(redactEventInPlace({}, { home: '/' })).toEqual({});
  });
});

describe('connection strings and the settings of a program (CIX-2)', () => {
  /** Not a real one: what must not be in any answer. */
  const S = 'Ex4mple';
  const FORMS: Array<[string, string, string]> = [
    ['a connection string', `<add name="Db" connectionString="Data Source=sql1;Initial Catalog=Shop;User ID=shop;Password=${S};MARS=True" />`, '<add name="Db" connectionString="Data Source=sql1;Initial Catalog=Shop;User ID=shop;Password=[REDACTED];MARS=True" />'],
    ['Pwd, in single quotes', `connectionString='Server=.;Uid=sa;Pwd=${S}'`, "connectionString='Server=.;Uid=sa;Pwd=[REDACTED]'"],
    ['a password in quotes with a semicolon in it', `connectionString="Server=.;Password=&quot;a;${S};b&quot;;Encrypt=True"`, 'connectionString="Server=.;Password=[REDACTED];Encrypt=True"'],
    ['a password in single quotes', `connectionString="Server=.;Password='a;${S}';Encrypt=True"`, 'connectionString="Server=.;Password=[REDACTED];Encrypt=True"'],
    ['a password with an ampersand', `connectionString="Server=.;Password=a&amp;${S};Encrypt=True"`, 'connectionString="Server=.;Password=[REDACTED];Encrypt=True"'],
    ['a password with a quote in the middle', `connectionString="Server=.;Password=x&quot;${S};Encrypt=True"`, 'connectionString="Server=.;Password=[REDACTED];Encrypt=True"'],
    ['the one inside Entity Framework’s', `connectionString="metadata=res://*/S.csdl;provider connection string=&quot;data source=.;password=${S};App=EF&quot;"`, 'connectionString="metadata=res://*/S.csdl;provider connection string=&quot;data source=.;password=[REDACTED];App=EF&quot;"'],
    ['a connection string over several lines', `connectionString="Server=.;\n  Password=${S};\n  Encrypt=True"`, 'connectionString="Server=.;\n  Password=[REDACTED];\n  Encrypt=True"'],
    ['a setting', `<add key="SmtpPassword" value="${S}"/>`, '<add key="SmtpPassword" value="[REDACTED]"/>'],
    ['the value before the key', `<add value="${S} b" key="Smtp.Password"/>`, '<add value="[REDACTED]" key="Smtp.Password"/>'],
    ['the value on the next line', `<add key="SmtpPassword"\r\n  value="${S}" />`, '<add key="SmtpPassword"\r\n  value="[REDACTED]" />'],
    ['a setting for one environment', `<add key="FtpPassword.Prod" value="${S}"/>`, '<add key="FtpPassword.Prod" value="[REDACTED]"/>'],
    ['a name with the word inside', `<add key="PasswordForFtp" value="${S}!"/>`, '<add key="PasswordForFtp" value="[REDACTED]"/>'],
    ['a connection string as a setting', `<add key="Shop" value="Server=.;Uid=sa;Pwd=${S}&amp;x"/>`, '<add key="Shop" value="Server=.;Uid=sa;Pwd=[REDACTED]"/>'],
    ['a key of a service', `<add key="CarrierKey" value="sk_live_${S}abcdefgh1"/>`, '<add key="CarrierKey" value="[REDACTED]"/>'],
    ['an attribute with spaces and semicolons', `<network host="m.test" userName="shop" password="p;${S} x" port="25"/>`, '<network host="m.test" userName="shop" password="[REDACTED]" port="25"/>'],
    ['a mixed pair of quotes', `<identity userName="u" password='it"s;${S}'/>`, "<identity userName=\"u\" password='[REDACTED]'/>"],
    ['the keys of a site', `<machineKey validationKey="${S}AB" decryptionKey="${S}01" validation="SHA1"/>`, '<machineKey validationKey="[REDACTED]" decryptionKey="[REDACTED]" validation="SHA1"/>'],
    ['a setting with its value in an element', `<setting name="ApiSecret" serializeAs="String">\n  <value>${S}</value>`, '<setting name="ApiSecret" serializeAs="String">\n  <value>[REDACTED]</value>'],
    ['Visual Studio’s settings', `<Setting Name="DbPassword" Scope="User">\n <Value Profile="(Default)">${S}</Value>`, '<Setting Name="DbPassword" Scope="User">\n <Value Profile="(Default)">[REDACTED]</Value>'],
    ['a connection string in an element', `<Value Profile="(Default)">Data Source=.;Password=a&amp;${S};X=1</Value>`, '<Value Profile="(Default)">Data Source=.;Password=[REDACTED];X=1</Value>'],
    ['an element named for it', `<ClearTextPassword>${S}</ClearTextPassword>`, '<ClearTextPassword>[REDACTED]</ClearTextPassword>'],
    ['a data source of a page', `<asp:SqlDataSource ConnectionString="Data Source=.;Password=${S}" />`, '<asp:SqlDataSource ConnectionString="Data Source=.;Password=[REDACTED]" />'],
    ['a constant of Visual Basic', `Const DbPassword As String = "${S} a"`, 'Const DbPassword As String = "[REDACTED]"'],
    ['a connection made in code', `New SqlConnection("Server=.;Uid=sa;Pwd=${S};")`, 'New SqlConnection("Server=.;Uid=sa;Pwd=[REDACTED];")'],
    ['a storage account', `AccountName=shop;AccountKey=${S}abc==;EndpointSuffix=x`, 'AccountName=shop;AccountKey=[REDACTED];EndpointSuffix=x'],
    ['a message bus', `value="Endpoint=sb://a.test/;SharedAccessKeyName=Root;SharedAccessKey=${S}="`, 'value="Endpoint=sb://a.test/;SharedAccessKeyName=Root;SharedAccessKey=[REDACTED]"'],
    ['a value that a package of SSIS marks as sensitive', `<DTS:Property DTS:Name="ParameterValue"\n DTS:Sensitive="1">${S}</DTS:Property>`, '<DTS:Property DTS:Name="ParameterValue"\n DTS:Sensitive="1">[REDACTED]</DTS:Property>'],
    ['a signed link', `https://a.test/x.zip?sv=20&amp;sig=${S}%3D&amp;se=1`, 'https://a.test/x.zip?sv=20&amp;sig=[REDACTED]&amp;se=1'],
  ];

  test.each(FORMS)('%s', (_, text, masked) => {
    expect(redactSecretsInMarkup(text)).toBe(masked);
    // the same in a log line and in a hit, where the other forms are looked for too
    expect(redactSecretsInText(text)).not.toContain(S);
    expect(redactSecretsInText(text).split('\n')).toHaveLength(text.split('\n').length);
    // masking twice changes nothing: the runner masks a hit, then platform-api does
    expect(redactSecretsInMarkup(masked)).toBe(masked);
  });

  test('a rule, a name and a text stay as they are', () => {
    for (const text of [
      '<add key="MaxDiscountPercent" value="15"/>', '<add key="PasswordMinLength" value="10"/>', '<add key="PasswordFormat" value="Hashed"/>', '<add key="TokenMinutes" value="30"/>', '<add key="SortKey" value="created"/>',
      '<add name="Db" connectionString="Server=sql1;Database=Shop;Integrated Security=SSPI"/>', '<asp:TextBox ID="txtPassword" TextMode="Password" runat="server"/>', '<PasswordBox PasswordChar="*"/>',
      '<data name="ForgotPassword" xml:space="preserve"><value>Forgot your password?</value></data>', 'If txtPassword.Text = "" Then', '<add key="SmtpPassword" value=""/>', '<Password></Password>', 'a = b', '', 'no settings here',
    ]) expect(redactSecretsInMarkup(text)).toBe(text);
  });

  test('a file keeps its lines, and any text is read in time in proportion to its size', () => {
    for (const unit of ['password=', 'password="', 'connectionString="', '<a Sensitive="1" ', '<a Sensitive="1">', '<a b="', '<add key="x" ', '&quot;', 'password=&quot;', ';password=', '<setting a="b" ', '<password>', "password='", ';pwd= a ', ';pwd=&amp;', ' ', 'a', '\n<add key="Password"\n value="x"']) {
      const text = unit.repeat(Math.ceil(300_000 / unit.length));
      const started = performance.now();
      const out = redactSecretsInMarkup(text);
      expect([unit, performance.now() - started < 1_000]).toEqual([unit, true]);
      expect(out.split('\n')).toHaveLength(text.split('\n').length);
    }
  });
});
