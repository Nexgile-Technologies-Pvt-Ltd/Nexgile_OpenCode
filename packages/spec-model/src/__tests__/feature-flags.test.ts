import { describe, expect, test } from 'bun:test';
import { flagCell, flagNamer, flagStateOf, isCustomersEnvironment, livePathOf, parseNotLive, rulesOfFlags, shareOf, type FlagState } from '../feature-flags.ts';
import { parseFeatureRules } from '../feature-rules.ts';

const on: FlagState = { state: 'on' };
const off: FlagState = { state: 'off' };
const unknown: FlagState = { state: 'unknown' };
const rule: FlagState = { state: 'rule' };

describe('the state of a flag', () => {
  test('a share of nobody is off and one of everybody is on; what is no share is unknown', () => {
    expect(shareOf(0)).toEqual(off);
    expect(shareOf(100)).toEqual(on);
    expect(shareOf(20)).toEqual({ state: 'share', percent: 20 });
    // so small a part is still a part, and so is all but a few
    expect(shareOf(0.0001)).toEqual({ state: 'share', percent: 0.001 });
    expect(shareOf(12.34567)).toEqual({ state: 'share', percent: 12.346 });
    for (const none of [-1, 101, Number.NaN, Number.POSITIVE_INFINITY]) expect(shareOf(none)).toEqual(unknown);
  });

  test('a cell reads as it was written, and anything else is unknown', () => {
    for (const state of [on, off, rule, unknown, shareOf(20), shareOf(0.5), { state: 'share', percent: null } as FlagState]) expect(flagStateOf(flagCell(state))).toEqual(state);
    expect(flagCell(shareOf(20))).toBe('20 %');
    for (const other of ['', 'ON', 'true', '20%', '20', '200 %', '-5 %', 'on ']) expect(flagStateOf(other)).toEqual(unknown);
  });

  test('which path customers go through', () => {
    expect(livePathOf([on, on])).toBe('on');
    expect(livePathOf([off])).toBe('off');
    // on in one country and off in the other, a share, or a rule: each path is that of a part of them
    for (const both of [[on, off], [shareOf(20)], [rule], [off, rule]]) expect(livePathOf(both)).toBe('both');
    // one environment that nobody knows is enough not to know
    for (const some of [[], [unknown], [on, unknown], [shareOf(20), unknown]]) expect(livePathOf(some)).toBe('unknown');
  });

  test('environments that customers use, by their names', () => {
    for (const name of ['production', 'Production', 'prod', 'PROD', 'prod-eu', 'eu_prod', 'eu.production', 'live', 'EU live', 'Produktion', 'productionEU', 'euProd', 'prd']) expect([name, isCustomersEnvironment(name)]).toEqual([name, true]);
    for (const name of ['', 'test', 'staging', 'pre-production', 'preprod', 'pre prod', 'non-prod', 'nonprod', 'not live', 'Vor-Produktion', 'nicht produktiv', 'product', 'delivery', 'olive', 'reproduction']) expect([name, isCustomersEnvironment(name)]).toEqual([name, false]);
  });
});

const DOCUMENT = `---
status: draft
---

# Prices

## Requirements

- REQ-PRC-001 Only while \`new-pricing\` is on (on in production since 3 March 2026), an order of 100
  or more gets 5 % off.
- A quote is valid for 30 days.

### Not live

- While \`new-pricing\` is off, an order below 50 pays 4 more
  (\`src/pricing.ts:7\`).

  A second paragraph.
- Nested **words** of \`loyalty-points\`

\`\`\`
- \`loyalty-points\` in a sample
## Requirements
\`\`\`

### Delivery

- An order arrives in 3 days, with \`express-delivery\` in one.

## Not live

* \`gift-wrap\`: gift wrap costs 3.

## Behaviour and rules

- A gift is wrapped by hand.
`;

