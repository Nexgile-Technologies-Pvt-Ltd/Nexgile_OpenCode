import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import {
  AgentIgnoreChecker,
  hasShortNameSegment,
  windowsLongPath,
  emptyAgentIgnoreChecker,
  filterIgnoredOutput,
  formatIgnoreBlockReason,
  type AgentIgnoreSnapshot,
} from '../checker.ts';
import { buildAgentIgnoreReminder, buildAgentIgnoreSnapshot, getAgentIgnoreChecker, readIgnoreFileCached } from '../loader.ts';
import { normalizeAgentIgnoreFileName, normalizeAgentIgnoreSettings } from '../settings.ts';

const ROOT = '/work/project';

function snapshot(overrides: Partial<AgentIgnoreSnapshot> = {}): AgentIgnoreSnapshot {
  return {
    projectRoot: ROOT,
    sources: [
      { label: '~/.nexgile/nexgileignore', global: true, content: '*.pem\n/build-global/\nprivate/\n' },
      { label: '.nexgileignore', global: false, content: 'secrets/\n*.key\n!public.key\n' },
    ],
    exemptRoots: ['/home/u/.nexgile'],
    internalPaths: [],
    protectedNames: ['.nexgile', '.agents'],
    nocase: false,
    ...overrides,
  };
}

