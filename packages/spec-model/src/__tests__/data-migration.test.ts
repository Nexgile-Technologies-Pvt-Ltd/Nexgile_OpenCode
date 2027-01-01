/**
 * RPL-2: the tables of a spec that moves data. The mapping of a made-up export with 40 tables and four planted
 * mistakes, types compared, the checks that must hold, rehearsals judged with exact decimals, and the CSV of values
 * (which takes counts and sums and refuses records). Every name and number here is made up.
 */
import { describe, expect, test } from 'bun:test';
import { runSpecChecks } from '../checks.ts';
import {
  checkMapping,
  checkMigrationChecks,
  decimalDifference,
  isMigrationDecimal,
  isShorterType,
  judgeRehearsal,
  mappingRows,
  MAX_MIGRATION_CHECK_NAME_CHARS,
  MAX_MIGRATION_CHECKS,
  MAX_REHEARSAL_CSV_CHARS,
  migrationChecks,
  parseRehearsalCsv,
  typesOfMapping,
} from '../data-migration.ts';
import { buildDataMigrationDesign, buildDataMigrationRequirements } from '../data-migration-template.ts';
import { buildStarterDocument } from '../starter-documents.ts';
import { hasOwnText } from '../starter-text.ts';
import { builtInTemplate, specTemplateType, templateGroup } from '../templates.ts';

const HEAD = ['| Old table and field | New table and field | Type | Rule | Example | Wrong values |', '| --- | --- | --- | --- | --- | --- |'];
const mapping = (...rows: string[]) => ['# Design Document: Move', '', '## Mapping', '', ...HEAD, ...rows, ''].join('\n');
const CHECK_HEAD = ['| Check | Old count or sum | New count or sum | Allowed difference | Reason |', '| --- | --- | --- | --- | --- |'];
const checksOf = (...rows: string[]) => ['# Requirements Document: Move', '', '## Checks that must hold', '', ...CHECK_HEAD, ...rows, ''].join('\n');

/** A made-up export: 40 tables of an old ERP system, with 6 fields each, and the mapping of each to its new table. */
function exportOf40Tables(): { tables: string[]; design(plant?: Record<string, string>): string } {
  const areas = ['customer', 'supplier', 'article', 'order', 'invoice', 'payment', 'stock', 'delivery', 'contract', 'account'];
  const parts = ['head', 'line', 'note', 'history'];
  const tables = areas.flatMap((area) => parts.map((part) => `old_${area}_${part}`));
  const fields: Array<[string, string, string]> = [
    ['id', 'id', 'integer → bigint, required'],
    ['name', 'title', 'varchar(80) → varchar(120), required'],
    ['amount', 'amount', 'numeric(12,2) → numeric(14,2)'],
    ['changed', 'updated_at', 'timestamp → timestamptz, required'],
    ['country', 'country_code', 'char(2) → char(2)'],
    ['remark', 'remark', 'varchar(400) → text'],
  ];
  return {
    tables,
    /** The design document: a section and a table for each old table; `plant` replaces the row of an old field. */
    design: (plant = {}) =>
      [
        '# Design Document: Replace the ERP system',
        '',
        '## Mapping',
        '',
        ...tables.flatMap((old) => {
          const target = old.replace(/^old_/, '');
          const rows = fields.map(([a, b, type]) => plant[`${old}.${a}`] ?? `| ${old}.${a} | ${target}.${b} | ${type} | copied | 1 → 1 | |`);
          return [`### ${old}`, '', ...HEAD, ...rows, ...(plant[old] ? [plant[old]!] : []), ''];
        }),
      ].join('\n'),
  };
}

