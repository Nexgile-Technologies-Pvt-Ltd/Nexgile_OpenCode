import { describe, expect, it } from 'bun:test';
import { limitsOfRule } from '../hold-behavior.ts';
import { casesMissing, ruleLimits, ruleReadings, rulesNumber } from '../rule-limits.ts';
import { rewordedRule, rulesWithValues, ruleWords, valuesOfRule } from '../rule-values.ts';
import { sourceAnchorsOf } from '../source-anchors.ts';

const feature = (...rules: string[]) => ['# Replay limits', '', '## Requirements', '', ...rules, ''].join('\n');
const PRICE = [
  '- REQ-RLP-006: From {Events for reduction} events on, the replay costs 5 percent less.',
  '  _Value: Events for reduction: 500; BANK: 250_',
];
const KEPT = 'From {Events for reduction} events on, the replay costs 5 percent less. (Events for reduction: 500; BANK: 250)';
const textsOf = (markdown: string) => rulesWithValues(markdown).map((r) => r.text);

describe('a rule with its values', () => {
  it('has them behind its words, and another number is another text', () => {
    expect(rulesWithValues(feature(...PRICE))).toEqual([{ ref: 'REQ-RLP-006', text: KEPT, section: 'requirements', heading: null, line: 4, endLine: 5 }]);
    const [other] = textsOf(feature(PRICE[0]!, PRICE[1]!.replace('500', '400')));
    expect(other).toBe(KEPT.replace('500', '400'));
  });

  it('finds a value that another rule says, and each value its words name', () => {
    expect(
      textsOf(feature(...PRICE, '- After {events for reduction} events the operator is asked for {Yes of whom}.', '  _Value: Yes of whom: the shift lead; HARBOUR: the shift lead of the harbour_')),
    ).toEqual([KEPT, 'After {events for reduction} events the operator is asked for {Yes of whom}. (events for reduction: 500; BANK: 250) (Yes of whom: the shift lead; HARBOUR: the shift lead of the harbour)']);
  });

  it('is the rule itself without a value: a name in braces that nobody gave one, a path, and a value the words do not name', () => {
    const rules = ['- `GET /v1/replays/{id}` answers 200.', '- It costs {Price} for each event.', '- It is cut to two decimals.', '  _Value: Decimals: 2; BANK: 4_'];
    expect(textsOf(feature(...rules))).toEqual(['GET /v1/replays/{id} answers 200.', 'It costs {Price} for each event.', 'It is cut to two decimals.']);
    expect(textsOf(feature('- It costs {Price} for each event (Price: see the contract).'))).toEqual(['It costs {Price} for each event (Price: see the contract).']);
  });

  it('keeps within the length of a rule, and the values stay whole as long as they fit', () => {
    const many = Array.from({ length: 50 }, (_, i) => `C${i}: ${i}`).join('; ');
    const [text] = textsOf(feature(`- At most {Limit} events${' long'.repeat(750)}.`, `  _Value: Limit: 1; ${many}_`));
    expect(text!.length).toBe(4_000);
    expect(text!.endsWith('C49: 49)')).toBe(true);
    expect(textsOf(feature('- At most {Limit} events.', `  _Value: Limit: ${'long '.repeat(2_000)}_`))[0]!.length).toBeLessThanOrEqual(4_000);
  });

  it('gives the words and the values back', () => {
    expect(ruleWords(KEPT)).toBe('From {Events for reduction} events on, the replay costs 5 percent less.');
    expect([...valuesOfRule(KEPT)]).toEqual([['Events for reduction', ['500', 'BANK: 250']]]);
    for (const plain of ['At most 5 pieces (see the contract).', 'It costs {Price}.', 'It costs {Price} (net).']) {
      expect(ruleWords(plain)).toBe(plain);
      expect(valuesOfRule(plain).size).toBe(0);
    }
  });

  it('keeps its values in other words, as far as these name them', () => {
    expect(rewordedRule(KEPT, 'From {events for reduction} events on, it costs 6 percent less.')).toBe('From {events for reduction} events on, it costs 6 percent less. (Events for reduction: 500; BANK: 250)');
    expect(rewordedRule(KEPT, KEPT.replace('5 percent', '6 percent'))).toBe(KEPT.replace('5 percent', '6 percent'));
    expect(rewordedRule(KEPT, 'A replay always costs 6 percent less.')).toBe('A replay always costs 6 percent less.');
    expect(rewordedRule('At most 5 pieces.', 'At most 6 pieces.')).toBe('At most 6 pieces.');
  });

  it('is what evidence of the rule is read for', () => {
    expect(sourceAnchorsOf(feature(...PRICE), 'feature').find((a) => a.id === 'REQ-RLP-006')?.text).toBe(KEPT);
  });
});

describe('the limits of a rule with values', () => {
  it('are those of each variant, in the words of the rule', () => {
    expect(ruleReadings(KEPT)).toEqual(['From 500 events on, the replay costs 5 percent less.', 'From 250 events on, the replay costs 5 percent less.']);
    expect(ruleLimits(KEPT).map((l) => l.written)).toEqual(['500', '250']);
    expect(ruleLimits(ruleWords(KEPT))).toEqual([]);
    expect([rulesNumber(KEPT, '500'), rulesNumber(KEPT, '250'), rulesNumber(KEPT, '400')]).toEqual([true, true, false]);
    expect(limitsOfRule(KEPT).map((l) => l.values)).toEqual([['499', '500', '501'], ['249', '250', '251']]);
  });

  it('are asked for by the test cases', () => {
    const rule = { id: 'r1', text: KEPT };
    expect(casesMissing([rule], [{ ruleId: 'r1', limit: '500', side: 'at' }]).limits).toEqual([
      { ruleId: 'r1', limit: '500', sides: ['below', 'above'] },
      { ruleId: 'r1', limit: '250', sides: ['below', 'at', 'above'] },
    ]);
  });

  it('reads two values in one rule one after the other', () => {
    const text = 'Between {From} and {To} events wait. (From: 5; BANK: 10) (To: 100)';
    expect(ruleReadings(text)).toEqual(['Between 5 and 100 events wait.', 'Between 10 and 100 events wait.']);
  });
});
