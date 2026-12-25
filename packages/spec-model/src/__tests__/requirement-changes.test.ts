/** SCP-4: requirements compared by their IDs between two texts of a document, with stable and with numbered IDs. */
import { describe, expect, test } from 'bun:test';
import { compareRequirements, requirementItemsOf, type RequirementChange } from '../requirement-changes.ts';

type Req = [id: string, title: string, criteria: string[], story?: string];

const doc = (...reqs: Req[]) =>
  `# Requirements: Shop\n\nWords before the requirements.\n\n${reqs
    .map(([id, title, criteria, story]) => `## ${/^\d+$/.test(id) ? `Requirement ${id}` : id}: ${title}\n\n**User Story:** ${story ?? `As a buyer, I want ${title.toLowerCase()}, so that I can shop.`}\n\n### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`)
    .join('\n')}`;
const compare = (from: string, to: string, kind = 'requirements') => compareRequirements(requirementItemsOf(from, kind), requirementItemsOf(to, kind));
const line = (c: RequirementChange) => `${c.change} ${c.fromId !== null && c.fromId !== c.id ? `${c.fromId}>` : ''}${c.id}`;

const SHOW = 'WHEN a buyer opens the cart THE SYSTEM SHALL show every item with its price';
const REMOVE = 'WHEN a buyer removes an item THE SYSTEM SHALL take it out of the total';
const PAY = 'WHEN a buyer pays by card THE SYSTEM SHALL answer within 5 seconds';
const RECEIPT = 'WHEN the payment is accepted THE SYSTEM SHALL send a receipt by email';
const REFUND = 'IF an item arrives broken THEN THE SYSTEM SHALL pay it back within 14 days';
const POINTS = 'WHERE the buyer is a member THE SYSTEM SHALL add one point for each euro';

describe('requirements of a text', () => {
  test('stable and numbered ones with their criteria, the story without them, an ID written twice once', () => {
    const items = requirementItemsOf(`${doc(['REQ-CART-001', 'Cart', [SHOW, REMOVE]], ['2', 'Payment', [PAY]])}\n## Requirement 2: Payment again\n\n1. ${RECEIPT}\n`, 'requirements');
    expect(items.map((r) => [r.id, r.title, r.criteria.map((c) => c.id)])).toEqual([
      ['REQ-CART-001', 'Cart', ['AC-CART-001.1', 'AC-CART-001.2']],
      ['2', 'Payment', ['2.1']],
    ]);
    expect(items[0]!.text).toBe('**User Story:** As a buyer, I want cart, so that I can shop. ### Acceptance Criteria');
    expect(items[0]!.criteria[0]!.text).toBe(SHOW);
  });

  // Found in #1122: eight rules came into a feature after a baseline, and the comparison counted no new requirement
  test('a feature has its rules with an ID, wherever they stand, and none for a rule without one', () => {
    const before = '# Checkout\n\n## Requirements\n\nREQ-CHK-001: An order has a number.\n\n- REQ-CHK-002: A voucher counts **once**.\n- A rule nobody numbered yet.\n';
    const after = before.replace('counts **once**', 'counts twice').replace('- A rule', '- REQ-CHK-003: The office can print an order.\n- A rule');
    expect(requirementItemsOf(before, 'feature').map((r) => [r.id, r.title, r.text])).toEqual([['REQ-CHK-001', '', 'An order has a number.'], ['REQ-CHK-002', '', 'A voucher counts once.']]);
    expect(compareRequirements(requirementItemsOf(before, 'feature'), requirementItemsOf(after, 'feature')).map((c) => [c.change, c.id, c.fromTitle, c.title])).toEqual([
      ['changed', 'REQ-CHK-002', 'A voucher counts once.', 'A voucher counts twice.'],
      ['added', 'REQ-CHK-003', null, 'The office can print an order.'],
    ]);
  });

  test('a bug report has a line for each ID; other kinds and an empty text have none', () => {
    const bug = '# Bugfix: Total\n\n## Current Behavior\n\n- C1: WHEN an item is removed THEN THE SYSTEM keeps its price\n\n## Expected Behavior\n\n- E1: WHEN an item is removed THEN THE SYSTEM SHALL take its price out\n';
    expect(requirementItemsOf(bug, 'bugfix').map((r) => r.id)).toEqual(['C1', 'E1']);
    for (const kind of ['design', 'tasks', 'feature', 'steering', 'skill']) expect(requirementItemsOf(doc(['1', 'Cart', [SHOW]]), kind)).toEqual([]);
    expect(requirementItemsOf('', 'requirements')).toEqual([]);
  });
});