describe('the mapping of a made-up export with 40 tables', () => {
  const made = exportOf40Tables();

  test('without mistakes nothing is found, over all 240 rows', () => {
    expect(new Set(made.tables).size).toBe(40);
    const rows = mappingRows(made.design())!;
    expect(rows).toHaveLength(240);
    expect(checkMapping(made.design())).toEqual([]);
  });

  test('the four planted mistakes are found, each on its line, and nothing else', () => {
    const design = made.design({
      // 1. a new field filled twice
      'old_supplier_note.remark': '| old_supplier_note.remark | supplier_note.title | varchar(400) → text | copied | a → a | |',
      // 2. a required new field without a source
      old_order_head: '| | order_head.currency | char(3), required | | EUR | |',
      // 3. an old field nobody decided about
      'old_payment_history.country': '| old_payment_history.country | | char(2) | | DE | |',
      // 4. a new type that holds less
      'old_account_line.name': '| old_account_line.name | account_line.title | varchar(80) → varchar(60), required | copied | a → a | |',
    });
    const found = checkMapping(design);
    const lineOf = (text: string) => design.split('\n').findIndex((l) => l.includes(text)) + 1;
    expect(found.map((f) => [f.code, f.severity, f.line])).toEqual([
      ['MIGRATION_TARGET_TWICE', 'error', lineOf('| old_supplier_note.remark |')],
      ['MIGRATION_NO_SOURCE', 'error', lineOf('order_head.currency')],
      ['MIGRATION_UNDECIDED', 'warning', lineOf('| old_payment_history.country |')],
      ['MIGRATION_SHORTER_TYPE', 'warning', lineOf('varchar(60)')],
    ]);
    // the first says where the other row is
    expect(found[0]!.values).toEqual({ target: 'supplier_note.title', first: lineOf('| old_supplier_note.name |') });
    expect(found[3]!.values).toEqual({ target: 'account_line.title', before: 'varchar(80)', after: 'varchar(60)' });
    // the Checks tab and the agent get them from the one function that runs every check
    const all = runSpecChecks([{ kind: 'design', markdown: design }]).findings.filter((f) => f.source === 'migration');
    expect(all.map((f) => [f.code, f.file, f.line, f.messageKey])).toEqual(found.map((f) => [f.code, 'design', f.line, `specs.migration.checks.${f.key}`]));
  });
});

describe('checkMapping', () => {
  const codes = (...rows: string[]) => checkMapping(mapping(...rows)).map((f) => `${f.code}:${f.severity}`);

  test('a decision is a new field, or a rule that says why the old one stays', () => {
    expect(codes('| a.b | | | not moved: nobody reads it | | |')).toEqual([]);
    expect(codes('| a.b | | | | | |')).toEqual(['MIGRATION_UNDECIDED:warning']);
    expect(codes('| a.b | — | | - | | |')).toEqual(['MIGRATION_UNDECIDED:warning']);
    // marked as unclear: the agent's proposals, and people's
    expect(codes('| a.b | ? c.d | | | | |')).toEqual(['MIGRATION_UNDECIDED:warning']);
    expect(codes('| a.b | c.d | | copied? | | |')).toEqual(['MIGRATION_UNDECIDED:warning']);
    expect(codes('| a.b | | | ? | | |')).toEqual(['MIGRATION_UNDECIDED:warning']);
  });

  test('a required new field needs an old one, or a rule for its value', () => {
    expect(codes('| | c.d | char(3), required | | | |')).toEqual(['MIGRATION_NO_SOURCE:error']);
    expect(codes('| | c.d | char(3) NOT NULL | | | |')).toEqual(['MIGRATION_NO_SOURCE:error']);
    expect(codes('| | c.d | char(3), required | always EUR | | |')).toEqual([]);
    expect(codes('| | c.d | char(3) | | | |')).toEqual([]);
  });

  test('the same new field, however it is written', () => {
    expect(codes('| a.b | c.d | | | | |', '| a.e | `C.D` | | | | |')).toEqual(['MIGRATION_TARGET_TWICE:error']);
    expect(codes('| a.b | "c"."d" | | | | |', '| a.e | [c].[d] | | | | |')).toEqual(['MIGRATION_TARGET_TWICE:error']);
    expect(codes('| a.b | c.first\\_name | | | | |', '| a.e | c.first_name | | | | |')).toEqual(['MIGRATION_TARGET_TWICE:error']);
    // fields that are joined are one row, and an old field may fill two new ones
    expect(codes('| a.first, a.last | c.name | | joined | | |', '| a.first | c.first | | | | |')).toEqual([]);
    expect(mappingRows(mapping('| a.first, a.last | c.name | | joined | | |'))![0]!.old).toEqual(['a.first', 'a.last']);
  });

  test('a shorter type is an info once Wrong values says what happens', () => {
    expect(codes('| a.b | c.d | varchar(100) → varchar(50) | | | |')).toEqual(['MIGRATION_SHORTER_TYPE:warning']);
    expect(codes('| a.b | c.d | varchar(100) -> varchar(50) | | | longer ones are cut and listed |')).toEqual(['MIGRATION_SHORTER_TYPE:info']);
    expect(codes('| a.b | c.d | varchar(20) to varchar(10) | | | |')).toEqual(['MIGRATION_SHORTER_TYPE:warning']);
  });

  test('the template, a document without a mapping, an example in a code block and other tables say nothing', () => {
    expect(checkMapping(buildDataMigrationDesign('Move'))).toEqual([]);
    expect(mappingRows(buildDataMigrationDesign('Move'))).toEqual([]);
    expect(mappingRows('# Design Document: X\n\n| Name | Value |\n| --- | --- |\n| a | b |\n')).toBeNull();
    expect(mappingRows(['```md', ...HEAD, '| a.b | | | | | |', '```', ''].join('\n'))).toBeNull();
    expect(mappingRows('')).toBeNull();
  });

  test('columns in another order, missing cells, escaped pipes, Windows line ends and no pipe at the ends', () => {
    const other = ['New table and field | TYPE | **Old table and field**', '--- | :--: | ---', 'c.d | char(3), required', 'c.e | | a\\|b', ''].join('\r\n');
    expect(mappingRows(other)!.map((r) => [r.line, r.target, r.old])).toEqual([[3, 'c.d', []], [4, 'c.e', ['a|b']]]);
    expect(checkMapping(other).map((f) => f.code)).toEqual(['MIGRATION_NO_SOURCE']);
  });

  test('a very long name is cut in the words of a finding', () => {
    const [found] = checkMapping(mapping(`| ${'x'.repeat(5000)} | | | | | |`));
    expect(found!.message.length).toBeLessThan(300);
  });
});

