import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validatePermissionsConfig } from '../../agent/permissions-config.ts';
import { DEFAULT_CONFIG_DIR_NAME } from '../../config/paths.ts';
import { parseCustomAgentFile } from '../../custom-agents/parse.ts';
import { parseHooksJsonDocument, parseHooksJsonText, type HooksJsonFileResult, type HooksJsonScope } from '../../hooks/hooks-file.ts';
import { stripJsonComments } from '../../keybindings/format.ts';
import { loadKeybindingsState } from '../../keybindings/storage.ts';
import { parseMcpConfig } from '../../mcp-config/parse.ts';
import { readProjectMcpState } from '../../mcp-config/project-files.ts';
import { withMarketplaceSecrets, type McpSecretStore } from '../../mcp-config/marketplace.ts';
import { collectHome, lookAtSetup, setSourceKeys, takeSetup, unpackHome, waitingSources, letCommandsRun, type SetupContext, type SetupItem, type SetupKeys, type SetupLook } from '../index.ts';
import { checkSkillFileContent } from '../../skills/problems.ts';
import { discoverCommandFiles } from '../../slash-commands/commands.ts';
import { isMemoryOfRepository, isRepositoryFolder } from '../home-files.ts';
import { readSetupRecord, writeSetupRecord } from '../record.ts';
import { OUR_FOLDER } from '../sources.ts';
import { whyNotWritten } from '../take.ts';
import { SETUPS, writeFiles, type MadeUpSetup } from './homes.ts';

const made: string[] = [];
afterEach(() => { for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true }); });

const KEYS: SetupKeys = { platform: 'linux', actions: { 'chat.cyclePermissionMode': 'shift+tab', 'chat.stopProcessing': 'escape', 'app.commandPalette': 'mod+k', 'app.newChat': 'mod+n', 'app.quit': 'mod+q', 'app.search': 'mod+f', 'view.toggleTerminal': null } };

interface Computer { root: string; home: string; shop: string; config: string; context: SetupContext }
function computer(setup: Partial<MadeUpSetup> = {}): Computer {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'setup-import-')));
  made.push(root);
  const [home, shop, config] = ['home', 'shop', 'config'].map(name => join(root, name)) as [string, string, string];
  for (const folder of [home, shop, config]) mkdirSync(folder);
  writeFiles(home, setup.home ?? {}, shop);
  writeFiles(shop, setup.repository ?? {}, shop);
  return { root, home, shop, config, context: { projectRoot: shop, homeDir: home, configDir: config, workspaceRoot: join(config, 'workspaces', 'one'), keys: KEYS, platform: 'linux' } };
}
const look = (context: SetupContext): SetupLook => lookAtSetup(context).look;
const ticked = (items: SetupItem[]): SetupItem[] => items.filter(item => item.isTicked || (item.kind === 'hook' && item.state === 'new'));
const taking = (context: SetupContext, items = ticked(look(context).items)) => takeSetup(context, items.map(({ id, print }) => ({ id, print })));
const find = (found: SetupLook, name: string): SetupItem => {
  const items = found.items.filter(item => item.name === name);
  expect(items.map(item => item.name)).toEqual([name]);
  return items[0]!;
};
/** Every file below a folder with its text */
const tree = (folder: string, prefix = ''): Record<string, string> => Object.assign({}, ...readdirSync(folder).sort().map(name => {
  const path = join(folder, name);
  return statSync(path).isDirectory() ? tree(path, `${prefix}${name}/`) : { [prefix + name]: readFileSync(path, 'utf-8') };
})) as Record<string, string>;
const hooksIn = (text: string, scope: HooksJsonScope = 'global'): HooksJsonFileResult => parseHooksJsonDocument(parseHooksJsonText(text), scope, 'hooks.json');
const line = (item: SetupItem): string => `${item.isTicked ? '[x]' : '[ ]'} ${item.kind} ${item.name}: ${item.state}${item.becomes ? ` ${item.becomes}` : ''}${item.rights ? ` (${item.rights})` : ''}${item.notes.length ? ` {${item.notes.map(note => note.key).join(' ')}}` : ''}`;

/** What a tool writes for itself: nobody set it up */
const NO_SETUP = /(?:\.jsonl|\/logs\/a\.log)$/;
/** Files of the made-up repository that are no setup, and that nothing names */
const OWN_FILES = new Set(['tools/mcp.js', '.github/workflows/ci.yml']);