describe('comparing', () => {
  test('the same text, and one written with other spaces, lines and line ends, has no change', () => {
    const text = doc(['REQ-CART-001', 'Cart', [SHOW]], ['2', 'Payment', [PAY]]);
    expect(compare(text, text)).toEqual([]);
    expect(compare(text, text.replaceAll('\n', '\r\n'))).toEqual([]);
    expect(compare(text, text.replace('every item with its price', 'every item\n   with its   price'))).toEqual([]);
    // words before the requirements are not a requirement
    expect(compare(text, text.replace('Words before the requirements.', 'Other words.'))).toEqual([]);
  });

  test('stable IDs: added, removed and changed by ID wherever they stand; a new ID is a new requirement even with the old words', () => {
    const from = doc(['REQ-CART-001', 'Cart', [SHOW, REMOVE]], ['REQ-CART-002', 'Payment', [PAY]], ['REQ-CART-003', 'Refunds', [REFUND]]);
    const to = doc(['REQ-CART-003', 'Refunds', [REFUND]], ['REQ-CART-004', 'Payment', [PAY]], ['REQ-CART-001', 'Cart', [SHOW, REMOVE.replace('the total', 'the sum')]]);
    const changes = compare(from, to);
    expect(changes.map(line)).toEqual(['removed REQ-CART-002', 'added REQ-CART-004', 'changed REQ-CART-001']);
    expect(changes[2]).toEqual({
      change: 'changed',
      id: 'REQ-CART-001',
      fromId: 'REQ-CART-001',
      title: 'Cart',
      fromTitle: null,
      textChanged: false,
      criteria: [{ change: 'changed', id: 'AC-CART-001.2', fromId: 'AC-CART-001.2', from: REMOVE, to: REMOVE.replace('the total', 'the sum') }],
    });
    // removed and added ones carry what they said
    expect(changes[0]!.criteria).toEqual([{ change: 'removed', id: 'AC-CART-002.1', fromId: 'AC-CART-002.1', from: PAY, to: null }]);
    expect(changes[1]!.criteria).toEqual([{ change: 'added', id: 'AC-CART-004.1', fromId: null, from: null, to: PAY }]);
  });

  test('numbered IDs: a requirement taken out and the rest numbered again is one removed, and the others only have another number', () => {
    const from = doc(['1', 'Cart', [SHOW]], ['2', 'Payment', [PAY]], ['3', 'Refunds', [REFUND]], ['4', 'Points', [POINTS]]);
    const to = doc(['1', 'Cart', [SHOW]], ['2', 'Refunds', [REFUND]], ['3', 'Points', [POINTS.replace('one point', 'two points')]]);
    const changes = compare(from, to);
    expect(changes.map(line)).toEqual(['removed 2', 'renumbered 3>2', 'changed 4>3']);
    // its criteria did not change because the requirement has another number
    expect(changes[1]!.criteria).toEqual([]);
    expect(changes[2]!.criteria).toEqual([{ change: 'changed', id: '3.1', fromId: '4.1', from: POINTS, to: POINTS.replace('one point', 'two points') }]);
  });

  test('numbered IDs: two that changed places, one renamed, one reworded under its number, one written anew under it', () => {
    const from = doc(['1', 'Cart', [SHOW]], ['2', 'Payment', [PAY]], ['3', 'Refunds', [REFUND]], ['4', 'Points', [POINTS]]);
    expect(compare(from, doc(['1', 'Payment', [PAY]], ['2', 'Cart', [SHOW]], ['3', 'Refunds', [REFUND]], ['4', 'Points', [POINTS]])).map(line)).toEqual(['renumbered 2>1', 'renumbered 1>2']);
    const [renamed] = compare(from, doc(['1', 'Shopping cart', [SHOW], 'As a buyer, I want cart, so that I can shop.'], ['2', 'Payment', [PAY]], ['3', 'Refunds', [REFUND]], ['4', 'Points', [POINTS]]));
    expect(renamed).toMatchObject({ change: 'changed', id: '1', title: 'Shopping cart', fromTitle: 'Cart', textChanged: false, criteria: [] });
    const [story] = compare(from, doc(['1', 'Cart', [SHOW], 'As a clerk, I want to see a cart.'], ['2', 'Payment', [PAY]], ['3', 'Refunds', [REFUND]], ['4', 'Points', [POINTS]]));
    expect(story).toMatchObject({ change: 'changed', id: '1', fromTitle: null, textChanged: true, criteria: [] });
    // nothing of requirement 4 is left anywhere: the number says something else now
    const [anew] = compare(from, doc(['1', 'Cart', [SHOW]], ['2', 'Payment', [PAY]], ['3', 'Refunds', [REFUND]], ['4', 'Opening hours', ['WHILE a shop is closed THE SYSTEM SHALL show when it opens'], 'Visitors look for a shop.']));
    expect(anew).toMatchObject({ change: 'changed', id: '4', fromId: '4', title: 'Opening hours', fromTitle: 'Points' });
  });

  test('numbered IDs: one taken out and another written at the end are one removed and one added, however much of the form they share', () => {
    const before = doc(['1', 'Cart', [SHOW]], ['2', 'Gift wrap', ['WHERE the shop offers it, THE SYSTEM SHALL wrap the parcel']], ['3', 'Keep the cart', ['THE SYSTEM SHALL keep the cart for 30 days']]);
    const after = doc(['1', 'Cart', [SHOW]], ['2', 'Keep the cart', ['THE SYSTEM SHALL keep the cart for 30 days']], ['3', 'Share a cart', ['THE SYSTEM SHALL make a link that others can open']]);
    expect(compare(before, after).map(line)).toEqual(['removed 2', 'renumbered 3>2', 'added 3']);
    // the same in a language whose form has other words: what more than half of the requirements say tells nothing
    const german = (...reqs: Req[]) => doc(...reqs).replaceAll('As a buyer, I want', 'Als Käufer möchte ich').replaceAll('so that I can shop', 'damit ich einkaufen kann');
    const old = german(['1', 'Warenkorb', ['DAS SYSTEM SOLL jede Ware zeigen']], ['2', 'Geschenkpapier', ['DAS SYSTEM SOLL das Paket einpacken']], ['3', 'Merken', ['DAS SYSTEM SOLL den Korb behalten']], ['4', 'Steuern', ['DAS SYSTEM SOLL die Steuer nennen']]);
    const now = german(['1', 'Warenkorb', ['DAS SYSTEM SOLL jede Ware zeigen']], ['2', 'Merken', ['DAS SYSTEM SOLL den Korb behalten']], ['3', 'Steuern', ['DAS SYSTEM SOLL die Steuer nennen']], ['4', 'Teilen', ['DAS SYSTEM SOLL einen Link machen']]);
    expect(compare(old, now).map(line)).toEqual(['removed 2', 'renumbered 3>2', 'renumbered 4>3', 'added 4']);
  });

  test('numbered IDs: the same user story does not make two requirements one', () => {
    const story = 'As a buyer, I want this, so that I get my order.';
    const card: Req = ['1', 'Pay by card', [PAY], story];
    const before = doc(card, ['2', 'Pay by cheque', ['WHEN a buyer posts a cheque THE SYSTEM SHALL wait for the bank'], story]);
    const after = doc(card, ['3', 'Pay by phone', ['WHEN a buyer taps a phone THE SYSTEM SHALL accept it'], story]);
    expect(compare(before, after).map(line)).toEqual(['removed 2', 'added 3']);
  });

  test('criteria inside a requirement: one put on top renumbers the others and changes none of them', () => {
    const from = doc(['1', 'Cart', [SHOW, REMOVE]]);
    const to = doc(['1', 'Cart', [PAY, SHOW, REMOVE]]);
    const [change] = compare(from, to);
    expect(change).toMatchObject({ change: 'changed', id: '1' });
    expect(change!.criteria.map((c) => `${c.change} ${c.fromId ?? '-'}>${c.id}`)).toEqual(['added ->1.1', 'renumbered 1.1>1.2', 'renumbered 1.2>1.3']);
    // the same criteria in another order: the requirement says what it said
    expect(compare(from, doc(['1', 'Cart', [REMOVE, SHOW]])).map(line)).toEqual(['renumbered 1']);
    const [gone] = compare(from, doc(['1', 'Cart', [REMOVE]]));
    expect(gone!.criteria.map((c) => `${c.change} ${c.fromId}>${c.id}`)).toEqual(['removed 1.1>1.1', 'renumbered 1.2>1.1']);
  });

  test('a figure, a sign or a capital is a change; so is text of another script', () => {
    const from = doc(['REQ-A-001', '支払い 🧾', ['THE SYSTEM SHALL answer within 5 seconds', '支払いは5秒以内に確認されること']]);
    const [figure] = compare(from, from.replace('within 5 seconds', 'within 50 seconds'));
    expect(figure!.criteria).toEqual([{ change: 'changed', id: 'AC-A-001.1', fromId: 'AC-A-001.1', from: 'THE SYSTEM SHALL answer within 5 seconds', to: 'THE SYSTEM SHALL answer within 50 seconds' }]);
    expect(compare(from, from.replace('5秒以内', '9秒以内'))[0]!.criteria).toMatchObject([{ change: 'changed', id: 'AC-A-001.2' }]);
    expect(compare(from, from.replace('THE SYSTEM SHALL answer', 'THE SYSTEM SHALL ANSWER'))).toHaveLength(1);
  });

  test('a bug report: by the letter and number of its line', () => {
    const bug = (c: string, ...e: string[]) => `# Bugfix: Total\n\n## Current Behavior\n\n- C1: ${c}\n\n## Expected Behavior\n\n${e.map((x, i) => `- E${i + 1}: ${x}`).join('\n')}\n`;
    const c = 'WHEN an item is removed THEN THE SYSTEM keeps its price';
    const e = 'WHEN an item is removed THEN THE SYSTEM SHALL take its price out';
    const f = 'WHEN the cart is empty THEN THE SYSTEM SHALL show zero';
    const changes = compare(bug(c, e), bug(c, f, `${e} at once`), 'bugfix');
    expect(changes.map(line)).toEqual(['added E1', 'changed E1>E2']);
    expect(changes[1]).toMatchObject({ title: `${e} at once`, fromTitle: e, criteria: [] });
  });

  test('from nothing and to nothing', () => {
    const text = doc(['1', 'Cart', [SHOW]], ['REQ-X-002', 'Payment', [PAY]]);
    expect(compare('', text).map(line)).toEqual(['added 1', 'added REQ-X-002']);
    expect(compare(text, '').map(line)).toEqual(['removed 1', 'removed REQ-X-002']);
  });

  test('a long document rewritten from end to end is compared in under a second', () => {
    const many = (word: string) => doc(...Array.from({ length: 1000 }, (_, i): Req => [String(i + 1), `${word} ${i}`, [`WHEN ${word} ${i} THE SYSTEM SHALL do ${word} ${i * 7}`, `THE SYSTEM SHALL keep ${word} ${i * 13}`]]));
    const started = performance.now();
    const changes = compare(many('alpha'), many('omega'));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(changes).toHaveLength(1000);
    expect(changes.every((c) => c.change === 'changed')).toBe(true);
  });
});