describe('AgentIgnoreChecker', () => {
  const checker = new AgentIgnoreChecker(snapshot());

  it('blocks project paths matched by the project file', () => {
    expect(checker.check('secrets/token.txt')).toMatchObject({ relativePath: 'secrets/token.txt', pattern: 'secrets/', source: '.nexgileignore' });
    expect(checker.check(`${ROOT}/deploy/id.key`)?.pattern).toBe('*.key');
    expect(checker.isIgnored('deploy/public.key')).toBe(false); // re-included
    expect(checker.isIgnored('src/index.ts')).toBe(false);
  });

  it('resolves relative paths against cwd and strips a leading @', () => {
    expect(checker.isIgnored('token.txt', { cwd: `${ROOT}/secrets` })).toBe(true);
    expect(checker.isIgnored('@secrets/token.txt')).toBe(true);
    expect(checker.isIgnored('../project/secrets/x', { cwd: `${ROOT}/src` })).toBe(true);
  });

  it('applies global patterns inside the project, anchored to the project root', () => {
    expect(checker.check('certs/server.pem')?.source).toBe('~/.nexgile/nexgileignore');
    expect(checker.isIgnored('build-global/out.js')).toBe(true);
    expect(checker.isIgnored('sub/build-global/out.js')).toBe(false);
  });

  it('lets project negations override global patterns (last match wins)', () => {
    const c = new AgentIgnoreChecker(snapshot({
      sources: [
        { label: 'global', global: true, content: '*.pem\n' },
        { label: '.nexgileignore', global: false, content: '!ca.pem\n' },
      ],
    }));
    expect(c.isIgnored('ca.pem')).toBe(false);
    expect(c.isIgnored('other.pem')).toBe(true);
  });

  it('outside the project applies only unanchored global patterns', () => {
    expect(checker.check('/other/place/server.pem')?.source).toBe('~/.nexgile/nexgileignore');
    expect(checker.isIgnored('/other/private/notes.txt')).toBe(true); // `private/` is unanchored
    expect(checker.isIgnored('/other/build-global/x.js')).toBe(false); // anchored global pattern
    expect(checker.isIgnored('/other/secrets/token.txt')).toBe(false); // project patterns never apply outside
    expect(checker.isIgnored('/other/id.key')).toBe(false);
  });

  it('never blocks the exempt roots (app data) outside the project', () => {
    expect(checker.isIgnored('/home/u/.nexgile/workspaces/w/sessions/s1/plans/a.pem')).toBe(false);
  });

  it('protects .nexgile/ unless a pattern names it', () => {
    const c = new AgentIgnoreChecker(snapshot({
      sources: [{ label: '.nexgileignore', global: false, content: '*.md\n' }],
    }));
    expect(c.isIgnored('.nexgile/steering/product.md')).toBe(false);
    expect(c.isIgnored('.agents/skills/x/SKILL.md')).toBe(false);
    expect(c.isIgnored('README.md')).toBe(true);
    const named = new AgentIgnoreChecker(snapshot({
      sources: [{ label: '.nexgileignore', global: false, content: '.nexgile/specs/\n' }],
    }));
    expect(named.isIgnored('.nexgile/specs/a/tasks.md')).toBe(true);
    expect(named.isIgnored('.nexgile/steering/a.md')).toBe(false);
  });

  it('never blocks internal paths inside the project', () => {
    const c = new AgentIgnoreChecker(snapshot({
      sources: [{ label: '.nexgileignore', global: false, content: '*.json\nsessions/\n' }],
      internalPaths: [`${ROOT}/sessions`, `${ROOT}/config.json`],
    }));
    expect(c.isIgnored('sessions/abc/session.jsonl')).toBe(false);
    expect(c.isIgnored('config.json')).toBe(false);
    expect(c.isIgnored('package.json')).toBe(true);
  });

  it('never ignores the project root itself', () => {
    const c = new AgentIgnoreChecker(snapshot({ sources: [{ label: 'x', global: false, content: '*\n' }] }));
    expect(c.isIgnored(ROOT, { isDir: true })).toBe(false);
    expect(c.isIgnored('anything')).toBe(true);
  });

  it('has no rules when there are only negations or no sources', () => {
    expect(emptyAgentIgnoreChecker(ROOT).hasRules).toBe(false);
    expect(emptyAgentIgnoreChecker(ROOT).isIgnored('secrets/x')).toBe(false);
    expect(new AgentIgnoreChecker(snapshot({ sources: [{ label: 'x', global: false, content: '!a\n' }] })).hasRules).toBe(false);
  });

  it('matches case-insensitively on case-insensitive file systems', () => {
    const c = new AgentIgnoreChecker(snapshot({ nocase: true }));
    expect(c.isIgnored('Secrets/Token.txt')).toBe(true);
    expect(c.isIgnored('/WORK/PROJECT/secrets/x')).toBe(true);
  });

  it('on a case-insensitive file system takes the path below a differently-cased root as written (macOS)', () => {
    const c = new AgentIgnoreChecker(snapshot({ nocase: true, sources: [{ label: '.nexgileignore', global: false, content: '/secret/**\n' }] }), { pathApi: posix });
    // An anchored pattern: the path must be made relative to the root, not walked up with `..`
    expect(c.check('/WORK/Project/Secret/key.txt')).toMatchObject({ relativePath: 'Secret/key.txt', pattern: '/secret/**' });
    expect(c.isIgnored('/work/project/other/secret/key.txt')).toBe(false);
  });

  describe('Windows paths (path.win32, QA 2026-11-10 item 1)', () => {
    const WIN_ROOT = 'C:\\NexgileQA\\project';
    const win = (overrides: Partial<AgentIgnoreSnapshot> = {}) => new AgentIgnoreChecker(snapshot({
      projectRoot: WIN_ROOT,
      sources: [
        { label: '~/.nexgile/nexgileignore', global: true, content: '*.pem\n' },
        { label: '.nexgileignore', global: false, content: 'secret/**\n/config/prod.json\ndeep/**/private/\n' },
      ],
      exemptRoots: ['C:\\Users\\qa\\.nexgile'],
      nocase: true,
      ...overrides,
    }), { pathApi: win32 });

    it('blocks backslash, forward-slash and mixed paths inside the project', () => {
      const c = win();
      expect(c.check('C:\\NexgileQA\\project\\secret\\key.txt')).toMatchObject({ relativePath: 'secret/key.txt', pattern: 'secret/**' });
      expect(c.isIgnored('C:/NexgileQA/project/secret/key.txt')).toBe(true);
      expect(c.isIgnored('C:\\NexgileQA/project\\secret/nested\\deep.txt')).toBe(true);
      expect(c.isIgnored('secret\\key.txt')).toBe(true);
      expect(c.isIgnored('key.txt', { cwd: 'C:\\NexgileQA\\project\\secret' })).toBe(true);
      expect(c.isIgnored('..\\secret\\key.txt', { cwd: 'C:\\NexgileQA\\project\\src' })).toBe(true);
      expect(c.isIgnored('C:\\NexgileQA\\project\\src\\app.ts')).toBe(false);
    });

    it('ignores case in the drive letter, the root and the pattern', () => {
      const c = win();
      expect(c.isIgnored('c:\\nexgileqa\\PROJECT\\Secret\\Key.txt')).toBe(true);
      expect(c.check('C:\\NEXGILEQA\\Project\\CONFIG\\Prod.JSON')).toMatchObject({ relativePath: 'CONFIG/Prod.JSON', pattern: '/config/prod.json' });
      expect(c.isIgnored('C:\\NexgileQA\\project\\src\\CONFIG\\prod.json')).toBe(false); // anchored
    });

    it('matches nested folders at any depth', () => {
      const c = win();
      expect(c.isIgnored('C:\\NexgileQA\\project\\deep\\a\\b\\private\\notes.md')).toBe(true);
      expect(c.isIgnored('C:\\NexgileQA\\project\\deep\\a\\b\\private', { isDir: true })).toBe(true);
      expect(c.isIgnored('C:\\NexgileQA\\project\\deep\\a\\b\\public.md')).toBe(false);
      expect(c.isIgnored('C:\\NexgileQA\\project\\certs\\nested\\server.pem')).toBe(true);
    });

    it('sees through extended-length (\\\\?\\) and device (\\\\.\\) prefixes', () => {
      const c = win();
      expect(c.isIgnored('\\\\?\\C:\\NexgileQA\\project\\secret\\key.txt')).toBe(true);
      expect(c.isIgnored('\\\\.\\c:\\nexgileqa\\project\\secret\\key.txt')).toBe(true);
      expect(c.isIgnored('//?/C:/NexgileQA/project/secret/key.txt')).toBe(true);
    });

    it('does not treat a sibling folder that shares the prefix as inside the project', () => {
      const c = win();
      // C:\NexgileQA\project-old is outside: only unanchored global patterns apply there
      expect(c.isIgnored('C:\\NexgileQA\\project-old\\secret\\key.txt')).toBe(false);
      expect(c.isIgnored('C:\\NexgileQA\\project-old\\server.pem')).toBe(true);
    });

    it('works with a UNC project root', () => {
      const c = win({ projectRoot: '\\\\fileserver\\share\\project' });
      expect(c.isIgnored('\\\\FILESERVER\\Share\\project\\secret\\key.txt')).toBe(true);
      expect(c.isIgnored('\\\\?\\UNC\\fileserver\\share\\project\\secret\\key.txt')).toBe(true);
      expect(c.isIgnored('\\\\fileserver\\share\\project\\src\\a.ts')).toBe(false);
    });

    describe('8.3 short names', () => {
      // Stand-in for the file system: short name -> long name, per folder (case-insensitive).
      const SHORT: Record<string, string> = {
        'c:\\progra~1': 'C:\\Program Files',
        'c:\\program files\\nexgil~1': 'C:\\Program Files\\NexgileQA project',
        'c:\\nexgileqa\\project\\secret~1': 'C:\\NexgileQA\\project\\secret files',
        'c:\\nexgileqa\\project\\config\\produc~1.jso': 'C:\\NexgileQA\\project\\config\\production.json',
        'c:\\nexgileqa\\project\\certs\\server~1.pem': 'C:\\NexgileQA\\project\\certs\\server-cert.pem',
      };
      const asked: string[] = [];
      const longPath = (path: string) => {
        asked.push(path);
        const parts = win32.normalize(path).split('\\');
        let out = parts[0]!;
        for (const part of parts.slice(1)) {
          const next = `${out}\\${part}`;
          out = SHORT[next.toLowerCase()] ?? next;
        }
        return out;
      };
      const shortWin = (overrides: Partial<AgentIgnoreSnapshot> = {}) => new AgentIgnoreChecker(snapshot({
        projectRoot: WIN_ROOT,
        sources: [
          { label: '~/.nexgile/nexgileignore', global: true, content: '*.pem\n' },
          { label: '.nexgileignore', global: false, content: 'secret files/\n/config/production.json\n' },
        ],
        exemptRoots: [],
        nocase: true,
        ...overrides,
      }), { pathApi: win32, longPath });

      it('recognises short-name segments', () => {
        expect(hasShortNameSegment('C:\\PROGRA~1\\app')).toBe(true);
        expect(hasShortNameSegment('C:\\x\\SECRET~12.TXT')).toBe(true);
        expect(hasShortNameSegment('C:\\x\\produc~1.jso')).toBe(true);
        expect(hasShortNameSegment('C:\\x\\notes~draft.md')).toBe(false);
        expect(hasShortNameSegment('C:\\x\\~1')).toBe(false);
        expect(hasShortNameSegment('~\\notes.md')).toBe(false);
      });

      it('matches a short-name path against patterns written with the long names', () => {
        const c = shortWin();
        expect(c.check('C:\\NexgileQA\\project\\SECRET~1\\key.txt')).toMatchObject({ pattern: 'secret files/' });
        expect(c.check('C:\\NexgileQA\\project\\config\\PRODUC~1.JSO')).toMatchObject({ pattern: '/config/production.json' });
        expect(c.check('C:\\NexgileQA\\project\\certs\\SERVER~1.PEM')?.pattern).toBe('*.pem');
        expect(c.isIgnored('SECRET~1\\key.txt', { cwd: WIN_ROOT })).toBe(true);
        expect(c.isIgnored('C:\\NexgileQA\\project\\src\\APP~1.TS')).toBe(false);
      });

      it('expands a short-name project root (C:\\PROGRA~1\\…)', () => {
        const c = shortWin({ projectRoot: 'C:\\PROGRA~1\\NEXGIL~1' });
        expect(c.isIgnored('C:\\Program Files\\NexgileQA project\\secret files\\key.txt')).toBe(true);
        expect(c.isIgnored('C:\\PROGRA~1\\NEXGIL~1\\secret files\\key.txt')).toBe(true);
        expect(c.isIgnored('C:\\PROGRA~1\\NexgileQA project\\secret files\\key.txt')).toBe(true);
        expect(c.isIgnored('C:\\Program Files\\NexgileQA project\\README.md')).toBe(false);
      });

      it('only asks the file system for paths with short-name segments', () => {
        asked.length = 0;
        const c = shortWin();
        c.isIgnored('C:\\NexgileQA\\project\\src\\index.ts');
        c.isIgnored('C:\\NexgileQA\\project\\secret files\\key.txt');
        expect(asked).toEqual([]);
        c.isIgnored('C:\\NexgileQA\\project\\SECRET~1\\key.txt');
        expect(asked).toEqual(['C:\\NexgileQA\\project\\SECRET~1\\key.txt']);
      });

      it('keeps the decision for the path as written when expanding fails', () => {
        const c = new AgentIgnoreChecker(snapshot({ projectRoot: WIN_ROOT, sources: [{ label: '.nexgileignore', global: false, content: 'SECRET~1/\n' }], nocase: true }), {
          pathApi: win32,
          longPath: () => { throw new Error('access denied'); },
        });
        expect(c.isIgnored('C:\\NexgileQA\\project\\SECRET~1\\key.txt')).toBe(true);
      });

      it('finds short-named exempt and internal folders by their long names too', () => {
        // The workspace is the project root, given with short names: its internals stay usable
        const workspace = shortWin({
          projectRoot: 'C:\\PROGRA~1\\NEXGIL~1',
          sources: [{ label: '.nexgileignore', global: false, content: 'sessions/\n' }],
          internalPaths: ['C:\\PROGRA~1\\NEXGIL~1\\sessions'],
        });
        expect(workspace.isIgnored('C:\\PROGRA~1\\NEXGIL~1\\sessions\\s1\\session.jsonl')).toBe(false);
        expect(workspace.isIgnored('C:\\Program Files\\NexgileQA project\\sessions\\s1\\session.jsonl')).toBe(false);
        // An exempt folder outside the project is out of reach of the global patterns either way
        const exempt = shortWin({ exemptRoots: ['C:\\PROGRA~1\\NEXGIL~1'] });
        expect(exempt.isIgnored('C:\\PROGRA~1\\NEXGIL~1\\server.pem')).toBe(false);
        expect(exempt.isIgnored('C:\\Program Files\\NexgileQA project\\server.pem')).toBe(false);
        expect(exempt.isIgnored('C:\\elsewhere\\server.pem')).toBe(true);
      });

      it('leaves paths unchanged off Windows', () => {
        if (process.platform !== 'win32') expect(windowsLongPath('C:\\PROGRA~1\\x')).toBe('C:\\PROGRA~1\\x');
      });
    });

    it('never blocks the app\'s own folder outside the project', () => {
      expect(win().isIgnored('C:\\Users\\qa\\.nexgile\\sessions\\x.pem')).toBe(false);
      expect(win().isIgnored('c:\\users\\QA\\.NEXGILE\\sessions\\x.pem')).toBe(false);
    });
  });

  it('describes the patterns per file, capped', () => {
    expect(checker.describe()).toEqual([
      { label: '~/.nexgile/nexgileignore', patterns: ['*.pem', '/build-global/', 'private/'] },
      { label: '.nexgileignore', patterns: ['secrets/', '*.key', '!public.key'] },
    ]);
    expect(checker.describe(2)).toEqual([{ label: '~/.nexgile/nexgileignore', patterns: ['*.pem', '/build-global/'] }]);
  });

  it('formats a block reason that names the ignore file and pattern', () => {
    const reason = formatIgnoreBlockReason(checker.check('secrets/a.txt')!, 'Read');
    expect(reason).toContain('Read on `secrets/a.txt` is excluded by .nexgileignore');
    expect(reason).toContain('pattern `secrets/`');
  });
});

