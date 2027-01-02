/** RUL-6: the rules of two runs over the same code: which are the same ones, and which say something else. */
import { describe, expect, test } from 'bun:test';
import { compareRules, compareRuns, COMPARED_RULES_MAX, runNumbers, type ComparedCode, type ComparedRule, type RulePair } from '../rule-comparison.ts';
import { MORE_ONLY_FIRST, MORE_ONLY_SECOND, MORE_WORDINGS, ONLY_FIRST, ONLY_SECOND, RULE_WORDINGS } from './fixtures/rule-wordings.ts';

const said = (text: string, ...code: ComparedCode[]): ComparedRule => ({ text, code });
const at = (path: string, from: number, to = from, text: string | null = null): ComparedCode => ({ repository: 'acme/shop', path, from, to, text });
const one = (first: ComparedRule, second: ComparedRule) => {
  const pairs = compareRules([first], [second]);
  return pairs.length === 1 ? pairs[0]! : null;
};
const difference = (first: string, second: string) => one(said(first), said(second))?.difference;

describe('two wordings of a rule', () => {
  test.each([
    ['a shop and an office', RULE_WORDINGS, ONLY_FIRST, ONLY_SECOND],
    ['other products', MORE_WORDINGS, MORE_ONLY_FIRST, MORE_ONLY_SECOND],
  ] as const)('of %s are paired in at least 18 of 20, among others and in another order, and no two that are not the same', (_, wordings, onlyFirst, onlySecond) => {
    expect(wordings).toHaveLength(20);
    const pairs = compareRules([...wordings.map((w) => w[0]), ...onlyFirst].map((t) => said(t)), [...wordings.map((w) => w[1]).reverse(), ...onlySecond].map((t) => said(t)));
    const isRight = (p: RulePair) => p.first !== null && p.first < 20 && p.second === 19 - p.first;
    const paired = pairs.filter((p) => p.first !== null && p.second !== null);
    expect(paired.filter(isRight).length).toBeGreaterThanOrEqual(18);
    expect(paired.filter((p) => !isRight(p))).toEqual([]);
    // the same rule in other words is not called a contradiction
    expect(paired.filter((p) => p.difference !== null)).toEqual([]);
  });

  test('every rule is there once, those without a partner alone', () => {
    const pairs = compareRules([said('An order can have at most 50 items.'), said('Tax is 19 %.')], [said('A discount code can be used once.'), said('The tax is 19 percent.')]);
    expect(pairs).toEqual([
      { first: 0, second: null, by: null, difference: null },
      { first: 1, second: 1, by: 'words', difference: null },
      { first: null, second: 0, by: null, difference: null },
    ]);
  });

  test('nothing, one list only, and words that say nothing', () => {
    expect(compareRules([], [])).toEqual([]);
    expect(compareRules([], [said('A rule.')])).toEqual([{ first: null, second: 0, by: null, difference: null }]);
    expect(compareRules([said('It is.')], [said('They are.')])).toHaveLength(2);
    expect(compareRules([said('…')], [said('…')])).toEqual([{ first: 0, second: 0, by: 'words', difference: null }]);
  });

  test('Chinese rules that say the same in other words', () => {
    const [first, second] = [['超过 500 元的退款需要主管签字。', '订单 60 分钟未付款自动取消。', '会员可以领取优惠券。'], ['优惠券可以被会员领取。', '六十分钟没有付款的订单会自动取消。', '退款超过五百元要主管签字。']];
    expect(compareRules(first.map((t) => said(t)), second.map((t) => said(t))).map((p) => [p.first, p.second, p.difference])).toEqual([[0, 2, null], [1, 1, null], [2, 0, null]]);
  });

  test('other scripts and signs', () => {
    expect(difference('注文は500円から送料無料です。', '注文は500円から送料無料です。')).toBeNull();
    expect(difference('Заказ можно отменить до отправки.', 'Отменить заказ можно только до отправки.')).toBeNull();
    expect(difference('The badge shows 🎉 for 10 sales.', 'For 10 sales the badge shows 🎉.')).toBeNull();
  });
});