describe.each(Object.keys(SETUPS) as Array<keyof typeof SETUPS>)('the files of %s', tool => {
  test('are taken over as the table of the guide says', () => {
    const { context } = computer(SETUPS[tool]);
    expect(look(context).items.map(line).join('\n')).toMatchSnapshot();
  });

  test('are all in the list: taken over, read where they are, or named with a reason', () => {
    const { context, home, shop } = computer(SETUPS[tool]);
    const { items } = look(context);
    for (const item of items) if (item.state === 'cannot') expect(`${item.name}: ${item.notes.length}`).not.toBe(`${item.name}: 0`);
    const texts = items.map(item => `${item.text ?? ''} ${item.name}`).join('\n');
    const missing = [...Object.keys(tree(home)).map(path => `~/${path}`), ...Object.keys(tree(shop))].filter(path => !NO_SETUP.test(path) && !OWN_FILES.has(path)
      // In the list by itself, in a folder that is (a skill), or named by something that is (the script of a hook, a text that instructions bring in)
      && !items.some(item => item.from === path || path.startsWith(`${item.from}/`)) && !texts.includes(path.split('/').at(-1)!) && !['style.md', 'docs.md'].includes(path.split('/').at(-1)!));
    expect(missing).toEqual([]);
  });

  test('and so is every setting in them: without it, the list is another one', () => {
    const { context, home, shop } = computer(SETUPS[tool]);
    const before = look(context).items.map(line).join('\n');
    const silent: string[] = [];
    for (const [folder, files] of [[home, tree(home)], [shop, tree(shop)]] as const) {
      for (const [path, text] of Object.entries(files)) {
        if (!/\.jsonc?$/.test(path) || /themes|oauth|auth|credentials|config\.json$|environment/.test(path.replace('mcp-config.json', '').replace('permissions-config.json', '').replace('cli-config.json', ''))) continue;
        const data = JSON.parse(stripJsonComments(text)) as Record<string, unknown>;
        if (Array.isArray(data)) continue;
        for (const key of Object.keys(data)) {
          if (['$schema', 'version', 'numStartups', 'inputs'].includes(key)) continue;
          const { [key]: _gone, ...rest } = data;
          writeFileSync(join(folder, path), JSON.stringify(rest));
          if (look(context).items.map(line).join('\n') === before) silent.push(`${path} ${key}`);
        }
        writeFileSync(join(folder, path), text);
      }
    }
    expect(silent).toEqual([]);
  });

  test('are only read: nothing is written, started or sent by a look', () => {
    const { context, home, shop, config, root } = computer(SETUPS[tool]);
    const before = [tree(home), tree(shop), tree(config)];
    const { fetch } = globalThis;
    const spawn = Bun.spawn;
    let calls = 0;
    globalThis.fetch = (() => { calls++; throw new Error('no network'); }) as unknown as typeof fetch;
    Bun.spawn = (() => { calls++; throw new Error('nothing runs'); }) as unknown as typeof Bun.spawn;
    try { look(context); } finally { globalThis.fetch = fetch; Bun.spawn = spawn; }
    expect(calls).toBe(0);
    expect([tree(home), tree(shop), tree(config)]).toEqual(before);
    expect(readdirSync(root).sort()).toEqual(['config', 'home', 'shop']);
  });

  test('are written so that this app reads them, switched off where they run something, and without a key', async () => {
    const { context, home, shop, config } = computer(SETUPS[tool]);
    const before = { home: tree(home), shop: tree(shop) };
    const all = look(context).items.filter(item => ['new', 'changed'].includes(item.state));
    const result = await taking(context, all);
    expect(result.problems).toEqual([]);
    expect(result.taken).toHaveLength(all.length);

    const written = { ...Object.fromEntries(Object.entries(tree(config)).map(([path, text]) => [`config/${path}`, text])), ...Object.fromEntries(Object.entries(tree(shop)).filter(([path]) => !(path in before.shop)).map(([path, text]) => [`shop/${path}`, text])) };
    expect(tree(home)).toEqual(before.home);
    expect(Object.fromEntries(Object.entries(tree(shop)).filter(([path]) => path in before.shop))).toEqual(before.shop);
    expect(Object.entries(written).filter(([, text]) => /made-up-(?:key|token|secret)/.test(text)).map(([path]) => path)).toEqual([]);
    for (const [path, text] of Object.entries(written)) {
      const scope = path.startsWith('config/') ? 'global' as const : 'project' as const;
      if (path.includes('/agents/')) expect(parseCustomAgentFile(text, path, scope === 'global' ? 'user' : 'workspace')).toMatchObject({ ok: true });
      if (/\/(?:commands|skills)\//.test(path) && text.includes('!`')) expect(`${path} ${/^run-commands: false$/m.test(text)}`).toBe(`${path} true`);
      if (path.endsWith('hooks.json')) {
        const parsed = hooksIn(text, scope);
        expect(parsed.issues).toEqual([]);
        expect(parsed.hooks.length).toBeGreaterThan(0);
        expect(parsed.hooks.filter(({ hook }) => hook.enabled)).toEqual([]);
      }
      if (path.endsWith('mcp.json')) {
        const parsed = parseMcpConfig(text);
        expect(parsed.errors).toEqual([]);
        expect(parsed.servers.filter(server => !server.disabled)).toEqual([]);
      }
      if (path.endsWith('permissions.json')) expect(validatePermissionsConfig(JSON.parse(text))).toEqual([]);
    }

    // Once more: there is nothing to do, and nothing is there twice
    const again = result.look;
    expect(ticked(again.items).map(line)).toEqual([]);
    expect(again.items.filter(item => ['new', 'changed', 'exists'].includes(item.state)).map(line)).toEqual([]);
    const files = tree(config);
    await taking(context, again.items);
    expect(tree(config)).toEqual(files);
  });

  test('say the same when the home folder is sent from another computer, and no key goes along', async () => {
    const { context, home, shop, config, root } = computer(SETUPS[tool]);
    const sent = collectHome({ homeDir: home, configDir: join(root, 'nothing'), repositoryFolder: shop });
    const line_ = JSON.stringify(sent);
    expect(line_).not.toMatch(/made-up-(?:key|token|secret)/);
    expect(line_).not.toContain('chat.jsonl');
    // Notes and sources of another folder are nobody's business here: only their names are told
    expect(line_).not.toMatch(/Not for the shop|notes-mcp/);
    const unpacked = unpackHome(JSON.parse(line_));
    made.push(unpacked.context.homeDir!);
    const there = look({ ...context, ...unpacked.context });
    // Hooks and skills that are used in place on this computer have to be taken over on another one
    const compare = (items: SetupItem[]): string[] => items.filter(item => item.scope === 'person' && item.kind !== 'hook' && item.state !== 'here' && !/\.agents|statusline|MEMORY/.test(item.from) && item.name !== 'enabledPlugins').map(item => line(item)).sort();
    const here = compare(look(context).items);
    expect(compare(there.items).filter(entry => !here.includes(entry))).toEqual([]);
    expect(here.filter(entry => !compare(there.items).includes(entry))).toEqual([]);
    const result = await taking({ ...context, ...unpacked.context }, there.items.filter(item => item.state === 'new'));
    expect(result.problems).toEqual([]);
    // A script goes with the hook that names it
    for (const item of there.items.filter(entry => entry.kind === 'hook' && entry.state === 'new' && entry.scope === 'person')) {
      const script = /([\w-]+\.(?:sh|py))/.exec(item.text ?? '')?.[1];
      if (script && Object.keys(tree(home)).some(path => path.endsWith(`hooks/${script}`))) expect(Object.keys(tree(join(config, 'setup-files'))).some(path => path.endsWith(script))).toBe(true);
    }
    unpacked.remove();
    expect(existsSync(unpacked.context.homeDir!)).toBe(false);
  });
});

test('the folder of this app has one name', () => expect(OUR_FOLDER).toBe(DEFAULT_CONFIG_DIR_NAME));

describe('a second time', () => {
  const setup = { home: { '.claude/commands/a.md': 'A', '.claude/commands/b.md': 'B', '.claude/skills/s/SKILL.md': '---\nname: s\ndescription: d\n---\n\nS\n', '.codex/hooks.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'one' }] }] } }) } };

  test('only what changed there is offered', async () => {
    const { context, home, config } = computer(setup);
    await taking(context);
    expect(ticked(look(context).items)).toEqual([]);
    writeFileSync(join(home, '.claude/commands/b.md'), 'B, and more');
    expect(ticked(look(context).items).map(line)).toEqual([`[x] command b: changed ~/${OUR_FOLDER}/commands/b.md {changedThere}`]);
    await taking(context);
    expect(readFileSync(join(config, 'commands/b.md'), 'utf-8')).toBe('B, and more');
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a skill that lost a file loses it here too', async () => {
    const { context, home, config } = computer({ home: { ...setup.home, '.claude/skills/s/old.txt': 'old' } });
    await taking(context);
    expect(existsSync(join(config, 'skills/s/old.txt'))).toBe(true);
    rmSync(join(home, '.claude/skills/s/old.txt'));
    expect(ticked(look(context).items).map(item => `${item.kind} ${item.state}`)).toEqual(['skill changed']);
    await taking(context);
    expect(Object.keys(tree(join(config, 'skills')))).toEqual(['s/SKILL.md']);
  });

  test('a hook before another one does not make the other one new, and a changed one is off again', async () => {
    const { context, home, config } = computer(setup);
    const hooks = (...commands: string[]): void => writeFileSync(join(home, '.codex/hooks.json'), JSON.stringify({ hooks: { Stop: commands.map(command => ({ hooks: [{ type: 'command', command }] })) } }));
    await taking(context);
    hooks('zero', 'one');
    expect(ticked(look(context).items).map(item => `${item.text} ${item.state}`)).toEqual(['zero new']);
    await taking(context);
    const path = join(config, 'hooks.json');
    writeFileSync(path, readFileSync(path, 'utf-8').replaceAll('"enabled": false', '"enabled": true'));
    expect(ticked(look(context).items)).toEqual([]);
    hooks('zero', 'one and a half');
    expect(ticked(look(context).items).map(item => `${item.text} ${item.state}`)).toEqual(['one and a half changed']);
    await taking(context);
    const entries = hooksIn(readFileSync(path, 'utf-8')).hooks.map(({ hook }) => `${hook.args.at(-1)} ${hook.enabled}`);
    expect(entries.sort()).toEqual(['one and a half false', 'zero true']);
  });

  test('what a person changed here stays, and theirs can be put beside it', async () => {
    const { context, home, config } = computer(setup);
    await taking(context);
    writeFileSync(join(config, 'commands/a.md'), 'Mine');
    expect(find(look(context), 'a')).toMatchObject({ state: 'same', notes: [{ key: 'editedHere' }] });
    writeFileSync(join(home, '.claude/commands/a.md'), 'A2');
    const item = find(look(context), 'a');
    expect(item).toMatchObject({ state: 'exists', isTicked: false, becomes: `~/${OUR_FOLDER}/commands/a-claude.md` });
    await taking(context, [item]);
    expect(readFileSync(join(config, 'commands/a.md'), 'utf-8')).toBe('Mine');
    expect(readFileSync(join(config, 'commands/a-claude.md'), 'utf-8')).toBe('A2');
    expect(find(look(context), 'a').state).toBe('same');
  });

  test('what a person deleted here does not come back by itself', async () => {
    const { context, config } = computer(setup);
    await taking(context);
    rmSync(join(config, 'commands/a.md'));
    expect(find(look(context), 'a')).toMatchObject({ state: 'new', isTicked: false, notes: [{ key: 'removedHere' }] });
  });

  test('a command of that name is here already: ours stays', async () => {
    const { context, config } = computer(setup);
    mkdirSync(join(config, 'commands'));
    writeFileSync(join(config, 'commands/a.md'), 'Ours');
    writeFileSync(join(config, 'commands/b.md'), 'B');
    expect(find(look(context), 'a')).toMatchObject({ state: 'exists', isTicked: false, notes: [{ key: 'keepOurs', params: { name: 'a' } }] });
    expect(find(look(context), 'b')).toMatchObject({ state: 'same', isTicked: false });
    await taking(context);
    expect(readFileSync(join(config, 'commands/a.md'), 'utf-8')).toBe('Ours');
  });
});

describe('two at once', () => {
  const setup = { home: { '.claude/commands/a.md': 'A', '.codex/config.toml': '[mcp_servers.x]\ncommand = "x"\n', '.codex/hooks.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'one' }] }] } }) } };

  test('a second press writes nothing twice, and both see the same', async () => {
    const { context, config } = computer(setup);
    const results = await Promise.all([taking(context), taking(context), taking(context)]);
    for (const result of results) {
      expect(result.problems).toEqual([]);
      expect(result.taken).toHaveLength(3);
    }
    expect(results.map(result => result.taken.filter(item => !item.wasHere).length).sort()).toEqual([0, 0, 3]);
    expect(hooksIn(readFileSync(join(config, 'hooks.json'), 'utf-8')).hooks).toHaveLength(1);
    expect(existsSync(join(config, 'setup-import.lock'))).toBe(false);
  });

  test('what changed since the look is told and not written', async () => {
    const { context, home, config } = computer(setup);
    const seen = ticked(look(context).items);
    writeFileSync(join(home, '.claude/commands/a.md'), 'A2');
    rmSync(join(home, '.codex/hooks.json'));
    const result = await taking(context, seen);
    expect(result.problems.map(problem => problem.reason).sort()).toEqual(['changed', 'gone']);
    expect(existsSync(join(config, 'commands/a.md'))).toBe(false);
    expect(result.taken).toHaveLength(1);
  });

  test('half a file of a program that was killed goes away with the next taking over, and what somebody writes right now stays', async () => {
    const { context, config } = computer({ home: { '.claude/commands/a.md': 'a' } });
    const gone = Bun.spawnSync(['true']).pid;
    const [dead, now, other] = [`a.md.${gone}.0123456789ab.tmp`, `a.md.${process.pid}.0123456789ab.tmp`, `b.md.${gone}.0123456789ab.tmp`];
    writeFiles(config, Object.fromEntries([dead, now, other].map(name => [`commands/${name}`, 'half'])));
    await taking(context);
    expect(readdirSync(join(config, 'commands')).sort()).toEqual(['a.md', now, other].sort());
  });

  test('the lock of a program that was killed is taken over', async () => {
    const { context, config } = computer(setup);
    writeFileSync(join(config, 'setup-import.lock'), '999999999');
    expect((await taking(context)).problems).toEqual([]);
  });

  test('what a killed program had begun and not written gets the same name the next time', async () => {
    const { context, config } = computer({ home: { '.claude/commands/import.md': 'I' }, repository: { '.cursor/commands/review.md': 'R', '.cursor/commands/goal.md': 'G' } });
    const first = look(context).items.map(item => `${item.name} ${item.becomes}`);
    await taking(context);
    const whole = Object.keys(tree(join(config, '..'))).filter(path => path.endsWith('.md'));
    // The record is written before the files: as it stands when the program ends in between
    const record = readSetupRecord(config);
    writeSetupRecord(config, { ...record, items: {}, pending: record.items });
    for (const { target } of Object.values(record.items)) rmSync(target);
    expect(look(context).items.map(item => `${item.name} ${item.becomes}`)).toEqual(first);
    await taking(context);
    expect(Object.keys(tree(join(config, '..'))).filter(path => path.endsWith('.md'))).toEqual(whole);
  });
});

describe('corner cases', () => {
  test('a broken file, one of 5 MB, one that is no text, a link that leads out, a link in a circle', () => {
    const { context, home, root } = computer({ home: { '.claude/settings.json': '{ "permissions": ', '.claude/commands/big.md': 'x'.repeat(5 * 1024 * 1024), '.claude/commands/zero.md': 'a\0b', '.claude/commands/empty.md': '---\ndescription: nothing\n---\n', '.gemini/commands/bad.toml': 'prompt = ' } });
    writeFileSync(join(root, 'secret.md'), 'not yours');
    symlinkSync(join(root, 'secret.md'), join(home, '.claude/commands/out.md'));
    symlinkSync(root, join(home, '.claude/rules'));
    symlinkSync(join(home, '.claude/commands'), join(home, '.claude/commands/round'));
    const found = look(context);
    const note = (name: string): string => { const item = find(found, name); expect(item.state).toBe('cannot'); return item.notes[0]!.key; };
    expect(['settings.json', 'big', 'zero', 'empty', 'bad', 'out.md', 'rules'].map(note)).toEqual(['broken', 'tooBig', 'notText', 'empty', 'broken', 'leadsOut', 'leadsOut']);
    expect(find(found, 'big').notes[0]!.params).toEqual({ size: '5 MB', limit: '1 MB' });
    expect(JSON.stringify(found)).not.toContain('not yours');
  });

  test('three tools with a link between two of them: each file once', async () => {
    const { context, shop, config } = computer({ repository: { 'AGENTS.md': '# Shop', '.claude/rules/api.md': 'Rules', '.github/copilot-instructions.md': 'Copilot', '.claude/skills/x/SKILL.md': '---\nname: x\ndescription: d\n---\n\nX' } });
    symlinkSync('AGENTS.md', join(shop, 'CLAUDE.md'));
    mkdirSync(join(shop, '.cursor'));
    symlinkSync('../.claude/skills', join(shop, '.cursor/skills'));
    const found = look(context);
    expect(found.items.filter(item => item.notes.some(note => note.key === 'sameAs')).map(item => `${item.tool} ${item.from}`)).toEqual(['claude CLAUDE.md', 'cursor .cursor/skills/x']);
    await taking(context);
    expect(Object.keys(tree(join(shop, '.nexgile')))).toEqual(['skills/x/SKILL.md', 'steering/claude-api.md', 'steering/copilot-github-copilot-instructions.md']);
    expect(existsSync(join(config, 'skills'))).toBe(false);
  });

  test('the same command in two tools: the same text once, another text under its own name', async () => {
    const { context, config } = computer({ home: { '.claude/commands/fix.md': 'Fix', '.cursor/commands/fix.md': 'Fix', '.claude/commands/go.md': 'Go', '.cursor/commands/go.md': 'Go there' } });
    await taking(context);
    expect(tree(join(config, 'commands'))).toEqual({ 'fix.md': 'Fix', 'go-cursor.md': 'Go there', 'go.md': 'Go' });
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a command that works here as it is keeps its name: the same one of another tool says so, and another one gets its own name', async () => {
    const { context, shop } = computer({ repository: {
      '.claude/commands/bake.md': 'Bake $ARGUMENTS', '.claude/commands/team/wash.md': 'Wash\n', '.gemini/commands/bake.toml': 'prompt = "Bake {{args}}, another way"', '.gemini/commands/wash.toml': 'prompt = "Wash"', '.gemini/commands/new.toml': 'prompt = "New"',
      // Not used by the app as they are: the second one of a name, a name that cannot be typed, a name of the app
      '.cursor/commands/bake.md': 'Bake at night', '.cursor/commands/wash.md': 'Wash\n', '.cursor/commands/so nicht.md': 'With a space', '.cursor/commands/import.md': 'Import',
    } });
    const lines = (): string[] => look(context).items.map(item => `${item.from}: ${item.state}${item.becomes ? ` ${item.becomes}` : ''}${item.notes.map(note => ` ${note.key}`).join('')}`).sort();
    const { items } = look(context);
    expect(lines()).toEqual([
      '.claude/commands/bake.md: here worksHere',
      '.claude/commands/team/wash.md: here worksHere',
      '.cursor/commands/bake.md: new .nexgile/commands/bake-cursor.md nameTaken',
      '.cursor/commands/import.md: new .nexgile/commands/import-cursor.md nameTaken',
      '.cursor/commands/so nicht.md: new .nexgile/commands/so-nicht.md',
      '.cursor/commands/wash.md: same .nexgile/commands/wash.md sameAs',
      '.gemini/commands/bake.toml: new .nexgile/commands/bake-gemini.md nameTaken',
      '.gemini/commands/new.toml: new .nexgile/commands/new.md',
      '.gemini/commands/wash.toml: same .nexgile/commands/wash.md sameAs',
    ]);
    await taking(context, items);
    // The app says so too: every command has a name, and what was here answers as before
    const used = discoverCommandFiles({ projectRoot: shop, projectTrusted: true, globalDir: join(shop, 'none') }).filter(file => !file.unused);
    expect(used.map(file => `${file.name} ${file.displayPath}`).sort()).toEqual([
      'bake .claude/commands/bake.md', 'bake-cursor .nexgile/commands/bake-cursor.md', 'bake-gemini .nexgile/commands/bake-gemini.md', 'import-cursor .nexgile/commands/import-cursor.md',
      'new .nexgile/commands/new.md', 'so-nicht .nexgile/commands/so-nicht.md', 'wash .claude/commands/team/wash.md',
    ]);
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a command that this app would not list is not said to work here: too big, or one too many', async () => {
    const { context, shop } = computer({ repository: { '.cursor/commands/huge.md': 'x'.repeat(300 * 1024), '.gemini/commands/huge.toml': `prompt = "${'x'.repeat(300 * 1024)}"`, ...Object.fromEntries(Array.from({ length: 502 }, (_, i) => [`.gemini/commands/many-${i}.toml`, `prompt = "Do ${i}"`])) } });
    const { items } = look(context);
    const keys = (state: string): string[] => items.filter(item => item.state === state).flatMap(item => item.notes.map(note => note.key));
    expect(keys('cannot')).toEqual(['tooBig', 'tooBig', 'tooManyCommands', 'tooManyCommands']);
    await taking(context);
    expect(discoverCommandFiles({ projectRoot: shop, projectTrusted: true, globalDir: join(shop, 'none') }).filter(file => !file.unused)).toHaveLength(500);
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a source that works here as it is stays switched on: another tool\'s entry of that name does not stand before it', async () => {
    const remote = (url: string) => ({ mcpServers: { tickets: { url } } });
    const { context, shop } = computer({ repository: {
      '.mcp.json': JSON.stringify(remote('https://tickets.example.com/mcp')),
      '.cursor/mcp.json': JSON.stringify({ mcpServers: { ...remote('https://other.example.com/mcp').mcpServers, own: { command: 'bun', args: ['own.ts'] } } }),
      'opencode.json': JSON.stringify({ mcp: { tickets: { type: 'remote', url: 'https://tickets.example.com/mcp' }, own: { type: 'local', command: ['bun', 'another.ts'] } } }),
    } });
    const lines = (): string[] => look(context).items.map(item => `${item.from} ${item.name}: ${item.state}${item.notes.filter(note => note.key === 'worksHere' || note.key === 'sameAs').map(note => ` ${note.key}`).join('')}`).sort();
    const { items } = look(context);
    expect(lines()).toEqual([
      '.cursor/mcp.json own: here worksHere', '.cursor/mcp.json tickets: new',
      '.mcp.json tickets: here worksHere', 'opencode.json own: new', 'opencode.json tickets: same sameAs',
    ]);
    await taking(context, items);
    expect(Object.keys((JSON.parse(readFileSync(join(shop, '.nexgile', 'mcp.json'), 'utf-8')) as { mcpServers: object }).mcpServers).sort()).toEqual(['own-opencode', 'tickets-cursor']);
    // The app takes both from the files that had them
    expect(readProjectMcpState(shop).servers.filter(server => server.readOnly).map(server => `${server.name} ${server.file}`).sort()).toEqual(['own .cursor/mcp.json', 'tickets .mcp.json']);
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a skill that works here as it is keeps its name, and one that lacks what we need is taken over with it', async () => {
    const skill = (name: string, text: string): string => `---\nname: ${name}\ndescription: d\n---\n\n${text}\n`;
    const { context, shop } = computer({ repository: {
      '.agents/skills/bake/SKILL.md': skill('bake', 'Bake'), '.agents/skills/wash/SKILL.md': skill('wash', 'Wash'), '.agents/skills/bare/SKILL.md': '# Without a name\n\nDo it.\n',
      '.claude/skills/bake/SKILL.md': skill('bake', 'Bake at night'), '.claude/skills/wash/SKILL.md': skill('wash', 'Wash'),
    } });
    const { items } = look(context);
    expect(items.map(item => `${item.from}: ${item.state}${item.becomes ? ` ${item.becomes}` : ''}${item.notes.map(note => ` ${note.key}`).join('')}`).sort()).toEqual([
      '.agents/skills/bake: here worksHere',
      '.agents/skills/bare: new .nexgile/skills/bare',
      '.agents/skills/wash: here worksHere',
      '.claude/skills/bake: new .nexgile/skills/bake-claude nameTaken',
      '.claude/skills/wash: same .nexgile/skills/wash sameAs',
    ]);
    await taking(context, items);
    for (const name of readdirSync(join(shop, '.nexgile', 'skills'))) expect(checkSkillFileContent(readFileSync(join(shop, '.nexgile', 'skills', name, 'SKILL.md'), 'utf-8'))).toBeNull();
    expect(ticked(look(context).items)).toEqual([]);
  });

  test('a name that would never answer here gets another one: the app\'s own commands, an agent beside a command, a device of Windows', async () => {
    const agent = '---\nname: x\ndescription: d\n---\n\nYou';
    const { context, config } = computer({ home: { '.claude/commands/import.md': 'I', '.claude/commands/review.md': 'R', '.claude/commands/con.md': 'C', '.claude/commands/docs.md': 'D', '.claude/agents/docs.md': agent, '.claude/agents/bugfix.md': agent, '.claude/agents/goal.md': agent } });
    const { items } = look(context);
    expect(items.map(item => `${item.kind} ${item.name} ${item.becomes!.split('/').at(-1)} ${item.notes.some(note => note.key === 'nameTaken')}`)).toEqual([
      'command con con-claude.md true', 'command docs docs.md false', 'command import import-claude.md true', 'command review review.md false',
      'agent bugfix bugfix-claude.md true', 'agent docs docs-claude.md true', 'agent goal goal-claude.md true',
    ]);
    await taking(context, items);
    expect(look(context).items.map(item => item.state)).toEqual(items.map(() => 'same'));
    expect(readdirSync(join(config, 'agents')).sort()).toEqual(['bugfix-claude.md', 'docs-claude.md', 'goal-claude.md']);
  });

  test('names with 200 characters, umlauts, emoji, right-to-left letters and <b> are shown as they are', async () => {
    const names = ['x'.repeat(200), 'Prüfen äöü', '🚀 los', 'שלום', process.platform === 'win32' ? '{b}fett{_b}' : '<b>fett<_b>'];
    const { context, config } = computer({ home: Object.fromEntries(names.map(name => [`.claude/commands/${name}.md`, name])) });
    expect(look(context).items.map(item => item.name).sort()).toEqual([...names].sort());
    expect((await taking(context)).problems).toEqual([]);
    const files = readdirSync(join(config, 'commands'));
    expect(files).toHaveLength(names.length);
    for (const file of files) expect(file).toMatch(/^[a-z0-9][\w.-]{0,80}\.md$/);
  });

  test('what could not be written says why: which folder, or that the disk is full', () => {
    const { shop, config } = computer();
    mkdirSync(join(shop, '.nexgile'));
    const why = (code: string, path?: string) => whyNotWritten(Object.assign(new Error(`${code}: said by the system`), { code, path }), shop, config);
    expect(why('EACCES', join(shop, '.nexgile', 'commands', 'team', 'ship.md.7.0123456789ab.tmp'))).toEqual({ reason: 'locked', detail: '.nexgile' });
    expect(why('EROFS', join(config, 'hooks.json'))).toEqual({ reason: 'locked', detail: `~/${DEFAULT_CONFIG_DIR_NAME}` });
    expect(why('EPERM', join(shop, 'AGENTS.md'))).toEqual({ reason: 'locked', detail: shop });
    expect(why('ENOSPC', join(config, 'hooks.json'))).toEqual({ reason: 'full' });
    expect(why('EISDIR', join(config, 'hooks.json'))).toEqual({ reason: 'failed', detail: 'EISDIR: said by the system' });
    expect(why('EACCES')).toEqual({ reason: 'failed', detail: 'EACCES: said by the system' });
  });

  test('our own file with a mistake in it is not written over', async () => {
    const { context, config } = computer({ home: { '.codex/config.toml': '[mcp_servers.x]\ncommand = "x"\n' } });
    writeFileSync(join(config, 'mcp.json'), '{ "mcpServers": { mine');
    expect(find(look(context), 'x')).toMatchObject({ state: 'cannot', notes: [{ key: 'targetBroken' }] });
  });

  test('nothing there: an empty list', () => {
    const { context } = computer();
    expect(look(context)).toMatchObject({ items: [], home: 'here', repository: 'shop' });
    expect(look({ ...context, homeDir: undefined }).home).toBe('none');
  });

  test('a thousand entries are looked at in less than a second', () => {
    const { context } = computer({ home: Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`.claude/commands/command-${index}.md`, `Do ${index}`])) });
    const start = performance.now();
    expect(look(context).items).toHaveLength(1000);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test('a setup that says too much is refused: other paths, too many files, too much', () => {
    for (const path of ['../x.md', '/etc/passwd', '.ssh/id_rsa', '.claude/../.ssh/x.md', '.claude/projects/x/chat.jsonl', '.claude\\commands\\x.md', '.claude/commands/.git/x.md']) expect(() => unpackHome({ files: [{ path, text: '' }] })).toThrow('no file of a setup');
    expect(() => unpackHome({ files: Array.from({ length: 4001 }, (_, index) => ({ path: `.claude/commands/${index}.md`, text: '' })) })).toThrow('at most 4000 files');
    expect(() => unpackHome({ files: [{ path: '.claude/commands/a.md', text: 'x'.repeat(1024 * 1024 + 1) }] })).toThrow('1 MB');
    expect(readdirSync(tmpdir()).filter(name => name.startsWith('nexgile-setup-'))).toEqual([]);
  });

  test('a home folder of Windows: its paths in hooks lead to the scripts that came along', async () => {
    const { context, config } = computer();
    const unpacked = unpackHome({
      platform: 'win32', folder: 'C:\\Users\\Ada Müller',
      files: [
        { path: '.claude/settings.json', text: JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: '"C:\\Users\\Ada Müller\\.claude\\hooks\\done.py" --now' }] }] } }) },
        { path: '.claude/hooks/done.py', text: 'print(1)' },
      ],
    });
    try {
      const result = await taking({ ...context, ...unpacked.context });
      expect(result.taken).toHaveLength(1);
      const [{ hook }] = hooksIn(readFileSync(join(config, 'hooks.json'), 'utf-8')).hooks as unknown as [{ hook: { args: string[] } }];
      expect(hook.args.at(-1)).toBe(`"${join(config, 'setup-files/.claude/hooks/done.py')}" --now`);
      expect(readFileSync(join(config, 'setup-files/.claude/hooks/done.py'), 'utf-8')).toBe('print(1)');
    } finally { unpacked.remove(); }
  });

  test('a repository on Windows is the same one however its folder is written', () => {
    const there = { folder: 'C:\\Users\\Ada\\shop' };
    for (const folder of ['C:\\Users\\Ada\\shop', 'C:/Users/Ada/shop', 'c:/Users/ada/shop/', 'c:\\Users\\Ada\\Shop\\']) expect([folder, isRepositoryFolder(folder, there)]).toEqual([folder, true]);
    for (const folder of ['D:/Users/Ada/shop', 'C:/Users/Ada/shop-2', 'C:/Users/Ada', '/c/Users/Ada/shop']) expect([folder, isRepositoryFolder(folder, there)]).toEqual([folder, false]);
    expect(isRepositoryFolder('/Home/ada/shop', { folder: '/home/ada/shop' })).toBe(false);
    expect([isMemoryOfRepository('C--Users-Ada-shop', there), isMemoryOfRepository('c--Users-Ada-shop', there), isMemoryOfRepository('D--Users-Ada-shop', there), isMemoryOfRepository('-HOME-ada', { folder: '/home/ada' })]).toEqual([true, true, false, false]);
  });
});

