/** RPO-1: the references that name a repository, `#[[file:owner/name//path#L10-L20]]`, and what is still a plain path. */
import { describe, expect, test } from 'bun:test';
import { CODE_REFERENCE_PATTERN, codeReferencesAsCitations, codeReferenceTarget, isRepositoryName, repositoryReference, repositoryReferenceOf } from '../code-reference.ts';

const LONG = `${'g'.repeat(255)}/${'n'.repeat(256)}`;

describe('a reference that names a repository', () => {
  // [the target as written, repository, path, lines]
  const forms: Array<[string, string, string, [number, number | null] | null]> = [
    ['acme/api//src/orders.ts', 'acme/api', 'src/orders.ts', null],
    ['  acme/api//src/orders.ts  ', 'acme/api', 'src/orders.ts', null],
    ['Acme-Corp/Web.App//README.md', 'Acme-Corp/Web.App', 'README.md', null],
    ['acme/.github//workflows/ci.yml', 'acme/.github', 'workflows/ci.yml', null],
    ['acme/api_v2//src/My Orders.ts', 'acme/api_v2', 'src/My Orders.ts', null],
    ['acme/-odd-name-//a.ts', 'acme/-odd-name-', 'a.ts', null],
    ['1password/2fa//a.ts', '1password/2fa', 'a.ts', null],
    // GitLab: the full project path, however deep
    ['acme/platform/mobile//lib/pay', 'acme/platform/mobile', 'lib/pay', null],
    ['acme/a/b/c/d//x.dart', 'acme/a/b/c/d', 'x.dart', null],
    // Azure DevOps: a project's name may hold spaces and signs
    ["acme/Card & Pay (EU)/it's-api//src/a.cs", "acme/Card & Pay (EU)/it's-api", 'src/a.cs', null],
    ['müller/zahlung//src/ä.ts', 'müller/zahlung', 'src/ä.ts', null],
    ['acme/api//docs/ドキュメント/😀.md', 'acme/api', 'docs/ドキュメント/😀.md', null],
    // line anchors
    ['acme/api//src/orders.ts#L10', 'acme/api', 'src/orders.ts', [10, null]],
    ['acme/api//src/orders.ts#L10-L20', 'acme/api', 'src/orders.ts', [10, 20]],
    ['acme/api//src/orders.ts#L20-L10', 'acme/api', 'src/orders.ts', [10, 20]],
    ['acme/api//src/orders.ts#L0', 'acme/api', 'src/orders.ts', null],
    ['acme/api//docs/c#.md', 'acme/api', 'docs/c#.md', null],
    ['acme/api//docs/a.md#usage', 'acme/api', 'docs/a.md#usage', null],
    // two slashes again, a root, a climb: the repository is read, the path is judged by who resolves it
    ['acme/api//src//orders.ts', 'acme/api', 'src//orders.ts', null],
    ['acme/api//', 'acme/api', '', null],
    ['acme/api///etc/passwd', 'acme/api', '/etc/passwd', null],
    ['acme/api//../web/a.ts', 'acme/api', '../web/a.ts', null],
    [`${LONG}//a.ts`, LONG, 'a.ts', null],
  ];
  for (const [target, repository, path, lines] of forms) {
    test(target.length > 80 ? `${target.length} characters` : JSON.stringify(target), () => {
      expect(repositoryReferenceOf(target)).toMatchObject({ repository, path, lineFrom: lines?.[0] ?? null, lineTo: lines?.[1] ?? null });
    });
  }
});

describe('two slashes at the wrong place, or none: a path of the document\'s own repository, as before', () => {
  const paths = [
    'src/orders.ts',
    'src//orders.ts',
    '//src/orders.ts',
    '/acme/api//src/orders.ts',
    './src//orders.ts',
    '../acme//orders.ts',
    '.nexgile/specs//demo/design.md',
    '~/acme//x.ts',
    'https://example.com/o/acme',
    'acme//api//x.ts',
    'acme/ api//x.ts',
    'acme/api //x.ts',
    'acme/..//x.ts',
    'acme/.//x.ts',
    'acme/a:b//x.ts',
    'acme/a*//x.ts',
    'acme\\api//x.ts',
    'C:/work/api//x.ts',
    `${LONG}n//a.ts`,
    '//',
    '',
  ];
  for (const p of paths) test(p.length > 80 ? `${p.length} characters` : JSON.stringify(p), () => expect(repositoryReferenceOf(p)).toBeNull());
});

test('where any reference points: its repository, or none for the document\'s own, its path and its lines', () => {
  expect(codeReferenceTarget('acme/api//src/a.ts#L10-L20')).toEqual({ repository: 'acme/api', path: 'src/a.ts', anchor: '#L10-L20', lineFrom: 10, lineTo: 20 });
  expect(codeReferenceTarget(' src/a.ts#L20-L10 ')).toEqual({ repository: null, path: 'src/a.ts', anchor: '#L20-L10', lineFrom: 10, lineTo: 20 });
  expect(codeReferenceTarget('docs/a.md#usage')).toEqual({ repository: null, path: 'docs/a.md#usage', anchor: '', lineFrom: null, lineTo: null });
});