describe('a pair that says something else', () => {
  test.each([
    ['An order over 500 € needs an approval.', 'Orders above 1,000 € need to be approved.', 'number'],
    ['Refunds are possible for 14 days.', 'Refunds are possible for 30 days after delivery.', 'number'],
    ['Der Rabatt beträgt 5 %.', 'Der Rabatt beträgt 10 %.', 'number'],
    ['The report runs at 6:00.', 'The report runs at 07:00.', 'number'],
    ['Calls go over HTTP/2.', 'Calls go over HTTP/1.1.', 'number'],
    ['注文は500円から送料無料です。', '注文は300円から送料無料です。', 'number'],
    ['A customer can cancel a paid order.', 'A customer cannot cancel a paid order.', 'negation'],
    ['Ein Kunde kann eine bezahlte Bestellung stornieren.', 'Ein Kunde kann eine bezahlte Bestellung nicht stornieren.', 'negation'],
    ['已发货的订单可以取消。', '已发货的订单不能取消。', 'negation'],
    ['退款在三天内完成。', '退款在 5 天内完成。', 'number'],
    ['Only owners can invite people.', 'Only admins can invite people.', 'term'],
    ['退款由财务处理。', '退款由客服处理。', 'term'],
    ['Orders above 500 € need approval.', 'Orders below 500 € need approval.', 'term'],
    // #2231: small words that turn the sentence round
    ['An order has at least 5 pieces of one article.', 'An order has at most 5 pieces of an article.', 'term'],
    ['An order has no more than 5 pieces.', 'An order has more than 5 pieces.', 'term'],
    ['Eine Bestellung hat mindestens 5 Stück.', 'Eine Bestellung hat höchstens 5 Stück.', 'term'],
    ['Une commande compte au moins 5 articles.', 'Une commande compte au plus 5 articles.', 'term'],
    ['A password has a minimum of 8 characters.', 'A password has at most 8 characters.', 'term'],
    ['An order can be changed before it is shipped.', 'An order can be changed after it is shipped.', 'term'],
    ['The file is deleted within 30 days.', 'The file is deleted after 30 days.', 'term'],
    ['A file has up to 25 MB.', 'A file has up to 25 GB.', 'term'],
    ['An account is locked for 30 minutes.', 'An account is locked for 900 seconds.', 'number'],
    ['注文は500円から送料無料です。', '注文は500円まで送料無料です。', 'term'],
    ['Ein Paket geht mit Unterschrift heraus.', 'Ein Paket geht ohne Unterschrift heraus.', 'term'],
  ] as const)('%s / %s: %s', (first, second, reason) => {
    expect(difference(first, second)).toBe(reason);
    expect(difference(second, first)).toBe(reason);
  });

  test.each([
    ['The report runs at 6:00.', 'The report runs at 06:00.'],
    ['The limit is 1,000 €.', 'The limit is 1.000 €.'],
    ['The limit is 1 000 €.', 'The limit is 1000.00 €.'],
    ['An account is locked after five wrong passwords.', 'An account is locked after 5 wrong passwords.'],
    // #2231: the same side of a limit in other words, and a "not" that turns the other side back
    ['An order has at most 5 pieces.', 'An order has no more than 5 pieces.'],
    ['An order has at most 5 pieces.', 'An order has up to 5 pieces.'],
    ['Eine Bestellung hat höchstens 5 Stück.', 'Eine Bestellung hat nicht mehr als 5 Stück.'],
    ['An order can be changed until it is shipped.', 'An order can no longer be changed once it is shipped.'],
    ['Orders up to 50 € need no approval.', 'Only orders over 50 € need approval.'],
    ['Only orders over 50 € need approval.', 'Orders over 50 € need approval.'],
    ['Orders over 50 € need approval.', 'Orders above 50 € need approval.'],
    // the same amount in another unit
    ['Goods come back within 24 hours.', 'Goods come back within one day.'],
    ['An account is locked for 30 minutes.', 'An account is locked for 1,800 seconds.'],
    ['An import has at most 1 million rows.', 'An import has at most 1,000,000 rows.'],
    // one says more than the other
    ['After 5 failed sign-ins the account is locked for 15 minutes.', 'The account is locked after 5 failed sign-ins.'],
  ])('%s / %s: the same', (first, second) => {
    expect(difference(first, second)).toBeNull();
  });
});

