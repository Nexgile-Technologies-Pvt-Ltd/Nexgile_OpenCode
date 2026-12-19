/**
 * DOC-3's design blocks: a ```component and a ```model block read into their fields, each mistake named by code with
 * its line, limits, aliases refused, the fences of a document found (not inside other fences or front matter), and the
 * Decision scope's template and what the decision log reads of it; a category's document starts with its text.
 */
import { describe, expect, test } from 'bun:test';
import {
  DESIGN_BLOCK_LIMITS,
  DESIGN_BLOCK_NAME_PATTERN,
  designBlockKindOf,
  designBlockNameKey,
  designBlocksOfMarkdown,
  parseDesignBlock,
} from '../design-blocks.ts';
import { decisionFieldsOf, designFrontMatterOf, designTemplateSections, newDesignDocMarkdown } from '../project-docs.ts';

const COMPONENT = ['name: BillingService', 'responsibility: Makes and sends the invoices.', 'interfaces:', '  - POST /invoices', '  - invoice.sent event', 'depends_on:', '  - Ledger', 'owner: Payments team'].join('\n');
const MODEL = ['name: Invoice', 'fields:', '  - name: id', '    type: uuid', '  - name: total', '    type: decimal(12,2)', '    note: Tax included.'].join('\n');

describe('a component block', () => {
  test('reads its name, responsibility, interfaces, dependencies and owner', () => {
    expect(parseDesignBlock('component', COMPONENT)).toEqual({
      ok: true,
      block: { kind: 'component', name: 'BillingService', responsibility: 'Makes and sends the invoices.', interfaces: ['POST /invoices', 'invoice.sent event'], dependsOn: ['Ledger'], owner: 'Payments team' },
    });
  });

  test('only a name is required; one value alone is a list of one; empty lists and nulls are nothing', () => {
    expect(parseDesignBlock('component', 'name: Ledger')).toEqual({ ok: true, block: { kind: 'component', name: 'Ledger', responsibility: null, interfaces: [], dependsOn: [], owner: null } });
    expect(parseDesignBlock('component', 'name: Ledger\ndepends_on: Bank\ninterfaces:\nowner: ~')).toEqual({ ok: true, block: { kind: 'component', name: 'Ledger', responsibility: null, interfaces: [], dependsOn: ['Bank'], owner: null } });
  });

  test('other scripts and emoji in values; names with letters of any script', () => {
    const r = parseDesignBlock('component', 'name: Расчёты\nresponsibility: 請求書を作る 🧾');
    expect(r).toEqual({ ok: true, block: { kind: 'component', name: 'Расчёты', responsibility: '請求書を作る 🧾', interfaces: [], dependsOn: [], owner: null } });
    expect(DESIGN_BLOCK_NAME_PATTERN.test('Billing.Service-v2_x')).toBe(true);
    for (const bad of ['2fa', 'Billing Service', '#Billing', '', 'a'.repeat(65), 'Billing🧾']) expect(DESIGN_BLOCK_NAME_PATTERN.test(bad)).toBe(false);
    expect(designBlockNameKey('BillingService')).toBe(designBlockNameKey('billingservice'));
  });

  test('a number or a boolean as text is read as written', () => {
    const r = parseDesignBlock('component', 'name: Ledger\nowner: 0042\nresponsibility: true');
    expect(r.ok && r.block.kind === 'component' && [r.block.owner, r.block.responsibility]).toEqual(['0042', 'true']);
  });
});

