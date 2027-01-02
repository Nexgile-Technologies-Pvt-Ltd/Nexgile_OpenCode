import { describe, expect, test } from 'bun:test';
import { besideCode, codeSpans, fencedBlocks, linksAsWords, ownLineBlocks, replaceBesideCode, replaceBetween, replaceCodeSpans, withoutEnd, withoutFences, withoutMarks } from '../text-ends.ts';

test('withoutEnd takes the signs away from the end alone', () => {
  expect(withoutEnd('a..b.. .', '. ')).toBe('a..b');
  expect(withoutEnd('...', '.')).toBe('');
  expect(withoutEnd('', '.')).toBe('');
  expect(withoutEnd('a.', '')).toBe('a.');
});

describe('fencedBlocks', () => {
  test.each([
    ['one with a language', '```json\n{"a":1}\n```', [{ language: 'json', body: '{"a":1}\n' }]],
    ['two, and words between them', '```\na\n```\nand\n~~~ts\nb\n~~~', [{ language: '', body: 'a\n' }, { language: 'ts', body: 'b\n' }]],
    ['one whose end stands behind the last sign', '```json\n{"a":1}```', [{ language: 'json', body: '{"a":1}' }]],
    ['four marks around three', '````\n```\na\n```\n````', [{ language: '', body: '```\na\n```\n' }]],
    ['four marks closed with three', '````json\na\n```', [{ language: 'json', body: 'a\n' }]],
    ['one that nothing closes', '```json\n{"a":1}', []],
    ['another fence does not close it', '```\na\n~~~', []],
    ['the first is open, the second is whole', '~~~\n```\na\n```', [{ language: '', body: 'a\n' }]],
    ['on one line', '```a```', []],
    ['nothing', '', []],
  ])('%s', (_name, text, want) => expect(fencedBlocks(text)).toEqual(want));
});

describe('ownLineBlocks', () => {
  test.each([
    ['one with a language', '```json\na\n\nb\n```', [{ language: 'json', body: 'a\n\nb' }]],
    ['marks behind the last word close nothing', '```\na```\nb\n```', [{ language: '', body: 'a```\nb' }]],
    ['no line between them', '```\n```', []],
    ['four marks closed with three', '````\na\n```', [{ language: '', body: 'a' }]],
    ['indented', '  ```yaml\n  a: 1\n  ```', [{ language: 'yaml', body: '  a: 1' }]],
    ['two', '```\na\n```\n```\nb\n```', [{ language: '', body: 'a' }, { language: '', body: 'b' }]],
    ['one that nothing closes', '```\na', []],
  ])('%s', (_name, text, want) => expect(ownLineBlocks(text)).toEqual(want));
});

describe('withoutFences', () => {
  test.each([
    ['a block between two lines', 'a\n```ts\nb\n```\nc', 'a\n \nc'],
    ['nothing in it', '```\n```', ' '],
    ['closed with more marks', '```\na\n`````\nb', ' \nb'],
    ['closed with fewer marks where nothing longer comes', '`````\na\n```\nb', ' \nb'],
    ['a longer fence behind a shorter one closes the longer one', '````\na\n```\nb\n````\nc', ' \nc'],
    ['another sign closes nothing', '```\na\n~~~\nb\n```', ' '],
    ['a fence with words behind it closes nothing', '```\na\n``` b\nc', '```\na\n``` b\nc'],
    ['one that nothing closes stays, and the next block goes', '~~~\n```\na\n```', '~~~\n '],
    ['four spaces are code of their own', '    ```\na\n    ```', '    ```\na\n    ```'],
  ])('%s', (_name, text, want) => expect(withoutFences(text)).toBe(want));
});

test('replaceBetween replaces from an opening mark to the first closing one, whichever opens first', () => {
  const marks = [['/*', '*/'], ['<!--', '-->']] as const;
  const by = (part: string) => `<${part.length}>`;
  expect(replaceBetween('a /* b */ c <!-- d --> e', marks, by)).toBe('a <7> c <10> e');
  expect(replaceBetween('/* <!-- */ x --> y', marks, by)).toBe('<10> x --> y');
  expect(replaceBetween('<!-- a /* b */', marks, by)).toBe('<!-- a <7>');
  expect(replaceBetween('/*/ a */', marks, by)).toBe('<8>');
  expect(replaceBetween('*/ --> /*', marks, by)).toBe('*/ --> /*');
});