test('a repository name has two parts or more', () => {
  expect(['acme/api', 'acme/a/b'].map(isRepositoryName)).toEqual([true, true]);
  expect(['', 'acme', '/api', 'acme/', 'acme//api'].map(isRepositoryName)).toEqual([false, false, false, false, false]);
});

test('written again as it is read', () => {
  expect(repositoryReference('file', 'acme/api', 'src/a.ts')).toBe('#[[file:acme/api//src/a.ts]]');
  expect(repositoryReference('folder', 'acme/platform/mobile', 'lib')).toBe('#[[folder:acme/platform/mobile//lib]]');
  const read = repositoryReferenceOf('acme/api//src/a.ts#L20-L10')!;
  expect(repositoryReference('file', read.repository, read.path, read.anchor)).toBe('#[[file:acme/api//src/a.ts#L20-L10]]');
});

describe('a reference in a text', () => {
  const targets = (text: string) => [...text.matchAll(CODE_REFERENCE_PATTERN)].map((m) => `${m[1]}:${m[2]}`);
  test('ends at the first two brackets that close it; a path may hold brackets of its own', () => {
    expect(targets('See #[[file:src/a.ts]] and #[[folder: docs ]].')).toEqual(['file:src/a.ts', 'folder: docs ']);
    expect(targets('#[[file:app/[slug]/page.tsx]] #[[folder:app/(shop)/[id]]] #[[file:app/[[...slug]]/page.tsx]] #[[folder:app/[[...slug]]]]')).toEqual([
      'file:app/[slug]/page.tsx',
      'folder:app/(shop)/[id]',
      'file:app/[[...slug]]/page.tsx',
      'folder:app/[[...slug]]',
    ]);
    // text around it in brackets is not the path's
    expect(targets('[see #[[file:a.ts]]] and ([#[[file:b.ts]]])')).toEqual(['file:a.ts', 'file:b.ts']);
    // a bracket that opens and is not closed is a character of the path, as before
    expect(targets('#[[file:a[b.ts]] then #[[file:c.ts]]')).toEqual(['file:a[b.ts', 'file:c.ts']);
  });
  test('is on one line, and names a path', () => {
    expect(targets('#[[file:a\n.ts]] #[[file:]] #[[dir:a]] #[file:a] # [[file:a]] #[[file:a.ts]')).toEqual([]);
  });
  test('a long line of open brackets is read in time', () => {
    const at = performance.now();
    expect(targets(`#[[file:${'[a'.repeat(50_000)}`)).toEqual([]);
    expect(targets(`#[[file:${'['.repeat(100_000)}`)).toEqual([]);
    expect(targets(`#[[file:${'[a]'.repeat(50_000)}`)).toEqual([]);
    expect(performance.now() - at).toBeLessThan(2_000);
  });
});

describe("a document's references in an answer of the agent", () => {
  test('a file of a named repository becomes a citation, a folder and a plain path become code', () => {
    const cases: Array<[string, string]> = [
      ['It is in #[[file:acme/api//src/orders.ts]].', 'It is in [code:acme/api/src/orders.ts].'],
      ['**`issue(cents)`** #[[file:acme/api//src/issue.js#L6-L9]]: 10 to 500', '**`issue(cents)`** [code:acme/api/src/issue.js:6]: 10 to 500'],
      ['the folder #[[folder:acme/api//src/gift-cards/]]:', 'the folder `acme/api/src/gift-cards`:'],
      ['#[[file:src/a.ts]] and `#[[file:acme/api//b.ts]]`', '`src/a.ts` and [code:acme/api/b.ts]'],
      ['#[[file:acme/web//app/[slug]/page.tsx]]', '`acme/web/app/[slug]/page.tsx`'],
      // GitLab's subgroups: the service finds the repository the citation begins with
      ['#[[file:acme/platform/mobile//lib/pay.dart]]', '[code:acme/platform/mobile/lib/pay.dart]'],
    ];
    for (const [text, expected] of cases) expect(codeReferencesAsCitations(text)).toBe(expected);
  });

  test('code blocks, longer code spans and texts without a reference stay as they are', () => {
    const same = ['Write `see #[[file:acme/api//a.ts]] here`.', '```md\n#[[file:acme/api//a.ts]]\n```', '~~~\n#[[folder:src]]\n```\n#[[folder:src]]\n~~~', '#[[file:]] #[[other:x]] [code:acme/api/a.ts:3]', '# A title'];
    for (const text of same) expect(codeReferencesAsCitations(text)).toBe(text);
    expect(codeReferencesAsCitations('```\nx\n```\n#[[folder:src]]')).toBe('```\nx\n```\n`src`');
  });
});