describe('rights', () => {
  test('a permission without limits arrives as "ask", and the look says so', async () => {
    const { context } = computer({ home: { '.claude/settings.json': JSON.stringify({ permissions: { allow: ['Bash', 'Bash(*)', 'Bash(bash:*)', 'Bash(sudo:*)', 'Edit', 'Write(**)', 'WebFetch', 'mcp__x', 'mcp__x__*', '*'], defaultMode: 'bypassPermissions' } }) } });
    const { items } = look(context);
    expect(items.map(item => `${item.notes[0]?.key} ${item.rights} ${item.isTicked}`)).toEqual(items.map(() => 'becomesAsk fewer false'));
    expect(items).toHaveLength(11);
    await taking(context, items);
    expect(existsSync(join(context.workspaceRoot, 'permissions.json'))).toBe(false);
  });

  test('a person takes only what they may', async () => {
    const { context, config } = computer({ home: { '.claude/commands/a.md': 'A', '.codex/config.toml': '[mcp_servers.x]\ncommand = "x"\n' } });
    const result = await takeSetup(context, ticked(look(context).items).map(({ id, print }) => ({ id, print })), { mayTake: item => item.kind === 'command' });
    expect(result.problems).toEqual([{ id: 'person:codex:source:x', reason: 'noRight' }]);
    expect(Object.keys(tree(config)).sort()).toEqual(['commands/a.md', 'setup-import.json']);
  });

  test('a skill of a repository cannot give itself rights', async () => {
    const { context, shop } = computer({ repository: { '.cursor/skills/x/SKILL.md': '---\nname: x\ndescription: d\nalwaysAllow:\n  - Bash\nhooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: ./run.sh\n---\n\nX' } });
    expect(find(look(context), 'x')).toMatchObject({ rights: 'fewer', isOff: true, text: './run.sh' });
    await taking(context);
    const text = readFileSync(join(shop, '.nexgile/skills/x/SKILL.md'), 'utf-8');
    expect(text).not.toContain('alwaysAllow');
    expect(text).toContain('run-commands: false');
  });

  test('commands of a command run after a person has read them', async () => {
    const { context, config } = computer({ home: { '.claude/commands/a.md': 'See !`date`' } });
    const [off] = (await taking(context)).look.switchedOff;
    expect(off).toMatchObject({ kind: 'command', scope: 'person', name: 'a', text: 'date' });
    writeFileSync(join(config, 'commands/a.md'), readFileSync(join(config, 'commands/a.md'), 'utf-8').replace('date', 'rm -rf x'));
    await expect(letCommandsRun(context, off!.id, off!.print)).rejects.toThrow('changed since you read it');
    writeFileSync(join(config, 'commands/a.md'), readFileSync(join(config, 'commands/a.md'), 'utf-8').replace('rm -rf x', 'date'));
    expect(await letCommandsRun(context, off!.id, off!.print)).toEqual([]);
    expect(readFileSync(join(config, 'commands/a.md'), 'utf-8').trim()).toBe('See !`date`');
    expect(find(look(context), 'a').state).toBe('same');
  });
});