describe('what stands under Not live', () => {
  test('its list items with their lines, up to the next heading of the same level or above', () => {
    expect(parseNotLive(DOCUMENT)).toEqual([
      { text: 'While new-pricing is off, an order below 50 pays 4 more (src/pricing.ts:7).', line: 14, endLine: 16 },
      { text: 'Nested words of loyalty-points', line: 18, endLine: 19 },
      { text: 'gift-wrap: gift wrap costs 3.', line: 31, endLine: 32 },
    ]);
    expect(parseNotLive('')).toEqual([]);
    expect(parseNotLive('- Not live\n')).toEqual([]);
  });

  test('a heading below it stays under it, and Windows line ends read the same', () => {
    const md = '## NOT LIVE\r\n\r\n### Prices\r\n\r\n- One\r\n- \r\n\r\n## Next\r\n\r\n- Two\r\n';
    expect(parseNotLive(md)).toEqual([{ text: 'One', line: 4, endLine: 5 }]);
  });

  test('none of it is a rule of the feature, and what follows is one again', () => {
    expect(parseFeatureRules(DOCUMENT).map((r) => r.text)).toEqual([
      'Only while new-pricing is on (on in production since 3 March 2026), an order of 100 or more gets 5 % off.',
      'A quote is valid for 30 days.',
      'An order arrives in 3 days, with express-delivery in one.',
      'A gift is wrapped by hand.',
    ]);
    // a deeper heading under Not live belongs to it
    expect(parseFeatureRules('## Requirements\n\n### Not live\n\n- Dead one\n\n#### Prices\n\n- Dead two\n\n### Prices\n\n- Alive\n').map((r) => r.text)).toEqual(['Alive']);
    // words that only mention it do not open it
    expect(parseFeatureRules('## Requirements\n\n### Not live yet in Austria\n\n- Alive\n').map((r) => r.text)).toEqual(['Alive']);
  });
});

describe('the rules of a flag', () => {
  test('a name is found whole, as it is written', () => {
    const name = flagNamer(['new-pricing', 'pricing', 'checkout.v2', 'checkout', 'newCart', 'a+b', 'größe-neu']);
    expect(name('Only while `new-pricing` is on')).toEqual(['new-pricing']);
    expect(name('Only while new-pricing is on.')).toEqual(['new-pricing']);
    for (const other of ['new-pricing-eu', 'old-new-pricing', 'New-Pricing', 'my_new-pricing', 'src/new-pricing/index.ts', 'shop.new-pricing', 'new-pricing.ts']) expect([other, name(other)]).toEqual([other, []]);
    expect(name('While checkout.v2 is on')).toEqual(['checkout.v2']);
    // a word of the language is a name only between marks
    expect(name('The checkout asks for the pricing.')).toEqual([]);
    expect(name('While `checkout` is on and "pricing" is off')).toEqual(['pricing', 'checkout']);
    expect(name('While newCart is on, a+b and größe-neu')).toEqual(['newCart', 'a+b', 'größe-neu']);
  });

  test('live rules with their ids first, then those that are not live', () => {
    expect(rulesOfFlags(DOCUMENT, ['new-pricing'])).toEqual([
      { flags: ['new-pricing'], ref: 'REQ-PRC-001', text: 'Only while new-pricing is on (on in production since 3 March 2026), an order of 100 or more gets 5 % off.', live: true },
      { flags: ['new-pricing'], ref: null, text: 'While new-pricing is off, an order below 50 pays 4 more (src/pricing.ts:7).', live: false },
    ]);
    expect(rulesOfFlags(DOCUMENT, ['loyalty-points', 'gift-wrap', 'summer-sale']).map((r) => [r.flags, r.live])).toEqual([[['loyalty-points'], false], [['gift-wrap'], false]]);
    expect(rulesOfFlags(DOCUMENT, ['summer-sale'])).toEqual([]);
    expect(rulesOfFlags('', ['new-pricing'])).toEqual([]);
  });

  test('a rule that rests on the state of a flag is one of it, whether it names it or not', () => {
    const md = '## Requirements\n\n- REQ-A-1 One.\n- REQ-A-2 With `b-two`.\n- Three.\n';
    expect(rulesOfFlags(md, ['a-one', 'b-two'], new Map([['REQ-A-1', ['a-one']], ['REQ-A-2', ['a-one', 'b-two']]])).map((r) => [r.ref, r.flags])).toEqual([
      ['REQ-A-1', ['a-one']],
      ['REQ-A-2', ['b-two', 'a-one']],
    ]);
  });
});
