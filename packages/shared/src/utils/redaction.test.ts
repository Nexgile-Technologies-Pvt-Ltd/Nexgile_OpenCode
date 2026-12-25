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
} from './redaction.ts';

describe('utils/redaction', () => {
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

  it('masks a password that a Chinese sentence gives, and leaves a rule about passwords alone', () => {
    const shown = ['数据库密码：Ro0t#2026，账号：root', '密码是abc12345。', 'password：Ro0t#2026', '密鑰="x9y8z7w6"', '口令 = 8888'].map((text) => redactSecretsInText(text));
    expect(shown).toEqual([`数据库密码：${REDACTED_VALUE}，账号：root`, `密码是${REDACTED_VALUE}。`, `password：${REDACTED_VALUE}`, `密鑰="${REDACTED_VALUE}"`, `口令 = ${REDACTED_VALUE}`]);
    for (const kept of ['密码：不能为空，长度6-20位', '忘记密码时发送验证码', '密码为空则拒绝', '令牌：由网关检查']) expect(redactSecretsInText(kept)).toBe(kept);
  });
});