test('a key that has another use here is not ticked; a tick gives it the new use, and the action that had it loses it', async () => {
  const { context, config } = computer({ home: { '.claude/keybindings.json': JSON.stringify({ bindings: [{ context: 'Global', bindings: { 'ctrl+k': 'app:interrupt' } }] }) } });
  const item = find(look(context), 'app:interrupt');
  expect(item).toMatchObject({ isTicked: false, state: 'new', notes: [{ key: 'keyTaken', params: { key: 'mod+k', action: 'app.commandPalette' } }] });
  expect(item.rights).toBeUndefined();
  expect((await taking(context, [item])).problems).toEqual([]);
  const { overrides } = loadKeybindingsState(join(config, 'keybindings.json'));
  expect(overrides).toEqual({ 'chat.stopProcessing': 'mod+k', 'app.commandPalette': null });
});

test('the plugins of a tool are named once when a home folder is sent, not file by file', () => {
  const { root, home } = computer({ home: Object.fromEntries(['a', 'b', 'c'].map(name => [`.claude/plugins/cache/market/tools/${name}.json`, '{}'])) });
  expect(collectHome({ homeDir: home, configDir: join(root, 'nothing') }).files.map(file => file.path)).toEqual(['.claude/plugins/cache/market/tools/a.json']);
});