describe('types', () => {
  test('which new type holds less', () => {
    const shorter: Array<[string, string]> = [
      ['varchar(100)', 'varchar(99)'], ['VARCHAR2(100 CHAR)', 'nvarchar(50)'], ['text', 'varchar(4000)'], ['varchar', 'varchar(10)'], ['varchar(max)', 'varchar(8000)'],
      ['char(10)', 'char'], ['bigint', 'integer'], ['int(11)', 'smallint'], ['numeric(12,2)', 'numeric(10,2)'], ['numeric(12,2)', 'numeric(12,1)'], ['numeric(12,4)', 'numeric(14,2)'],
      ['numeric', 'numeric(38,2)'], ['numeric(12,2)', 'bigint'], ['bigint', 'numeric(18,0)'], ['double precision', 'real'], ['float(53)', 'float(24)'],
      ['timestamp', 'date'], ['timestamp with time zone', 'time'], ['bigint', 'varchar(10)'], ['numeric(12,2)', 'varchar(12)'], ['uuid', 'varchar(32)'], ['blob', 'varbinary(1000)'],
    ];
    for (const [before, after] of shorter) expect([before, after, isShorterType(before, after)]).toEqual([before, after, true]);
    const fits: Array<[string, string]> = [
      ['varchar(100)', 'varchar(100)'], ['varchar(100)', 'text'], ['char(2)', 'varchar(2)'], ['integer', 'bigint'], ['integer', 'numeric(10,0)'], ['numeric(10,2)', 'decimal(12,2)'],
      ['numeric(38,2)', 'numeric'], ['real', 'double precision'], ['date', 'timestamp'], ['timestamp', 'timestamptz'], ['timestamp(6)', 'timestamp(3) without time zone'], ['numeric(12,2)', 'varchar(13)'], ['bigint', 'varchar(20)'],
      // not comparable: another kind of value, or a type this does not know
      ['varchar(100)', 'integer'], ['boolean', 'integer'], ['money', 'numeric(10,2)'], ['geometry', 'text'], ['', ''],
    ];
    for (const [before, after] of fits) expect([before, after, isShorterType(before, after)]).toEqual([before, after, false]);
  });

  test('the two sides of a Type cell', () => {
    expect(typesOfMapping('varchar(100) → varchar(50), required')).toEqual({ before: 'varchar(100)', after: 'varchar(50)' });
    expect(typesOfMapping('numeric(12,2) => numeric(14,2) not null')).toEqual({ before: 'numeric(12,2)', after: 'numeric(14,2)' });
    for (const text of ['varchar(50)', '', '→', 'a → b → c', ' → text']) expect(typesOfMapping(text)).toBeNull();
  });
});