test('a rule and its opposite case each find their own wording, in whatever order they stand', () => {
  const valid = said('When the card is valid, the shop takes the payment.');
  const refused = said('When the card is not valid, the shop does not take the payment.');
  const swapped = said('The shop takes the payment before it sends the parcel.');
  const sends = said('The shop sends the parcel before it takes the payment.');
  const places = (first: ComparedRule[], second: ComparedRule[]) => compareRules(first, second).map((p) => [p.first, p.second, p.difference]);
  expect(places([valid, refused], [refused, valid])).toEqual([[0, 1, null], [1, 0, null]]);
  expect(places([valid, refused], [said('The payment is not taken by the shop when the card is not valid.'), said('The shop takes a payment when the card is valid.')])).toEqual([[0, 1, null], [1, 0, null]]);
  expect(places([swapped, sends], [sends, swapped])).toEqual([[0, 1, null], [1, 0, null]]);
  // with no better one there, the two still stand beside each other
  expect(places([valid], [refused])).toEqual([[0, 0, 'negation']]);
});

describe('the lines of code', () => {
  const LIMIT = 'if (order.total > 500 && !user.isManager) return needsApproval(order)';

  test('pair two wordings that share little', () => {
    const first = 'A purchase above 500 € has to be signed off.';
    const second = 'Without a manager, orders of more than 500 € wait for approval.';
    expect(one(said(first), said(second))).toBeNull();
    expect(one(said(first, at('src/order.ts', 12)), said(second, at('src/order.ts', 10, 14)))).toMatchObject({ by: 'code', difference: null });
  });

  test('a number that is part of a name is no other number than the one of the other rule', () => {
    const code = at('src/cart.proto', 23, 27);
    const pair = one(said('The service exposes AddItem, GetCart and EmptyCart and serves them over HTTP/2.', code), said('The cart service serves three requests: add an item, get a cart and empty a cart.', code));
    expect(pair).toMatchObject({ by: 'code' });
    expect(pair?.difference).not.toBe('number');
  });

  test('of the same lines, each rule finds the one that says the same', () => {
    const code = at('src/order.ts', 12, 12, LIMIT);
    const pairs = compareRules(
      [said('An order over 500 € needs an approval.', code), said('What a manager orders needs no approval.', code)],
      [said('A manager orders without an approval.', code), said('Orders of more than 500 € have to be approved.', code)],
    );
    expect(pairs.map((p) => [p.first, p.second, p.by])).toEqual([[0, 1, 'code'], [1, 0, 'code']]);
  });

  test('what shares the lines and hardly a word is shown beside each other as something else', () => {
    const code = at('src/order.ts', 12, 12, LIMIT);
    expect(one(said('Expensive baskets are reviewed.', code), said('Users with a role buy at once.', code))).toMatchObject({ first: 0, second: 0, by: 'code', difference: 'words' });
  });

  test('a rule the other run does not have is not hidden behind one of the same lines that has its partner', () => {
    const code = at('src/order.ts', 12, 12, LIMIT);
    const pairs = compareRules([said('An order over 500 € needs an approval.', code)], [said('Orders above 500 € need approval.', code), said('A manager is asked by email.', code)]);
    expect(pairs).toEqual([
      { first: 0, second: 0, by: 'code', difference: null },
      { first: null, second: 1, by: null, difference: null },
    ]);
  });

  test('are the same ones when a push moved them, and others when only their numbers are', () => {
    const [first, second] = ['Expensive baskets are reviewed.', 'Users with a role buy at once.'];
    expect(one(said(first, at('src/order.ts', 12, 12, LIMIT)), said(second, at('src/order.ts', 40, 40, `  ${LIMIT}`)))).toMatchObject({ by: 'code' });
    expect(one(said(first, at('src/order.ts', 12, 12, LIMIT)), said(second, at('src/order.ts', 12, 12, 'const shipping = total > 50 ? 0 : 4.9')))).toBeNull();
    // a brace alone says nothing
    expect(one(said(first, at('src/order.ts', 12, 12, '}')), said(second, at('src/order.ts', 80, 80, '}')))).toBeNull();
  });

  test('of another file, or another repository, are others', () => {
    const [first, second] = ['Expensive baskets are reviewed.', 'Users with a role buy at once.'];
    expect(one(said(first, at('src/order.ts', 12)), said(second, at('src/orders.ts', 12)))).toBeNull();
    expect(one(said(first, at('src/order.ts', 12)), said(second, { ...at('src/order.ts', 12), repository: 'acme/pay' }))).toBeNull();
    expect(one(said(first, at('src/order.ts', 12)), said(second, { ...at('src/order.ts', 12), repository: 'Acme/Shop' }))).not.toBeNull();
  });
});