describe('a model block', () => {
  test('reads its fields with their types and notes', () => {
    expect(parseDesignBlock('model', MODEL)).toEqual({
      ok: true,
      block: { kind: 'model', name: 'Invoice', fields: [{ name: 'id', type: 'uuid', note: null }, { name: 'total', type: 'decimal(12,2)', note: 'Tax included.' }] },
    });
  });

  test('a field without a name or a type, a field twice, a field that is not a mapping: each named with its place', () => {
    const r = parseDesignBlock('model', ['name: Invoice', 'fields:', '  - name: id', '  - type: uuid', '  - name: ID', '    type: text', '  - just text', '  - name: x', '    type: y', '    size: 3'].join('\n'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.name).toBe('Invoice');
    expect(r.errors.map((e) => [e.code, e.field ?? null, e.index ?? null, e.line])).toEqual([
      ['fieldIncomplete', 'type', 1, 3],
      ['fieldIncomplete', 'name', 2, 4],
      ['fieldTwice', null, 3, 5],
      ['fieldNotMapping', null, 4, 7],
      ['unknownField', 'size', 5, 10],
    ]);
  });
});

describe('mistakes, by code and line, and the text kept as typed', () => {
  const errorsOf = (kind: 'component' | 'model', source: string) => {
    const r = parseDesignBlock(kind, source);
    return r.ok ? [] : r.errors.map((e) => [e.code, e.field ?? null, e.line]);
  };

  test('not YAML: the parser says where', () => {
    const r = parseDesignBlock('component', 'name: Billing\nresponsibility: [unclosed');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errors[0]!.code).toBe('yaml');
    expect(r.errors[0]!.line).toBeGreaterThanOrEqual(2);
    expect(r.errors[0]!.message!.length).toBeGreaterThan(0);
  });

  test('empty, a list instead of a mapping, a missing or broken name, an unknown key, a list that is a mapping, text that is a list', () => {
    expect(errorsOf('component', '')).toEqual([['empty', null, null]]);
    expect(errorsOf('component', '   \n')).toEqual([['empty', null, null]]);
    expect(errorsOf('component', '- a\n- b')).toEqual([['notMapping', null, 1]]);
    expect(errorsOf('component', 'owner: Payments')).toEqual([['nameMissing', 'name', null]]);
    expect(errorsOf('component', 'name:\nowner: x')).toEqual([['nameMissing', 'name', 1]]);
    expect(errorsOf('component', 'name: Billing Service')).toEqual([['nameRule', 'name', 1]]);
    expect(errorsOf('component', 'name: Billing\ndepends-on: [Ledger]')).toEqual([['unknownField', 'depends-on', 2]]);
    expect(errorsOf('component', 'name: Billing\ninterfaces:\n  a: b')).toEqual([['notList', 'interfaces', 3]]);
    expect(errorsOf('component', 'name: Billing\nowner: [a, b]')).toEqual([['notText', 'owner', 2]]);
    expect(errorsOf('model', 'name: Invoice\nfields: id')).toEqual([['notList', 'fields', 2]]);
    // a name that is not text
    expect(errorsOf('component', 'name: [a]')).toEqual([['notText', 'name', 1]]);
  });

  test('a key twice is a YAML error; an alias is refused', () => {
    expect(errorsOf('component', 'name: A\nname: B')[0]![0]).toBe('yaml');
    expect(errorsOf('component', 'name: A\nowner: &o Team\nresponsibility: *o')).toEqual([['alias', null, 3]]);
  });

  test('limits: the longest text and list are fine, one more is not; a block over its size is not read', () => {
    const long = 'x'.repeat(DESIGN_BLOCK_LIMITS.textChars);
    expect(parseDesignBlock('component', `name: A\nresponsibility: ${long}`).ok).toBe(true);
    expect(errorsOf('component', `name: A\nresponsibility: ${long}x`)).toEqual([['tooLong', 'responsibility', 2]]);
    const items = (n: number) => Array.from({ length: n }, (_, i) => `  - i${i}`).join('\n');
    expect(parseDesignBlock('component', `name: A\ninterfaces:\n${items(DESIGN_BLOCK_LIMITS.listItems)}`).ok).toBe(true);
    expect(errorsOf('component', `name: A\ninterfaces:\n${items(DESIGN_BLOCK_LIMITS.listItems + 1)}`)).toEqual([['tooMany', 'interfaces', 3]]);
    expect(errorsOf('component', `name: A\nowner: ${'y'.repeat(DESIGN_BLOCK_LIMITS.sourceChars)}`)).toEqual([['tooLarge', null, null]]);
    expect(parseDesignBlock('component', `name: ${'N'.repeat(64)}`).ok).toBe(true);
    expect(errorsOf('component', `name: ${'N'.repeat(65)}`)).toEqual([['nameRule', 'name', 1]]);
  });

  test('a broken block still says its name when it could be read', () => {
    const r = parseDesignBlock('component', 'name: Billing\nsize: 3');
    expect(r).toEqual({ ok: false, kind: 'component', name: 'Billing', errors: [{ code: 'unknownField', line: 2, field: 'size' }] });
  });
});