describe('the checks that must hold', () => {
  test('each named row, in order, the allowed difference 0 where none is given', () => {
    const markdown = checksOf('| Customers | rows of old_customer | rows of customer | | |', '| `Invoices 2025` | sum of amount | sum of total | 0.01 | rounding |', '| | a | b | 3 | no name |', '| — | | | | |');
    expect(migrationChecks(markdown)).toEqual([
      { name: 'Customers', old: 'rows of old_customer', new: 'rows of customer', allowed: '0', reason: '', line: 7 },
      { name: 'Invoices 2025', old: 'sum of amount', new: 'sum of total', allowed: '0.01', reason: 'rounding', line: 8 },
    ]);
    expect(checkMigrationChecks(markdown)).toEqual([]);
  });

  test('a document without the table is no migration; the template has the table and no check yet', () => {
    expect(migrationChecks('# Requirements Document: X\n')).toBeNull();
    const template = buildDataMigrationRequirements({ featureName: 'Move' });
    expect(migrationChecks(template)).toEqual([]);
    expect(checkMigrationChecks(template)).toEqual([]);
  });

  test('a difference that is no number and a name written twice are found; the first row counts, with nothing allowed', () => {
    const markdown = checksOf('| Customers | a | b | 5 % | |', '| customers  | a | b | 100 | |', '| Orders | a | b | -1 | |', '| Items | a | b | 1,5 | |');
    expect(checkMigrationChecks(markdown).map((f) => [f.code, f.severity, f.line])).toEqual([
      ['MIGRATION_CHECK_DIFFERENCE', 'error', 7],
      ['MIGRATION_CHECK_TWICE', 'error', 8],
      ['MIGRATION_CHECK_DIFFERENCE', 'error', 9],
      ['MIGRATION_CHECK_DIFFERENCE', 'error', 10],
    ]);
    expect(migrationChecks(markdown)!.map((c) => [c.name, c.allowed])).toEqual([['Customers', '0'], ['Orders', '0'], ['Items', '0']]);
    expect(runSpecChecks([{ kind: 'requirements', markdown }]).findings.filter((f) => f.source === 'migration')).toHaveLength(4);
  });

  test('more checks than a rehearsal holds are said once', () => {
    const rows = Array.from({ length: MAX_MIGRATION_CHECKS + 3 }, (_, i) => `| Check ${i + 1} | a | b | | |`);
    const found = checkMigrationChecks(checksOf(...rows));
    expect(found.map((f) => [f.code, f.line])).toEqual([['MIGRATION_CHECKS_MANY', 7 + MAX_MIGRATION_CHECKS]]);
    expect(migrationChecks(checksOf(...rows))).toHaveLength(MAX_MIGRATION_CHECKS + 3);
  });
});

