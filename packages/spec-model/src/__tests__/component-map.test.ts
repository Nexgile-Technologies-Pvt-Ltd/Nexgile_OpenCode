/**
 * MAP-1: what a ```component block says for the map of the system (its title, kind, part, code and what it depends on
 * another for), each mistake with its line, and the text a program writes: a new block, and an existing one with more in it.
 */
import { describe, expect, test } from 'bun:test';
import { addToComponentSource, changeComponentSource, componentNameOf, componentSource, confirmComponentSource } from '../component-text.ts';
import { DESIGN_BLOCK_LIMITS, PART_KINDS, parseDesignBlock } from '../design-blocks.ts';

const block = (source: string) => {
  const r = parseDesignBlock('component', source);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.block;
};
const errorsOf = (source: string) => {
  const r = parseDesignBlock('component', source);
  return r.ok ? [] : r.errors.map((e) => [e.code, e.field ?? null, e.line]);
};

describe('a part of the system in a component block', () => {
  test('says its title, kind, part, code and what it depends on another for', () => {
    expect(
      block(['name: CheckoutService', 'title: Checkout service', 'kind: service', 'part_of: Shop', 'code:', '  - services/checkout', '  - acme/old-shop//checkout', 'depends_on:', '  - OrdersDb', '  - Payment gateway: takes the money', '  - Card provider:'].join('\n')),
    ).toEqual({
      kind: 'component',
      name: 'CheckoutService',
      title: 'Checkout service',
      part: 'service',
      partOf: 'Shop',
      responsibility: null,
      interfaces: [],
      code: ['services/checkout', 'acme/old-shop//checkout'],
      dependsOn: ['OrdersDb', 'Payment gateway', 'Card provider'],
      dependsFor: [{ on: 'Payment gateway', word: 'takes the money' }],
      owner: null,
    });
  });

  test('a block without them reads as it did, without a new key', () => {
    expect(Object.keys(block('name: Ledger\ndepends_on: [Bank]'))).toEqual(['kind', 'name', 'responsibility', 'interfaces', 'dependsOn', 'owner']);
  });

  test('every kind reads, in any case, and one that is not a kind is an error on its line', () => {
    for (const kind of PART_KINDS) expect(block(`name: A\nkind: ${kind.toUpperCase()}`)).toMatchObject({ part: kind });
    expect(errorsOf('name: A\nkind: server')).toEqual([['partKind', 'kind', 2]]);
    expect(errorsOf('name: A\nkind: [service]')).toEqual([['notText', 'kind', 2]]);
    expect(block('name: A\nkind:')).not.toHaveProperty('part');
  });

  test('titles in any language, and texts over their limits', () => {
    expect(block('name: A\ntitle: خدمة الدفع')).toMatchObject({ title: 'خدمة الدفع' });
    expect(errorsOf(`name: A\ntitle: ${'x'.repeat(DESIGN_BLOCK_LIMITS.titleChars + 1)}`)).toEqual([['tooLong', 'title', 2]]);
    expect(errorsOf(`name: A\ndepends_on:\n  - B: ${'x'.repeat(DESIGN_BLOCK_LIMITS.wordChars + 1)}`)).toEqual([['tooLong', 'depends_on', 3]]);
  });

  test('only a name with its words is taken for a dependency: two names, or a list, are errors', () => {
    expect(errorsOf('name: A\ndepends_on:\n  - B: x\n    C: y')).toEqual([['notText', 'depends_on', 3]]);
    expect(errorsOf('name: A\ndepends_on:\n  - B: [x]')).toEqual([['notText', 'depends_on', 3]]);
    // other lists hold texts only, as before
    expect(errorsOf('name: A\ninterfaces:\n  - B: x')).toEqual([['notText', 'interfaces', 3]]);
  });
});