describe('filterIgnoredOutput', () => {
  const checker = new AgentIgnoreChecker(snapshot());

  it('filters path lists, keeping notices', () => {
    const out = filterIgnoredOutput(checker, 'src/a.ts\nsecrets/b.txt\nsecrets/\nid.key\n\n[100 results limit reached]', 'paths', ROOT);
    expect(out.removed).toBe(3);
    expect(out.text).toBe('src/a.ts\n\n[100 results limit reached]');
  });

  it('filters ls entries relative to the listed folder', () => {
    const out = filterIgnoredOutput(checker, 'a.ts\nsecrets/\nb.key', 'entries', ROOT);
    expect(out.text).toBe('a.ts');
    expect(filterIgnoredOutput(checker, 'token.txt', 'entries', `${ROOT}/secrets`).removed).toBe(1);
  });

  it('filters grep lines (Pi and ripgrep formats)', () => {
    const text = [
      'src/a.ts:3: const token = 1',
      'secrets/t.txt:1: token=abc',
      'secrets/t.txt-2- context',
      `${ROOT}/x.key:5:token`,
      'src/b.ts:7',
      'secrets/c.txt:2',
    ].join('\n');
    const out = filterIgnoredOutput(checker, text, 'grep', ROOT);
    expect(out.removed).toBe(4);
    expect(out.text).toBe('src/a.ts:3: const token = 1\nsrc/b.ts:7');
  });

  it('returns the text unchanged without rules', () => {
    expect(filterIgnoredOutput(emptyAgentIgnoreChecker(ROOT), 'secrets/x', 'paths', ROOT)).toEqual({ text: 'secrets/x', removed: 0 });
  });
});