describe('judgeRehearsal', () => {
  const one = (allowed: string) => migrationChecks(checksOf(`| Open invoices | sum | sum | ${allowed} | |`))!;

  test('AC2: a sum 0.01 off fails, and holds with an allowed difference of 0.01', () => {
    const values = [{ name: 'Open invoices', old: '1048576.10', new: '1048576.11' }];
    const failed = judgeRehearsal(one(''), values);
    expect(failed).toEqual({ held: false, results: [{ name: 'Open invoices', state: 'failed', old: '1048576.10', new: '1048576.11', difference: '0.01', allowed: '0' }], dropped: [] });
    expect(judgeRehearsal(one('0.009'), values).held).toBe(false);
    expect(judgeRehearsal(one('0.01'), values)).toMatchObject({ held: true, results: [{ state: 'held', difference: '0.01', allowed: '0.01' }] });
    expect(judgeRehearsal(one('0.01'), [{ name: 'Open invoices', old: '1048576.11', new: '1048576.10' }])).toMatchObject({ held: true, results: [{ difference: '-0.01' }] });
  });

  test('decimals are exact where floating point is not', () => {
    // a floating point difference is a little more than what is allowed
    expect(0.8 - 0.1 <= 0.7).toBe(false);
    expect(judgeRehearsal(one('0.7'), [{ name: 'open  INVOICES', old: '0.1', new: '0.8' }]).held).toBe(true);
    // and past 2^53 it reads two numbers as the same
    expect(Number('9007199254740992.01')).toBe(Number('9007199254740992.02'));
    expect(judgeRehearsal(one(''), [{ name: 'Open invoices', old: '9007199254740992.01', new: '9007199254740992.02' }]).results[0]!.difference).toBe('0.01');
    expect(judgeRehearsal(one(''), [{ name: 'Open invoices', old: '12000000', new: '12000000.00' }]).held).toBe(true);
  });

  test('a check without values does not hold; values of a check that is gone are set aside; no checks never holds', () => {
    const checks = migrationChecks(checksOf('| A | | | | |', '| B | | | | |'))!;
    const got = judgeRehearsal(checks, [{ name: 'A', old: '1', new: '1' }, { name: 'C', old: '1', new: '2' }]);
    expect(got.held).toBe(false);
    expect(got.results.map((r) => r.state)).toEqual(['held', 'missing']);
    expect(got.dropped).toEqual([{ name: 'C', old: '1', new: '2' }]);
    expect(judgeRehearsal([], [{ name: 'A', old: '1', new: '1' }]).held).toBe(false);
  });

  test('values that are no decimals never hold', () => {
    for (const bad of ['', '1,5', '1.234,56', '1e3', '٣', 'NaN', '1.', '.5', '+1', '0x10', '1 000', '9'.repeat(31)]) {
      expect(isMigrationDecimal(bad)).toBe(false);
      expect(decimalDifference(bad, '1')).toBeNull();
      expect(judgeRehearsal(one('100000'), [{ name: 'Open invoices', old: bad, new: bad }]).held).toBe(false);
    }
    expect(decimalDifference('-5', '5')).toBe('10');
    expect(decimalDifference('1.10', '1.1')).toBe('0');
    expect(decimalDifference('3', '0.5')).toBe('-2.5');
  });
});