describe('the blocks of a document', () => {
  test('component and model fences in order, with their line; other fences, code and front matter are not blocks', () => {
    const md = [
      '---',
      'inclusion: manual',
      '```component',
      'name: InFrontMatter',
      '```',
      '---',
      '# Billing',
      '',
      '```component',
      'name: BillingService',
      '```',
      '',
      '````markdown',
      '```model',
      'name: InsideAnotherFence',
      '```',
      '````',
      '',
      '~~~ Model extra words',
      'name: Invoice',
      '~~~',
      '',
      '```mermaid',
      'flowchart LR',
      '```',
      '',
      '```component',
      'name: NeverClosed',
    ].join('\n');
    expect(designBlocksOfMarkdown(md)).toEqual([
      { kind: 'component', source: 'name: BillingService', index: 0, line: 9 },
      { kind: 'model', source: 'name: Invoice', index: 1, line: 19 },
      { kind: 'component', source: 'name: NeverClosed', index: 2, line: 27 },
    ]);
    expect(designBlocksOfMarkdown('No blocks.\n')).toEqual([]);
    expect(designBlockKindOf('COMPONENT')).toBe('component');
    expect(designBlockKindOf('components')).toBeNull();
    expect(designBlockKindOf(null)).toBeNull();
  });
});

describe('the Decision scope and categories', () => {
  test("a decision's template: Context, Decision, Consequences, Status, Date with today's date", () => {
    expect(designTemplateSections('decision')).toEqual(['Context', 'Decision', 'Consequences', 'Status', 'Date']);
    const md = newDesignDocMarkdown('decision', 'Use Postgres for the ledger', { today: '2026-12-19' });
    expect(md).toContain('scope: decision\n');
    expect(md).toContain('# Use Postgres for the ledger\n');
    expect(md).toContain('## Status\n\nProposed\n');
    expect(md).toContain('## Date\n\n2026-12-19\n');
    expect(decisionFieldsOf(md)).toEqual({ status: 'Proposed', date: '2026-12-19' });
    expect(designFrontMatterOf(md)).toEqual({ systemDesign: true, scope: 'decision', category: null });
  });

  test('what the decision log reads: the first line of Status and a real Date; hints, code and bad dates are not', () => {
    expect(decisionFieldsOf('# D\n\n## Status\n\n**Accepted** by the team\n\n## Date\n\n2026-02-28\n')).toEqual({ status: 'Accepted by the team', date: '2026-02-28' });
    expect(decisionFieldsOf('# D\n\n## Status\n\n_Write the status._\n\n## Date\n\n2026-02-30\n')).toEqual({ status: null, date: null });
    expect(decisionFieldsOf('# D\n\n```\n## Status\nFake\n```\n\n## Date\n\nsoon\n')).toEqual({ status: null, date: null });
    expect(decisionFieldsOf('# D\n')).toEqual({ status: null, date: null });
    expect(decisionFieldsOf(`## Status\n\n${'S'.repeat(60)}\n`).status).toHaveLength(40);
  });

  test("a category's document: its name in the front matter, then the title and the category's starting text", () => {
    const md = newDesignDocMarkdown('category', 'Stripe', { category: { name: 'Integrations "outside"', startingText: '## Provider\r\n\r\n_Who runs it._\n' } });
    expect(md).toBe('---\ninclusion: manual\nkind: system-design\nscope: category\ncategory: "Integrations \\"outside\\""\n---\n\n# Stripe\n\n## Provider\n\n_Who runs it._\n');
    expect(designFrontMatterOf(md)).toEqual({ systemDesign: true, scope: 'category', category: 'Integrations "outside"' });
    expect(newDesignDocMarkdown('category', 'Empty', { category: { name: 'X', startingText: '  ' } })).toBe('---\ninclusion: manual\nkind: system-design\nscope: category\ncategory: "X"\n---\n\n# Empty\n');
    expect(designTemplateSections('category')).toEqual([]);
  });
});