test('a hook says when it runs, in words of a person', () => {
  const when = (tool: keyof typeof SETUPS): Array<[string, string | undefined]> => look(computer(SETUPS[tool]).context).items.filter(item => item.kind === 'hook').map(item => [item.part!, item.when]);
  expect(when('claude')).toEqual([['PostToolUse', 'afterEdit'], ['Stop', 'end'], ['PreToolUse', 'beforeCommand']]);
  expect(when('cursor')).toEqual([['stop', 'end'], ['afterFileEdit', 'afterEdit'], ['beforeShellExecution', 'beforeCommand'], ['afterAgentThought', 'other']]);
  expect(when('gemini')).toEqual([['BeforeTool', 'beforeEdit'], ['BeforeModel', 'other']]);
});

describe('keys of sources', () => {
  const memory = (): McpSecretStore & { values: Map<string, string> } => {
    const values = new Map<string, string>();
    return { values, get: async id => (values.has(id.name!) ? { value: values.get(id.name!)! } : null), set: async (id, credential) => { values.set(id.name!, credential.value); }, delete: async id => values.delete(id.name!) };
  };

  test('are asked for, kept in the credential store and handed to the source when it starts', async () => {
    const { context, config } = computer({ home: { '.cursor/mcp.json': JSON.stringify({ mcpServers: { x: { command: 'npx', args: ['x-mcp', '--token', 'made-up-key', '--url=https://a.example.com?api_key=made-up-key'], env: { X_KEY: 'made-up-key', MODE: 'fast' } }, y: { url: 'https://y.example.com', headers: { Authorization: 'Bearer made-up-key' } } } }) } });
    const store = memory();
    await takeSetup(context, ticked(look(context).items).map(({ id, print }) => ({ id, print })), { store });
    const file = readFileSync(join(config, 'mcp.json'), 'utf-8');
    expect(file).not.toContain('made-up-key');
    const [x, y] = await waitingSources(context, store);
    expect(x!.secrets).toEqual([{ place: 'env', name: 'X_KEY', isSet: false }, { place: 'fill', name: 'TOKEN', isSet: false }, { place: 'fill', name: 'API_KEY', isSet: false }]);
    await setSourceKeys(context, x!.id, [{ place: 'env', name: 'X_KEY', value: 'k1' }, { place: 'fill', name: 'TOKEN', value: 'k2' }, { place: 'fill', name: 'API_KEY', value: 'k3' }], store);
    const after = await setSourceKeys(context, y!.id, [{ place: 'headers', name: 'Authorization', value: 'k4' }], store);
    expect(after.flatMap(source => source.secrets.map(secret => secret.isSet))).toEqual([true, true, true, true]);
    await expect(setSourceKeys(context, y!.id, [{ place: 'env', name: 'PATH', value: '/x' }], store)).rejects.toThrow('is not a key of this source');
    const { x: server, y: other } = (JSON.parse(file) as { mcpServers: Record<string, { command?: string; args?: string[]; env?: Record<string, string>; url?: string; headers?: Record<string, string> }> }).mcpServers;
    expect(await withMarketplaceSecrets(store, { mcpJson: { scope: 'user', name: 'x' } }, server!, config)).toMatchObject({ args: ['x-mcp', '--token', 'k2', '--url=https://a.example.com?api_key=k3'], env: { X_KEY: 'k1', MODE: 'fast' } });
    expect(await withMarketplaceSecrets(store, { mcpJson: { scope: 'user', name: 'y' } }, other!, config)).toMatchObject({ headers: { Authorization: 'Bearer k4' } });
    expect(readFileSync(join(config, 'setup-import.json'), 'utf-8')).not.toMatch(/k[1-4]"/);
  });
});
