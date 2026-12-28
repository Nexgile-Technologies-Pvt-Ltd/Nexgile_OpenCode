import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { drawSample, figureOf, goalStand, GRADES_BETWEEN, halfOf, isDouble, isEnough, layersOf, MONEY_WEIGHT, movesMoney, plainGrades, rulesNeeded, wilson, Z95, type Layer, type LayerGrades, type RuleToDraw } from '../rule-samples.ts';

const GOAL = { share: 0.97, within: 0.03 };
const rankOf = (seed: string) => (id: string) => createHash('sha256').update(`${seed} ${id}`).digest('hex');
const rules = (areas: ReadonlyArray<[area: string, money: boolean, size: number]>): RuleToDraw[] => areas.flatMap(([area, money, size]) => Array.from({ length: size }, (_, i) => ({ id: `${area}${money ? '$' : ''}${i}`, area, money })));
const sizesOf = (layers: readonly Layer[]) => layers.map((l) => l.ruleIds.length);
/** Numbers from 0 to 1 that are the same in every run. */
function chance(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

describe('where money moves', () => {
  test.each([
    'The second reminder adds 5.00 EUR.',
    'A policy that was unpaid for 61 days ends.',
    'The surrender value is at least the sum of the premiums.',
    'Der Beitrag wird am ersten Tag des Monats fällig.',
    'Eine Mahnung kostet 4 €.',
    'Refunds go to the account that paid.',
  ])('%s', (text) => expect(movesMoney(text)).toBe(true));
  test.each(['The clerk opens the case.', 'A customer below 18 is refused.', 'Interested customers get a letter.', 'The first reminder goes out after 14 days.', 'Costa Rica has its own form.', ''])('not: %s', (text) => expect(movesMoney(text)).toBe(false));
});

describe('the layers', () => {
  test('an area is one, apart where money moves; areas whose share is below one place lie together', () => {
    const layers = layersOf(rules([['big', true, 300], ['big', false, 600], ['two', false, 2], ['three', false, 3], ['four', true, 1], ['mid', false, 90]]), 160);
    expect(layers.map((l) => [l.area, l.money, l.ruleIds.length])).toEqual([['big', true, 300], ['four', true, 1], ['big', false, 600], ['mid', false, 90], [null, false, 5]]);
  });
  test('a small area alone keeps its name; every rule is in exactly one', () => {
    const all = rules([['a', false, 500], ['b', false, 2], ['c', true, 7]]);
    const layers = layersOf(all, 100);
    expect(layers.map((l) => l.area)).toEqual(['c', 'a', 'b']);
    expect(layers.flatMap((l) => l.ruleIds).toSorted()).toEqual(all.map((r) => r.id).toSorted());
    expect(layersOf([], 100)).toEqual([]);
  });
  test('the order in which the rules come changes nothing', () => {
    const all = rules([['a', false, 40], ['b', true, 30], ['c', false, 20]]);
    const draw = (list: RuleToDraw[]) => {
      const layers = layersOf(list, 60);
      return drawSample(layers, 60, rankOf('s')).map((d) => [d.ruleId, layers[d.layer]!.area]);
    };
    expect(draw(all.toReversed())).toEqual(draw(all));
  });
});

describe('the draw', () => {
  const all = rules([['terms', true, 900], ['terms', false, 1_400], ['claims', true, 500], ['claims', false, 2_100], ['letters', false, 320], ['agents', true, 60], ['agents', false, 41]]);
  const layers = layersOf(all, 160);

  test('the same seed gives the same sample, another seed another one, and no rule comes twice', () => {
    const [a, again, b] = ['one', 'one', 'two'].map((seed) => drawSample(layers, 400, rankOf(seed)).map((d) => d.ruleId));
    expect(again).toEqual(a!);
    expect(new Set(a).size).toBe(400);
    expect(b!.filter((id) => a!.includes(id)).length).toBeLessThan(100);
  });

  test('more rules are the next ones of the same draw', () => {
    expect(drawSample(layers, 400, rankOf('one')).slice(0, 160)).toEqual(drawSample(layers, 160, rankOf('one')));
  });

  test('at every length each layer has its share, within one rule; where money moves twice as much', () => {
    const sizes = sizesOf(layers);
    const weights = layers.map((l) => l.ruleIds.length * (l.money ? MONEY_WEIGHT : 1));
    const sum = weights.reduce((a, b) => a + b, 0);
    const taken = sizes.map(() => 0);
    let worst = 0;
    for (const [i, d] of drawSample(layers, 1_000, rankOf('one')).entries()) {
      taken[d.layer]!++;
      for (const [l, n] of taken.entries()) worst = Math.max(worst, Math.abs(n - ((i + 1) * weights[l]!) / sum));
    }
    expect(worst).toBeLessThanOrEqual(1);
  });

  test('a layer that is used up gives its places to the others; all rules are drawn at last', () => {
    const few = layersOf(rules([['a', true, 3], ['b', false, 27]]), 30);
    const draw = drawSample(few, 2_500, rankOf('one'));
    expect(draw).toHaveLength(30);
    expect(new Set(draw.map((d) => d.ruleId)).size).toBe(30);
    expect(drawSample([], 10, rankOf('one'))).toEqual([]);
  });

  test('every rule of a layer has the same chance', () => {
    const small = layersOf(rules([['a', false, 10]]), 10);
    const first = new Map<string, number>();
    for (let i = 0; i < 2_000; i++) for (const d of drawSample(small, 3, rankOf(`seed ${i}`))) first.set(d.ruleId, (first.get(d.ruleId) ?? 0) + 1);
    // 600 each, give or take what chance does
    for (const n of first.values()) expect(Math.abs(n - 600)).toBeLessThan(100);
    expect(first.size).toBe(10);
  });

  test('one in each ten places is given to two experts', () => {
    const doubles = Array.from({ length: 200 }, (_, i) => i + 1).filter((place) => isDouble(place, (ten) => ten * 7 + 3));
    expect(doubles).toHaveLength(20);
    expect(doubles.map((d) => Math.ceil(d / 10))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    // which one of the ten the seed says: nobody can know it from the place
    const at = Array.from({ length: 10 }, (_, pick) => Array.from({ length: 10 }, (_, i) => i + 1).filter((place) => isDouble(place, () => pick + 30)));
    expect(at).toEqual(Array.from({ length: 10 }, (_, pick) => [pick + 1]));
  });
});

/** The range worked out in another way: all true shares that such a sample would not be a surprise for, found by halving. */
function secondOpinion(share: number, n: number): { from: number; to: number } {
  const surprise = (truth: number) => Math.abs(share - truth) / Math.sqrt((truth * (1 - truth)) / n) - 1.959963984540054;
  const edge = (inside: number, outside: number) => {
    let [a, b] = [inside, outside];
    for (let i = 0; i < 200; i++) {
      const m = (a + b) / 2;
      if (m === 0 || m === 1 || surprise(m) > 0) b = m;
      else a = m;
    }
    return a;
  };
  const start = Math.min(Math.max(share, 1e-12), 1 - 1e-12);
  return { from: edge(start, 0), to: edge(start, 1) };
}

describe('the figure', () => {
  test.each([[0.94, 148], [1, 20], [0, 20], [0.5, 1], [0.97, 160], [0.05, 37], [0.8, 2_401]])('%p of %p: the range is the one of a second program', (share, n) => {
    const range = wilson(share, n);
    const second = secondOpinion(share, n);
    expect(range.from).toBeCloseTo(second.from, 9);
    expect(range.to).toBeCloseTo(second.to, 9);
    expect(range.from <= share && share <= range.to).toBe(true);
  });
  test('two known ones, from a table', () => {
    // 15 of 20, and 95 of 100
    const [a, b] = [wilson(0.75, 20), wilson(0.95, 100)];
    expect([a.from, a.to, b.from, b.to].map((x) => x.toFixed(4))).toEqual(['0.5313', '0.8881', '0.8882', '0.9785']);
    expect(Z95).toBeCloseTo(1.96, 3);
  });

  test('each layer counts by its rules and not by its grades, as a second program adds it up', () => {
    const layers: LayerGrades[] = [{ size: 1_000, graded: 40, right: 30 }, { size: 3_000, graded: 60, right: 57 }, { size: 10, graded: 5, right: 5 }];
    const figure = figureOf(layers)!;
    // one entry for each rule: a graded one stands for size / graded of them
    const entries = layers.flatMap((l) => Array.from({ length: l.graded }, (_, i) => ({ stands: l.size / l.graded, right: i < l.right })));
    const all = entries.reduce((n, e) => n + e.stands, 0);
    expect(figure.share).toBeCloseTo(entries.reduce((n, e) => n + (e.right ? e.stands : 0), 0) / all, 12);
    // the doubt of a mean of layers drawn without putting back, for grades that are 0 or 1 with one spread
    const doubt = layers.reduce((n, l) => n + ((l.size / all) ** 2 * (1 - (l.graded - 1) / (l.size - 1))) / l.graded, 0);
    const second = secondOpinion(figure.share, 1 / doubt);
    expect(figure.from).toBeCloseTo(second.from, 9);
    expect(figure.to).toBeCloseTo(second.to, 9);
  });

  test('nobody graded, all graded, all right, all wrong', () => {
    expect(figureOf([{ size: 30, graded: 0, right: 0 }])).toBeNull();
    expect(figureOf([])).toBeNull();
    expect(figureOf([{ size: 28, graded: 28, right: 21 }, { size: 2, graded: 2, right: 1 }])).toEqual({ share: 22 / 30, from: 22 / 30, to: 22 / 30 });
    const right = figureOf([{ size: 4_000, graded: 40, right: 40 }])!;
    expect([right.share, right.to]).toEqual([1, 1]);
    expect(right.from).toBeGreaterThan(0.9);
    expect(right.from).toBeLessThan(0.95);
    const wrong = figureOf([{ size: 4_000, graded: 40, right: 0 }])!;
    expect([wrong.share, wrong.from]).toEqual([0, 0]);
    expect(wrong.to).toBeCloseTo(1 - right.from, 12);
  });

  test('a layer that nobody graded yet leaves its doubt', () => {
    const figure = figureOf([{ size: 5, graded: 5, right: 5 }, { size: 500, graded: 0, right: 0 }])!;
    // five rules of 505 are right: that says next to nothing about the 500
    expect(figure.share).toBe(1);
    expect(figure.from).toBeCloseTo(wilson(1, (5 * 504) / 500).from, 12);
    expect(figure.from).toBeLessThan(0.6);
    expect(plainGrades([{ size: 5, graded: 5 }, { size: 500, graded: 0 }])).toBeCloseTo(5.04, 9);
    // nor does it make surer what the graded ones leave open
    expect(plainGrades([{ size: 400, graded: 10 }, { size: 5, graded: 0 }])).toBeCloseTo((10 * 399) / 390, 1);
    // 20 of 21 are graded, and the last one can be wrong
    expect(figureOf([{ size: 20, graded: 20, right: 20 }, { size: 1, graded: 0, right: 0 }])!.from).toBeLessThan(0.996);
    expect(plainGrades([{ size: 5, graded: 5 }, { size: 500, graded: 10 }])).toBeGreaterThan(10);
    expect(plainGrades([{ size: 5, graded: 5 }])).toBe(Number.POSITIVE_INFINITY);
    expect(plainGrades([{ size: 1, graded: 1 }, { size: 400, graded: 1 }])).toBeCloseTo((401 / 400) ** 2, 9);
  });
});

describe('the goal', () => {
  const layers = layersOf(rules([['a', true, 1_200], ['a', false, 2_000], ['b', false, 1_800]]), 160);
  const draw = drawSample(layers, 2_500, rankOf('one'));
  const sizes = sizesOf(layers);

  test('97 % right, sure within 3 points, asks for 160 of 5,000; a lower share for more; whole twenties', () => {
    expect(rulesNeeded(draw, sizes, 0.97, GOAL)).toBe(160);
    expect(rulesNeeded(draw, sizes, 0.94, GOAL)).toBe(260);
    expect(rulesNeeded(draw, sizes, 0.97, { within: 0.05 })).toBe(80);
    expect(rulesNeeded(draw, sizes, 0.97, GOAL, 200)).toBe(200);
    expect(rulesNeeded(draw, sizes, 0.5, { within: 0.001 })).toBe(2_500);
  });
  test('30 rules altogether: all of them', () => {
    const few = layersOf(rules([['a', true, 12], ['b', false, 18]]), 160);
    expect(rulesNeeded(drawSample(few, 2_500, rankOf('one')), sizesOf(few), 0.97, GOAL)).toBe(30);
  });
  test('how the goal lies to the figure, and when it is enough', () => {
    const at = (share: number, n: number) => wilson(share, n);
    expect([goalStand(at(0.98, 160), GOAL), goalStand(at(0.95, 160), GOAL), goalStand(at(0.8, 700), GOAL)]).toEqual(['met', 'possible', 'missed']);
    expect(isEnough(at(0.97, 160), GOAL, { graded: 160, first: 160, isAll: false })).toBe(true);
    expect(isEnough(at(0.94, 160), GOAL, { graded: 160, first: 160, isAll: false })).toBe(false);
    // a run of luck at the beginning is no reason to stop
    expect(isEnough(at(1, 80), GOAL, { graded: 80, first: 160, isAll: false })).toBe(false);
    expect(isEnough(at(0.5, 3), GOAL, { graded: 3, first: 3, isAll: true })).toBe(true);
  });
});

describe('1,000 simulated samples', () => {
  /** How many of 1,000 ranges hold the true share. Each sample is of a system of its own, and ends as the page ends it. */
  function held(goal: { share: number; within: number }, seed: number): number {
    const next = chance(seed);
    let inside = 0;
    for (let k = 0; k < 1_000; k++) {
      // from 80 to 99 % right, some areas and the money worse than the rest
      const [share, spread, money] = [0.8 + 0.19 * next(), 0.1 * next(), 0.06 * next()];
      const all = Array.from({ length: 1_200 }, (_, i) => {
        const [area, isMoney] = [Math.floor(next() * next() * 8), next() < 0.3];
        return { id: `r${i}`, area: `a${area}`, money: isMoney, right: next() < Math.min(1, share + spread * (area / 4 - 0.5) - (isMoney ? money : 0)) };
      });
      const isRight = new Set(all.flatMap((r) => (r.right ? [r.id] : [])));
      const truth = isRight.size / all.length;
      const layers = layersOf(all, 160);
      const sizes = sizesOf(layers);
      const draw = drawSample(layers, all.length, () => `${next()}`);
      const first = rulesNeeded(draw, sizes, goal.share, goal);
      const grades: LayerGrades[] = sizes.map((size) => ({ size, graded: 0, right: 0 }));
      for (const [i, d] of draw.entries()) {
        const layer = grades[d.layer]!;
        layer.graded++;
        if (isRight.has(d.ruleId)) layer.right++;
        const isAll = i + 1 === draw.length;
        if ((i + 1) % GRADES_BETWEEN !== 0 && !isAll) continue;
        const figure = figureOf(grades)!;
        if (!isEnough(figure, goal, { graded: i + 1, first, isAll })) continue;
        if (figure.from - 1e-9 <= truth && truth <= figure.to + 1e-9) inside++;
        break;
      }
    }
    return inside / 1_000;
  }
  test.each([[{ share: 0.97, within: 0.03 }, 11], [{ share: 0.95, within: 0.05 }, 12], [{ share: 0.9, within: 0.08 }, 13]])('%p: between 93 and 97 of 100 ranges hold the true share', (goal, seed) => {
    const share = held(goal, seed);
    expect(share).toBeGreaterThanOrEqual(0.93);
    expect(share).toBeLessThanOrEqual(0.97);
  });
});