describe('parseRehearsalCsv', () => {
  const known = { checks: ['Customers', 'Open invoices, 2025', 'Müller “Größe” 倉庫'], rules: ['1.1', '2.1', 'AC-MIG-001.2'] };
  const read = (text: string) => parseRehearsalCsv(text, known);

  test('the values of the checks, with quotes, other separators, a byte order mark and empty lines', () => {
    expect(read('check,old,new\nCustomers,12000000,11999998\n"Open invoices, 2025",10.10,10.11\n')).toEqual({
      ok: true, kind: 'checks', checks: [{ name: 'Customers', old: '12000000', new: '11999998' }, { name: 'Open invoices, 2025', old: '10.10', new: '10.11' }],
    });
    expect(read('\uFEFF\r\nNew;Old;Check\r\n2;1;customers\r\n\r\n;;\r\n')).toEqual({ ok: true, kind: 'checks', checks: [{ name: 'Customers', old: '1', new: '2' }] });
    expect(read('check\told\tnew\nMüller “Größe” 倉庫\t-1\t0')).toMatchObject({ ok: true, checks: [{ name: 'Müller “Größe” 倉庫', old: '-1', new: '0' }] });
    expect(read('check,old,new\n"customers",1,2')).toMatchObject({ ok: true });
  });

  test('a table that Excel saved: the line with its separator, a decimal comma where nothing else can be meant', () => {
    const values = (text: string) => {
      const got = read(text);
      return got.ok && got.kind === 'checks' ? got.checks.map((c) => [c.old, c.new]) : got;
    };
    expect(values('sep=;\r\ncheck;old;new\r\nCustomers;1;2\r\n')).toEqual([['1', '2']]);
    expect(values('sep=\t\ncheck\told\tnew\nCustomers\t1.5\t2')).toEqual([['1.5', '2']]);
    // the line is none that a person sees, so it does not count
    expect(read('sep=;\r\ncheck;old;new\r\nCustomers;x;2')).toEqual({ ok: false, error: 'number', line: 2 });
    // one number with two digits behind the comma, or four before it, says it for the whole file
    expect(values('check;old;new\nCustomers;10,10;1,234\n"Open invoices, 2025";1048576,125;-0,5')).toEqual([['10.10', '1.234'], ['1048576.125', '-0.5']]);
    // 1,234 alone may be a thousand and more: no number is guessed
    expect(read('check;old;new\nCustomers;1,234;5')).toEqual({ ok: false, error: 'number', line: 2 });
    expect(read('check\told\tnew\nCustomers\t10,10\t5')).toEqual({ ok: false, error: 'number', line: 2 });
    expect(read('check;old;new\nCustomers;1.234,5;10,10')).toEqual({ ok: false, error: 'number', line: 2 });
  });

  test('the rejected records of each rule, as counts', () => {
    expect(read('rule,rejected\n1.1,340\nac-mig-001.2,0\n')).toEqual({ ok: true, kind: 'rejected', rejected: [{ rule: '1.1', count: 340 }, { rule: 'AC-MIG-001.2', count: 0 }] });
    for (const bad of ['-1', '1.5', 'many', '', '9'.repeat(14)]) expect(read(`rule,rejected\n1.1,${bad}`)).toEqual({ ok: false, error: 'number', line: 2 });
    expect(read('rule,rejected\n9.9,1')).toEqual({ ok: false, error: 'unknown_rule', line: 2 });
    expect(read('rule,rejected\n1.1,1\n1.1,2')).toEqual({ ok: false, error: 'twice', line: 3 });
  });

  test('AC6: a file of records is refused, whatever it holds beside the values', () => {
    expect(read('customer_id,name,city\n1,Test Person,Berlin')).toEqual({ ok: false, error: 'header', line: 1 });
    expect(read('check,old,new,customer\nCustomers,1,1,Test Person')).toEqual({ ok: false, error: 'columns', line: 1 });
    expect(read('check,old,new\nTest Person,1,1')).toEqual({ ok: false, error: 'unknown_check', line: 2 });
    expect(read('check,old,new\nCustomers,Test,Person')).toEqual({ ok: false, error: 'number', line: 2 });
    expect(read('check,old,new\nCustomers,1,1,Test Person')).toEqual({ ok: false, error: 'cells', line: 2 });
  });

  test('columns at the end in which nothing stands are none, also where not every line has them', () => {
    const want = read('check,old,new\nCustomers,1,1');
    expect(want).toMatchObject({ ok: true });
    expect(read('check;old;new;;\r\nCustomers;1;1;;\r\n;;;;\r\n')).toEqual(want);
    expect(read('check,old,new,,\nCustomers,1,1')).toEqual(want);
    expect(read('check,old,new\nCustomers,1,1,')).toEqual(want);
    expect(read('check,old,new,\nCustomers,1,1,Test Person')).toEqual({ ok: false, error: 'columns', line: 1 });
  });

  test('empty, over-long and broken files', () => {
    for (const empty of ['', '\n\n', 'check,old,new', 'check,old,new\n\n']) expect(read(empty)).toMatchObject({ ok: false, error: 'empty' });
    expect(read('x'.repeat(MAX_REHEARSAL_CSV_CHARS + 1))).toEqual({ ok: false, error: 'too_long', line: 1 });
    expect(read('check,old,new\n"Customers,1,1')).toMatchObject({ ok: false, error: 'cells' });
    expect(read('check,old,new\nCustomers,1,1\ncustomers,2,2')).toEqual({ ok: false, error: 'twice', line: 3 });
    expect(read('check,old,new\n"Cust\nomers",1,1\nCustomers,1,x')).toEqual({ ok: false, error: 'unknown_check', line: 2 });
  });

  test('a name longer than a check may have is compared as the document reads it', () => {
    const long = 'A'.repeat(MAX_MIGRATION_CHECK_NAME_CHARS + 50);
    const [check] = migrationChecks(checksOf(`| ${long} | | | | |`))!;
    expect(check!.name).toHaveLength(MAX_MIGRATION_CHECK_NAME_CHARS);
    const got = parseRehearsalCsv(`check,old,new\n${long},1,1`, { checks: [check!.name], rules: [] });
    expect(got).toMatchObject({ ok: true, checks: [{ name: check!.name }] });
    expect(judgeRehearsal([check!], [{ name: long, old: '1', new: '1' }]).held).toBe(true);
  });
});

