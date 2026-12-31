import { describe, expect, test } from 'bun:test';
import { answerJson, answerJsonBlocks, listsIn } from '../answer-json.ts';
import { parseDriftCheckReply } from '../agent-jobs-drift.ts';

const F = '```';

describe('the JSON of an answer', () => {
  test('a fence inside a string is a part of the JSON, not its end', () => {
    const value = { items: [], text: `The file:\n\n${F}json\n{ "version": 1 }\n${F}\n\nand no more.` };
    const reply = `I read it.\n\n${F}json\n${JSON.stringify(value, null, 2)}\n${F}\nThat is all.`;
    expect(answerJson(reply, 'items').map((j) => JSON.parse(j))).toEqual([value]);
    // on one line, with the closing fence right behind the bracket
    expect(answerJson(`${F}json ${JSON.stringify(value)}${F}`, 'items').map((j) => JSON.parse(j))).toEqual([value]);
  });

  test('the last block comes first, other code stays out of the way, and a block knows its place', () => {
    const reply = `${F}go\nfunc main() {}\n${F}\n${F}json\n{"items":[1]}\n${F}\ntext\n${F}\n{"items":[2]}\n${F}`;
    expect(answerJson(reply, 'items').slice(0, 2)).toEqual(['{"items":[2]}', '{"items":[1]}']);
    const last = answerJsonBlocks(reply)[0]!;
    expect(reply.slice(last.start, last.end)).toBe(`${F}\n{"items":[2]}\n${F}`);
  });

  test('without a fence it is the object that names the key; nothing else is taken for one', () => {
    expect(answerJson('Here: {"items":[]} done', 'items')).toEqual(['{"items":[]}']);
    expect(answerJson('Here: {"other":[]} done', 'items')).toEqual([]);
    expect(answerJson('No result.', 'items')).toEqual([]);
  });
});

describe('an answer with a slip in it', () => {
  const read = (json: string) => listsIn(json, ['items', 'back']);
  test('is read entry by entry: what is broken is left out, brackets in a text and words in a list are none', () => {
    expect(read('{"items": [{"a": "]}"}, {"a": 1]}, {"a": 2}], "back": ["B1", "B\\"2"]}')).toEqual({ items: [{ a: ']}' }, { a: 2 }], back: ['B1', 'B"2'] });
  });
  test('a text whose quote is missing ends with its line', () => {
    expect(read('{"items": [\n{"a": "one,\n "b": "two"},\n{"a": "three"}],\n"back": []}')).toEqual({ items: [{ a: 'three' }], back: [] });
  });
  test('is none when it stops in the middle, or when most of it is broken', () => {
    expect(read('{"items": [{"a": 1}, {"a": ')).toBeNull();
    expect(read('{"items": [{"a": 1}, {a: 1}, {b: 1}]}')).toBeNull();
    expect(read('{"other": [{"a": 1}]}')).toBeNull();
  });
});

test('a drift check whose new section holds a code block keeps its result', () => {
  const section = `### State file\n\n${F}json\n{ "version": 1, "tenants": {} }\n${F}\n`;
  const reply = `${F}json\n${JSON.stringify({
    items: [{ key: 'LW-2', verdict: 'matches', evidence: 'internal/state/state.go' }],
    specUpdates: [{ document: 'design', heading: 'State file', reason: 'The file has a version.', newSectionMarkdown: section }],
    unexpected: [],
  })}\n${F}`;
  const verdict = parseDriftCheckReply(reply, new Set(['LW-2']), new Map([['design', ['State file']]]));
  expect(verdict?.items).toEqual([{ key: 'LW-2', verdict: 'matches', evidence: 'internal/state/state.go' }]);
  expect(verdict?.specUpdates[0]?.newSectionMarkdown).toBe(section);
});