test('linksAsWords keeps the words of links, of images, or of both', () => {
  const text = 'see [the plan](a.md) and ![a picture](b.png)';
  expect(linksAsWords(text, 'too')).toBe('see the plan and a picture');
  expect(linksAsWords(text, 'only')).toBe('see [the plan](a.md) and a picture');
  expect(linksAsWords(text, 'no')).toBe('see the plan and !a picture');
  expect(linksAsWords('[](a) [b](c', 'no')).toBe('[](a) [b](c');
  expect(linksAsWords('[](a)!', 'no', true)).toBe('!');
  expect(linksAsWords('a] [b] (c) [d](e)', 'no')).toBe('a] [b] (c) d');
});

describe('linksAsWords and brackets in an address', () => {
  test.each([
    ['in pairs', 'see [the wheel](https://en.example.org/wiki/Wheel_(bike)) and ([a tube](b_(c)_(d(e)))).', 'see the wheel and (a tube).'],
    ['with a title', '[a](x_(y) "the title") stays', 'a stays'],
    ['between < and >', '[a](<x y(z>) and [b](<c)) stay', 'a and b) stay'],
    ['a picture', '![a](x(1).png)!', 'a!'],
    ['behind the link', '([a](b)) and [c](d)) end', '(a) and c) end'],
    ['that nothing closes', '[a](x(y) ends [b](c', 'a ends [b](c'],
    ['that nothing closes, and a blank', '[a](x((y z) ends', 'a ends'],
  ])('%s', (_name, text, want) => expect(linksAsWords(text, 'too')).toBe(want));

  test('a long text of nothing but brackets takes no time', () => {
    const begin = performance.now();
    for (const piece of ['[a](()', '[a](<x)', '[a](((', '[a](', '[a](<', '[a](x(y) ']) linksAsWords(piece.repeat(60_000), 'too');
    expect(performance.now() - begin).toBeLessThan(5_000);
  });
});

describe('code in a text', () => {
  const codes = (text: string, opens: 'first' | 'last' | 'whole', escaped = false) => {
    const spans = codeSpans(text, opens, escaped);
    const out: string[] = [];
    for (let s = spans.next(0); s; s = spans.next(s.end)) out.push(s.code);
    return out;
  };

  test('as many marks close it as open it', () => {
    expect(codes('a `b` c ``d ` e`` f', 'whole')).toEqual(['b', 'd ` e']);
    expect(codes('`a``b`', 'whole')).toEqual(['a``b']);
    expect(codes('`a', 'whole')).toEqual([]);
  });

  test('a run that nothing closes may open with its first or its last marks', () => {
    expect(codes('``a`', 'whole')).toEqual([]);
    expect(codes('``a`', 'first')).toEqual(['`a']);
    expect(codes('``a`', 'last')).toEqual(['a']);
  });

  test('a mark behind a backslash opens nothing where the reader says so', () => {
    expect(codes('\\`a` b`', 'whole', true)).toEqual([' b']);
    expect(codes('\\`a` b`', 'whole')).toEqual(['a']);
  });

  test('is replaced with its marks', () => {
    expect(replaceCodeSpans('a `b` c', (code) => code.toUpperCase())).toBe('a B c');
    expect(replaceCodeSpans('a `b c', () => 'x')).toBe('a `b c');
  });

  test('what begins first is read first: a link that holds code, and code that holds a link', () => {
    const link = /\[([^\]]*)\]\(([^)]*)\)/g;
    const kinds = [...besideCode('[a `b` c](d) `[e](f)` g', link, 'last')].map((part) => part.code ?? `link ${part.match![1]}`);
    expect(kinds).toEqual(['link a `b` c', '[e](f)']);
    expect(replaceBesideCode('[a](b) `[c](d)`', link, (m) => m[1]!)).toBe('a `[c](d)`');
    expect(replaceBesideCode('[a](b) `c`', link, (m) => m[1]!, (code) => code)).toBe('a c');
  });
});

test('withoutMarks takes marks away that stand around words', () => {
  expect(withoutMarks('a **b c** d __e__', ['**', '__'])).toBe('a b c d e');
  expect(withoutMarks('2 ** 3 ** 4', ['**'])).toBe('2 ** 3 ** 4');
  expect(withoutMarks('**a', ['**'])).toBe('**a');
  expect(withoutMarks('**a ** b**', ['**'])).toBe('a ** b');
});