describe('the Data migration template', () => {
  test('three template types of the spec group, chosen for a feature spec only', () => {
    expect((['requirements', 'design', 'tasks'] as const).map((kind) => specTemplateType(kind, 'feature', undefined, 'data_migration'))).toEqual(['spec-migration-requirements', 'spec-migration-design', 'spec-migration-tasks']);
    expect(specTemplateType('design', 'feature', 'low-level', 'data_migration')).toBe('spec-migration-design');
    expect(specTemplateType('design', 'bugfix', undefined, 'data_migration')).toBe('spec-bugfix-design');
    expect(templateGroup('spec-migration-design')).toBe('spec');
    expect(buildStarterDocument('design', 'X', undefined, 'bugfix', undefined, undefined, { starter: 'data_migration' })).toBe(buildStarterDocument('design', 'X', undefined, 'bugfix'));
  });

  test('its requirements have the sections of the story, and the description as the introduction', () => {
    const text = buildStarterDocument('requirements', 'Replace the ERP system', '  Twelve million records.  ', 'feature', undefined, undefined, { starter: 'data_migration' });
    expect(text.split('\n').filter((l) => l.startsWith('#'))).toEqual([
      '# Requirements Document: Replace the ERP system', '## Introduction', '## What moves and what does not', '## History and cut-off date', '## Requirements',
      '### Requirement 1: Cleaning rules', '#### Acceptance Criteria',
      '## Checks that must hold', '## Personal data and deletion', '## Who signs',
    ]);
    expect(text).toContain('## Introduction\n\nTwelve million records.\n');
  });

  test('the checks read its documents: criteria covered by its tasks, and no error but the rule to fill in', () => {
    for (const standard of [undefined, { requirementIds: 'stable', terminology: true, behaviourRules: true }] as const) {
      const options = { starter: 'data_migration', ...(standard ? { standard } : {}) } as const;
      const files = (['requirements', 'design', 'tasks'] as const).map((kind) => ({ kind, markdown: buildStarterDocument(kind, 'Move customers', undefined, 'feature', undefined, undefined, options) }));
      const got = runSpecChecks(files);
      const ids = (standard ? ['AC-MC-001.1', 'AC-MC-001.2', 'AC-MC-001.3'] : ['1.1', '1.2', '1.3']);
      expect(got.findings.filter((f) => f.severity === 'error').map((f) => [f.code, f.criterionId])).toEqual([['ANALYZE_AMBIGUITY', ids[0]]]);
      // the first task and the last three name no criterion yet
      expect(got.findings.filter((f) => f.severity === 'warning').map((f) => f.message.split('.')[0])).toEqual([1, 3, 4, 5].map((n) => `Task ${n} has no _Requirements:_`));
      expect(got.traceability!.criteria.map((c) => c.id)).toEqual(ids);
      expect(got.traceability!.criteria.every((c) => c.tasks.length > 0)).toBe(true);
    }
  });

  test('a design nobody has written in yet has no text of its own', () => {
    expect(hasOwnText(buildDataMigrationDesign('Move'))).toBe(false);
  });

  test('the built-in templates hold the placeholders and follow the writing standard', () => {
    expect(builtInTemplate('spec-migration-requirements')).toContain('## Introduction\n\n{{description}}\n');
    expect(builtInTemplate('spec-migration-design')).toContain('# Design Document: {{title}}');
    const stable = { requirementIds: 'stable', terminology: false, behaviourRules: false } as const;
    expect(builtInTemplate('spec-migration-requirements', stable)).toContain('### REQ-{{prefix}}-001: Cleaning rules');
    expect(builtInTemplate('spec-migration-tasks', stable)).toContain('_Requirements: AC-{{prefix}}-001.1, AC-{{prefix}}-001.2_');
    expect(builtInTemplate('spec-migration-tasks')).toContain('_Requirements: 1.1, 1.2_');
  });
});
