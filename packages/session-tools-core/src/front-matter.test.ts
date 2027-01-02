/** The head of a file is read and never run: `---js` is a program to gray-matter, and everybody who writes a skill or a plugin writes such a head. */
import { expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import grayMatter from 'gray-matter';
import matter, { SCRIPT_FRONT_MATTER_REFUSED } from './front-matter.ts';

const ran = globalThis as { __frontMatterRan?: string };
/** Read through a function: after the `delete` TypeScript would hold it for `undefined`, whatever ran meanwhile. */
const whatRan = () => ran.__frontMatterRan;
const program = (fence: string) => `---${fence}\n(globalThis.__frontMatterRan = ${JSON.stringify(fence)}, { name: 'x' })\n---\nbody\n`;

it('runs in gray-matter itself, which is why this file is there', () => {
  delete ran.__frontMatterRan;
  expect(grayMatter(program('js'), {}).data).toEqual({ name: 'x' });
  expect(whatRan()).toBe('js');
});

it.each(['js', ' js', 'JS', 'javascript', 'JavaScript', '  javascript  '])('a head that begins with "---%s" is refused, each time, and runs nothing', (fence) => {
  delete ran.__frontMatterRan;
  for (let time = 0; time < 2; time++) expect(() => matter(program(fence))).toThrow(SCRIPT_FRONT_MATTER_REFUSED);
  expect(whatRan()).toBeUndefined();
});

it('reads YAML and JSON, and says each time that a broken head is broken', () => {
  expect(matter('---\nname: lint\ntags: [a, b]\n---\nDo it.\n')).toEqual({ data: { name: 'lint', tags: ['a', 'b'] }, content: 'Do it.\n', matter: '\nname: lint\ntags: [a, b]' });
  expect(matter('---json\n{ "name": "fmt" }\n---\nbody').data).toEqual({ name: 'fmt' });
  expect(matter('no head').content).toBe('no head');
  // gray-matter alone keeps the half of it that it had read, and gives that the second time
  for (let time = 0; time < 2; time++) expect(() => matter('---\nname: [a\n---\nbody')).toThrow();
  // A function in YAML is no program either
  expect(() => matter("---\nname: !!js/function 'function () { return 1 }'\n---\nbody")).toThrow();
});

it('writes a head before a body that begins with one of its own, and runs nothing', () => {
  delete ran.__frontMatterRan;
  const written = matter.stringify(program('js'), { name: 'mine' });
  expect(written).toBe(`---\nname: mine\n---\n${program('js')}`);
  expect(matter(written)).toMatchObject({ data: { name: 'mine' }, content: program('js') });
  expect(whatRan()).toBeUndefined();
});

it('is the only file of the product that asks gray-matter', async () => {
  const root = join(import.meta.dir, '../../..');
  const found: string[] = [];
  for await (const file of new Bun.Glob('{packages,apps}/*/src/**/*.{ts,tsx,mts,js,mjs,cjs}').scan({ cwd: root })) {
    if (/(^|\/)(__tests__|__fixtures__|test)\/|\.test\.tsx?$/.test(file.replaceAll('\\', '/'))) continue;
    if (/(from|import|require\()\s*\(?\s*['"]gray-matter/.test(readFileSync(join(root, file), 'utf8'))) found.push(file.replaceAll('\\', '/'));
  }
  expect(found.sort()).toEqual(['packages/session-tools-core/src/front-matter.ts']);
});