describe('one rule in two', () => {
  const both = said('Tax is 19 %, and 7 % for food and books.');
  const parts = [said('Tax is 19 %.'), said('Food and books have a tax of 7 %.')];

  test('is the same rule, whichever run cut it', () => {
    expect(compareRules([both], parts)).toEqual([
      { first: 0, second: 0, by: 'words', difference: null },
      { first: 0, second: 1, by: 'words', difference: null },
    ]);
    expect(compareRules(parts, [both])).toEqual([
      { first: 0, second: 0, by: 'words', difference: null },
      { first: 1, second: 0, by: 'words', difference: null },
    ]);
  });

  test('is not when the part names another number', () => {
    const pairs = compareRules([both], [parts[0]!, said('Food and books have a tax of 5 %.')]);
    expect(pairs.some((p) => p.second === 1 && p.first !== null && p.difference === null)).toBe(false);
  });
});

test('long lists are compared up to a limit, and what is after it stands alone', () => {
  const many = Array.from({ length: COMPARED_RULES_MAX + 1 }, (_, i) => said(`Rule ${i + 2} of the shop.`));
  const pairs = compareRules(many, many);
  expect(pairs).toHaveLength(COMPARED_RULES_MAX + 2);
  expect(pairs.filter((p) => p.first === p.second && p.difference === null)).toHaveLength(COMPARED_RULES_MAX);
});

describe('several runs', () => {
  const runs = [
    [said('An order over 500 € needs an approval.'), said('A discount code can be used once per customer.'), said('Shipping is free from 50 €.')],
    [said('Orders above 500 € have to be approved.'), said('Shipping is free from 60 €.')],
    [said('Orders of more than 500 € need approval.'), said('Every customer can use a discount code a single time.'), said('Shipping is free from 50 €.'), said('Tax is 19 %.')],
  ];

  test('count what all have, what some have and what they contradict each other about', () => {
    const found = compareRuns(runs);
    expect(found).toEqual([
      { rules: [[0], [0], [0]], verdict: 'all', difference: null },
      { rules: [[1], [], [1]], verdict: 'some', difference: null },
      { rules: [[2], [1], [2]], verdict: 'different', difference: 'number' },
      { rules: [[], [], [3]], verdict: 'some', difference: null },
    ]);
    expect(runNumbers(found)).toEqual({ rules: 4, all: 1, some: 2, different: 1 });
  });

  test('one run, and none', () => {
    expect(runNumbers(compareRuns([runs[0]!]))).toEqual({ rules: 3, all: 3, some: 0, different: 0 });
    expect(compareRuns([])).toEqual([]);
  });
});