describe('settings', () => {
  it('defaults to .nexgileignore and the global file', () => {
    expect(normalizeAgentIgnoreSettings(undefined)).toEqual({ files: ['.nexgileignore'], globalFile: true });
    expect(normalizeAgentIgnoreSettings({})).toEqual({ files: ['.nexgileignore'], globalFile: true });
  });

  it('keeps an explicit empty list and the global toggle', () => {
    expect(normalizeAgentIgnoreSettings({ files: [], globalFile: false })).toEqual({ files: [], globalFile: false });
  });

  it('drops invalid and duplicate names', () => {
    expect(normalizeAgentIgnoreSettings({ files: ['.gitignore', ' .gitignore ', '../x', '/abs', '~/.x', 3, '', '.git/info/exclude', 'a/./b'] }).files)
      .toEqual(['.gitignore', '.git/info/exclude']);
    expect(normalizeAgentIgnoreFileName('./.nexgileignore')).toBe('.nexgileignore');
    expect(normalizeAgentIgnoreFileName('C:\\x')).toBeNull();
  });
});

describe('loader', () => {
  let dir: string;
  let workspace: string;
  let project: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-ignore-'));
    workspace = join(dir, 'workspace');
    project = join(dir, 'project');
    mkdirSync(join(workspace, 'sessions', 's1'), { recursive: true });
    mkdirSync(join(project, 'secrets'), { recursive: true });
    writeFileSync(join(project, '.nexgileignore'), '# secrets\nsecrets/\n*.key\n');
    writeFileSync(join(project, '.gitignore'), 'dist/\n');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('loads the configured project files from the working directory', () => {
    const checker = getAgentIgnoreChecker({
      workspaceRootPath: workspace,
      workingDirectory: project,
      settings: { files: ['.nexgileignore'], globalFile: false },
    });
    expect(checker.projectRoot).toBe(project);
    expect(checker.isIgnored(join(project, 'secrets', 'a.txt'))).toBe(true);
    expect(checker.isIgnored(join(project, 'dist', 'a.js'))).toBe(false);
    // The workspace folder (sessions, plans…) is app data: never ignored
    expect(checker.isIgnored(join(workspace, 'sessions', 's1', 'id.key'))).toBe(false);
  });

  it('honours extra names like .gitignore and no files at all', () => {
    const withGit = getAgentIgnoreChecker({ workingDirectory: project, workspaceRootPath: workspace, settings: { files: ['.nexgileignore', '.gitignore'], globalFile: false } });
    expect(withGit.isIgnored(join(project, 'dist', 'a.js'))).toBe(true);
    const none = getAgentIgnoreChecker({ workingDirectory: project, workspaceRootPath: workspace, settings: { files: [], globalFile: false } });
    expect(none.hasRules).toBe(false);
  });

  it('exempts the workspace internals when the workspace folder is the project root', () => {
    writeFileSync(join(workspace, '.nexgileignore'), 'sessions/\n*.json\nsecrets/\n');
    const snap = buildAgentIgnoreSnapshot({ workspaceRootPath: workspace, settings: { files: ['.nexgileignore'], globalFile: false } });
    expect(snap.projectRoot).toBe(workspace);
    const checker = new AgentIgnoreChecker(snap);
    expect(checker.isIgnored(join(workspace, 'sessions', 's1', 'session.jsonl'))).toBe(false);
    expect(checker.isIgnored(join(workspace, 'config.json'))).toBe(false);
    expect(checker.isIgnored(join(workspace, 'secrets', 'a.txt'))).toBe(true);
    expect(checker.isIgnored(join(workspace, 'data.json'))).toBe(true);
  });

  it('re-reads an ignore file when it changes (mtime cache)', () => {
    const file = join(project, '.nexgileignore');
    expect(readIgnoreFileCached(file)).toContain('secrets/');
    writeFileSync(file, 'other/\n');
    const future = new Date(Date.now() + 5_000);
    utimesSync(file, future, future);
    expect(readIgnoreFileCached(file)).toBe('other/\n');
    rmSync(file);
    expect(readIgnoreFileCached(file)).toBeNull();
  });

  it('builds a reminder listing the patterns, or none without rules', () => {
    const checker = getAgentIgnoreChecker({ workingDirectory: project, workspaceRootPath: workspace, settings: { files: ['.nexgileignore'], globalFile: false } });
    const reminder = buildAgentIgnoreReminder(checker)!;
    expect(reminder).toContain('<system-reminder>');
    expect(reminder).toContain('- .nexgileignore: `secrets/`, `*.key`');
    const none = getAgentIgnoreChecker({ workingDirectory: project, workspaceRootPath: workspace, settings: { files: [], globalFile: false } });
    expect(buildAgentIgnoreReminder(none)).toBeNull();
  });
});
