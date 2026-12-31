import { describe, expect, it } from 'bun:test';
import { wishIndex, type RuleToExplain, type Wish } from '../rule-reasons.ts';

const wish = (id: string, title: string, over: Partial<Wish> = {}): Wish => ({ id, title, text: '', outcome: 'done', on: '2025-05-01', done: '2025-05-20', commits: [], files: [], ...over });
const rule = (text: string, over: Partial<RuleToExplain> = {}): RuleToExplain => ({ id: 'r', text, feature: 'Orders', files: [], commits: null, since: null, ...over });

const SHOP: Wish[] = [
  wish('SHP-16', 'Free delivery from 50 euros instead of 40', { text: 'From 1 May 2025 on. The carrier has become more expensive.', files: ['shop:delivery-price.ts'], commits: ['c1'] }),
  wish('SHP-15', 'Raised beds come on a truck', { text: 'They do not fit into a parcel. 19 euros, also when the parcel is free, once for each order.', files: ['shop:delivery-price.ts'], commits: ['c0'], on: '2025-01-27', done: '2025-02-05' }),
  wish('SHP-18', 'Cancel an order oneself', { text: 'A button on the page of the order, so that nobody has to call us.', files: ['shop:cancel-order.ts'], commits: ['c2'] }),
  wish('SHP-33', 'Stop somebody who tries passwords', { text: 'After five wrong ones in a row the account is closed for 10 minutes.', files: ['shop:sign-in.ts'], commits: ['c3'] }),
  wish('SHP-30', 'Write to the customer when the parcel leaves', { text: 'By email. Then half of the calls end.' }),
  wish('SHP-28', 'My orders on several pages', { text: 'Ten on a page, the newest first.' }),
];
const best = (r: RuleToExplain, wishes = SHOP) => wishIndex(wishes).candidatesOf(r);

describe('wishIndex: candidates without a model', () => {
  it('finds a ticket by its words and numbers, in whatever form they stand', () => {
    const [first] = best(rule('Where the goods cost 50 euros or more, the parcel shall be delivered free.'));
    expect(first).toMatchObject({ wish: 'SHP-16', files: [], lines: false, days: null });
    expect(first!.words).toEqual(expect.arrayContaining(['50', '€', 'free']));
    expect(best(rule('When 5 wrong passwords were entered in a row, the account shall be closed for ten minutes.'))[0]!.wish).toBe('SHP-33');
  });

  it('says the most of a ticket whose commit wrote the lines of the rule, also when no word is the same', () => {
    const found = best(rule('Nobody pays twice.', { files: ['shop:delivery-price.ts'], commits: ['c0'], since: '2025-02-05' }));
    expect(found.map((c) => c.wish)).toEqual(['SHP-15', 'SHP-16']);
    expect(found[0]).toMatchObject({ lines: true, files: ['shop:delivery-price.ts'], days: 0 });
    expect(found[1]).toMatchObject({ lines: false, files: ['shop:delivery-price.ts'], days: -104 });
  });

  it('takes a file that every ticket changed for little', () => {
    const everywhere = SHOP.map((w) => ({ ...w, files: [...w.files, 'shop:main.ts'] }));
    const [rare] = best(rule('Nobody pays twice.', { files: ['shop:cancel-order.ts'] }), everywhere);
    expect(rare!.wish).toBe('SHP-18');
    expect(best(rule('Nobody pays twice.', { files: ['shop:main.ts'] }), everywhere).every((c) => c.score < rare!.score / 2)).toBe(true);
  });

  it('gives a rule that nobody asked for no candidate', () => {
    expect(best(rule('Amounts shall be kept in whole cents.', { feature: 'Money' }))).toEqual([]);
    expect(best(rule('…'))).toEqual([]);
    expect(wishIndex([]).candidatesOf(rule('A paid order shall not be cancelled.'))).toEqual([]);
  });

  it('puts one that was decided against behind one that is as near', () => {
    const wishes = [wish('A-1', 'A smallest order of 20 euros', { outcome: 'dropped' }), wish('A-2', 'A smallest order of 20 euros')];
    const found = best(rule('An order shall cost at least 20 euros.'), wishes);
    expect(found.map((c) => c.wish)).toEqual(['A-2', 'A-1']);
    expect(found[0]!.score).toBeGreaterThan(found[1]!.score);
  });

  it('takes the epic, the labels and the components of a ticket for its feature', () => {
    const wishes = [wish('B-1', 'Show the sum again', { group: 'Mobile app' }), wish('B-2', 'Show the sum again', { group: 'Basket and checkout' })];
    expect(best(rule('The sum shall be shown again.', { feature: 'Basket' }), wishes)[0]!.wish).toBe('B-2');
  });

  it('reads names of files as words, and writing without spaces as pairs of signs', () => {
    expect(best(rule('This is refused.', { feature: '', files: ['other:src/cancelOrder.ts'] }), [wish('C-1', 'Cancel an order')])).toEqual([]);
    const [found] = best(rule('支払い済みの注文は取り消せない。', { feature: '注文' }), [wish('D-1', '支払い済みの注文を取り消す'), wish('D-2', '在庫を数える')]);
    expect(found!.wish).toBe('D-1');
  });

  it('answers at most five, always in the same order, and of some ids only those', () => {
    const many = Array.from({ length: 30 }, (_, i) => wish(`E-${String(i).padStart(2, '0')}`, 'Cancel a paid order'));
    const found = best(rule('A paid order shall not be cancelled.'), many);
    expect(found.map((c) => c.wish)).toEqual(['E-00', 'E-01', 'E-02', 'E-03', 'E-04']);
    expect(wishIndex(many).candidatesOf(rule('A paid order shall not be cancelled.'), { among: new Set(['E-29']) }).map((c) => c.wish)).toEqual(['E-29']);
    expect(wishIndex(many).candidatesOf(rule('A paid order shall not be cancelled.'), { most: 2 })).toHaveLength(2);
  });

  it('is not carried away by a ticket that has a word of everything', () => {
    const long = wish('F-1', 'Notes', { text: SHOP.map((w) => `${w.title} ${w.text}`).join('\n').repeat(20) });
    expect(best(rule('Where the goods cost 50 euros or more, the parcel shall be delivered free.'), [...SHOP, long])[0]!.wish).toBe('SHP-16');
  });

  it('compares 1,000 rules with 2,000 tickets in seconds', () => {
    const words = 'order basket parcel voucher customer invoice account password refund return stock price delivery address label carrier card payment mail page filter search product plant seed nursery desk colleague report export'.split(' ');
    const some = (n: number, seed: number) => Array.from({ length: n }, (_, i) => words[(seed * 7 + i * i * 3 + i) % words.length]!).join(' ');
    const wishes = Array.from({ length: 2_000 }, (_, i) => wish(`W-${i}`, `${some(5, i)} ${i % 97}`, { text: some(120, i + 3), files: [`shop:src/${i % 300}.ts`] }));
    const from = performance.now();
    const index = wishIndex(wishes);
    for (let i = 0; i < 1_000; i++) index.candidatesOf(rule(`${some(12, i)} ${i % 97}`, { files: [`shop:src/${i % 300}.ts`] }));
    expect(performance.now() - from).toBeLessThan(20_000);
  }, 30_000);
});