describe('the text of a block a program writes', () => {
  test('a name from what people call it', () => {
    expect(componentNameOf('Payment gateway')).toBe('PaymentGateway');
    expect(componentNameOf('  2nd-level cache ')).toBe('ndLevelCache');
    expect(componentNameOf('Größe & Preis')).toBe('GrößePreis');
    expect(componentNameOf('—')).toBeNull();
    expect([...componentNameOf('x'.repeat(90))!]).toHaveLength(DESIGN_BLOCK_LIMITS.nameChars);
    // every name made reads as one
    for (const title of ['Payment gateway', 'خدمة الدفع', 'e\u0301tape', '支付网关', 'A/B: test "x"']) expect(parseDesignBlock('component', componentSource({ name: componentNameOf(title)!, title })).ok).toBe(true);
  });

  test('a new block reads back as what was given, whatever is in the words', () => {
    const source = componentSource({ name: 'CheckoutService', title: 'Checkout: "the" service', part: 'service', partOf: 'Shop', responsibility: '# Basket, prices & orders\nand more', code: ['services/checkout'], dependsOn: [{ on: 'OrdersDb' }, { on: 'Card: provider', word: 'takes the money: all of it' }] });
    expect(block(source)).toMatchObject({
      name: 'CheckoutService',
      title: 'Checkout: "the" service',
      part: 'service',
      partOf: 'Shop',
      responsibility: '# Basket, prices & orders\nand more',
      code: ['services/checkout'],
      dependsOn: ['OrdersDb', 'Card: provider'],
      dependsFor: [{ on: 'Card: provider', word: 'takes the money: all of it' }],
    });
  });

  test('more in a block that is there keeps what people wrote, their comments too', () => {
    const mine = 'name: Checkout   # the old name\nresponsibility: Basket\ndepends_on: [Ledger]';
    const more = addToComponentSource(mine, { part: 'service', code: ['services/checkout'], dependsOn: [{ on: 'ledger' }, { on: 'PaymentGateway', word: 'takes the money' }] })!;
    expect(more).toContain('# the old name');
    expect(block(more)).toMatchObject({ name: 'Checkout', responsibility: 'Basket', part: 'service', code: ['services/checkout'], dependsOn: ['Ledger', 'PaymentGateway'], dependsFor: [{ on: 'PaymentGateway', word: 'takes the money' }] });
    // one value alone becomes the first of the list
    expect(block(addToComponentSource('name: A\ndepends_on: B', { dependsOn: [{ on: 'C' }] })!)).toMatchObject({ dependsOn: ['B', 'C'] });
  });

  test('what it is for, before the places of its code, where the block says nothing of it', () => {
    expect(addToComponentSource('name: NIGHT # ours\nkind: job\ncode: jcl/NIGHT.jcl', { responsibility: 'Closes the day: all of it' })).toBe('name: NIGHT # ours\nkind: job\nresponsibility: "Closes the day: all of it"\ncode: jcl/NIGHT.jcl');
    expect(addToComponentSource('name: NIGHT\nresponsibility:\ncode: a', { responsibility: 'Closes the day' })).toBe('name: NIGHT\nresponsibility: Closes the day\ncode: a');
    expect(addToComponentSource('name: NIGHT\nresponsibility: Ours', { responsibility: 'Closes the day' })).toBeNull();
    expect(addToComponentSource('name: NIGHT', { responsibility: null })).toBeNull();
  });

  test('nothing to add, a kind that is said already, or a block that does not read: null', () => {
    expect(addToComponentSource('name: A\ndepends_on: [B]', { dependsOn: [{ on: 'b' }] })).toBeNull();
    expect(addToComponentSource('name: A\nkind: job', { part: 'service' })).toBeNull();
    expect(addToComponentSource('name: [A', { part: 'service' })).toBeNull();
    const full = `name: A\ndepends_on:\n${Array.from({ length: DESIGN_BLOCK_LIMITS.listItems }, (_, i) => `  - B${i}`).join('\n')}`;
    expect(addToComponentSource(full, { dependsOn: [{ on: 'C' }] })).toBeNull();
  });

  test('another title and another line: the rest stays as people wrote it, their comments too', () => {
    const was = ['# the basket', 'name: BasketMerge', 'kind: piece # inside', 'depends_on: [Store]', 'owner: Checkout'].join('\n');
    expect(changeComponentSource(was, { title: 'Joined baskets', responsibility: 'Two baskets: one' })).toBe(
      ['# the basket', 'name: BasketMerge', 'title: Joined baskets', 'kind: piece # inside', 'responsibility: "Two baskets: one"', 'depends_on: [Store]', 'owner: Checkout'].join('\n'),
    );
    const full = 'name: Orders\ntitle: Old\nresponsibility: Makes the order';
    expect(changeComponentSource(full, { title: 'New' })).toBe('name: Orders\ntitle: New\nresponsibility: Makes the order');
    // the name itself needs no title, and an empty line is none
    expect(changeComponentSource(full, { title: 'Orders', responsibility: '' })).toBe('name: Orders');
    expect(changeComponentSource(full, { responsibility: null })).toBe('name: Orders\ntitle: Old');
  });

  test('no change, a title over its limit, or a block that does not read: null', () => {
    expect(changeComponentSource('name: Orders', { title: 'Orders', responsibility: null })).toBeNull();
    expect(changeComponentSource('name: Orders\ntitle: A', { title: 'A' })).toBeNull();
    expect(changeComponentSource('name: Orders', { title: 'x'.repeat(DESIGN_BLOCK_LIMITS.titleChars + 1) })).toBeNull();
    expect(changeComponentSource('name: Orders\nnonsense: [', { title: 'A' })).toBeNull();
  });

  test('what an agent concluded says from where, and a person who confirms it takes only that away (DGN-1)', () => {
    const one = componentSource({ name: 'Thumbnails', part: 'job', code: ['functions/thumbs.ts'], concludedFrom: ['functions/thumbs.ts:12'] });
    expect(one).toBe('name: Thumbnails\nkind: job\ncode: functions/thumbs.ts\nconcluded_from: functions/thumbs.ts:12');
    expect(block(one)).toMatchObject({ concludedFrom: ['functions/thumbs.ts:12'] });
    expect(confirmComponentSource(one)).toBe('name: Thumbnails\nkind: job\ncode: functions/thumbs.ts');
    // what people wrote beside it stays
    const more = 'name: Thumbnails # ours\nconcluded_from:\n  - a.sql:3\n  - acme/web//b.ts:4\nowner: Pictures';
    expect(block(more)).toMatchObject({ concludedFrom: ['a.sql:3', 'acme/web//b.ts:4'] });
    expect(confirmComponentSource(more)).toBe('name: Thumbnails # ours\nowner: Pictures');
    // nothing to confirm, and a block that does not read
    expect(confirmComponentSource('name: Thumbnails')).toBeNull();
    expect(confirmComponentSource('name: [')).toBeNull();
    expect(errorsOf('name: A\nconcluded_from:\n  - B: x')).toEqual([['notText', 'concluded_from', 3]]);
  });
});
