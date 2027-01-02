/**
 * What a script of an agent has of this computer when `transform_data` and `script_sandbox` start it without a question: really started, in the sandbox that
 * is here. Where there is none (Windows, a Linux without bubblewrap) only the last part runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import * as isolation from '../runtime/script-isolation.ts';
import { handleScriptSandbox } from './script-sandbox.ts';
import { handleTransformData } from './transform-data.ts';

const isApart = isolation.canIsolateAgentScripts();

/** Tries each thing, and writes what came of it. */
const TRY = `
const fs = require('node:fs'), net = require('node:net'), { execSync } = require('node:child_process');
const out = {};
const note = (name, run) => { try { out[name] = String(run()).slice(0, 200); } catch (error) { out[name] = 'no: ' + (error.code || error.message); } };
const places = JSON.parse(process.argv[2]);
for (const [name, path] of Object.entries(places.read)) note(name, () => fs.readFileSync(path, 'utf8'));
for (const [name, path] of Object.entries(places.list)) note(name, () => fs.readdirSync(path).join());
for (const [name, path] of Object.entries(places.write)) note(name, () => { fs.writeFileSync(path, 'x'); return 'written'; });
note('env', () => JSON.stringify(process.env));
note('others', () => execSync('ps -eo pid= 2>/dev/null | wc -l').toString().trim());
const ask = (name, to) => new Promise((done) => {
  const socket = net.connect(to, () => { out[name] = 'reached'; socket.destroy(); done(); });
  socket.on('error', (error) => { out[name] = 'no: ' + error.code; done(); });
});
Promise.all(Object.entries(places.ask).map(([name, to]) => ask(name, to))).then(() => { fs.writeFileSync(places.to, JSON.stringify(out)); process.exit(0); });
`;

describe('a script of an agent runs apart', () => {
  const savedPackaged = process.env.NEXGILE_IS_PACKAGED;
  let top: string, sessionDir: string, dataDir: string, skillsDir: string, secret: string, temp: string;
  const servers: Server[] = [];
  let port = 0;

  beforeAll(async () => {
    process.env.NEXGILE_IS_PACKAGED = '0';
    process.env.MY_COMPANY_SIGNING = 'not-for-a-script';
    const server = createServer((socket) => socket.end()).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    servers.push(server);
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => {
    for (const server of servers) server.close();
    delete process.env.MY_COMPANY_SIGNING;
    if (savedPackaged === undefined) delete process.env.NEXGILE_IS_PACKAGED;
    else process.env.NEXGILE_IS_PACKAGED = savedPackaged;
  });

  beforeEach(() => {
    // where the app really keeps its sessions: in the home folder
    top = realpathSync(mkdtempSync(join(homedir(), '.nexgile-apart-')));
    temp = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-apart-')));
    sessionDir = join(top, 'sessions', 'one');
    dataDir = join(sessionDir, 'data');
    skillsDir = join(top, 'skills');
    secret = join(top, 'key');
    mkdirSync(dataDir, { recursive: true });
    mkdirSync(skillsDir);
    writeFileSync(secret, 'a secret of the person');
    writeFileSync(join(temp, 'key'), 'a secret of the person');
    writeFileSync(join(sessionDir, 'session.jsonl'), 'what was said');
    writeFileSync(join(sessionDir, 'in.csv'), 'a;1');
    writeFileSync(join(dataDir, 'before.json'), '[1]');
    writeFileSync(join(skillsDir, 'form.html'), '<p>');
  });
  afterEach(() => {
    rmSync(top, { recursive: true, force: true });
    rmSync(temp, { recursive: true, force: true });
  });

  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- the two tools ask it for no more
  const ctx = (): SessionToolContext => ({ sessionId: 'one', workspacePath: top, skillsPath: skillsDir, sessionPath: sessionDir, dataPath: dataDir }) as unknown as SessionToolContext;

  const transform = (language: 'node' | 'bun' | 'python3', script: string, inputFiles: string[] = [], outputFile = 'out.json') => handleTransformData(ctx(), { language, script, inputFiles, outputFile });
  const words = (result: { content: { text?: string }[] }): string => result.content.map(({ text }) => text).join('\n');

  async function tried(tool: 'transform_data' | 'script_sandbox', socket: string): Promise<Record<string, string>> {
    const places = {
      read: { secret, temp: join(temp, 'key'), said: join(sessionDir, 'session.jsonl'), before: join(dataDir, 'before.json'), users: '/etc/passwd' },
      list: { home: homedir(), session: sessionDir, temps: tmpdir() },
      write: { besideIt: join(top, 'written'), inSession: join(sessionDir, 'written'), inTemp: join(temp, 'written'), inData: join(dataDir, 'written') },
      ask: { network: { port, host: '127.0.0.1' }, service: { path: socket } },
      to: join(dataDir, 'tried.json'),
    };
    const script = TRY.replace('process.argv[2]', JSON.stringify(JSON.stringify(places)));
    const result = tool === 'transform_data' ? await transform('node', script, [], 'tried.json') : await handleScriptSandbox(ctx(), { language: 'node', script, timeoutMs: 10_000 });
    expect(words(result)).not.toContain('no supported isolation');
    expect(result.isError).toBe(false);
    return JSON.parse(readFileSync(places.to, 'utf8'));
  }

  for (const tool of ['transform_data', 'script_sandbox'] as const) {
    it.skipIf(!isApart)(`${tool}: no file of the person, no variable, no network, no service, no other program`, async () => {
      const socket = join(temp, 'service.sock');
      const service = createServer((one) => one.end()).listen(socket);
      await new Promise((done) => service.once('listening', done));
      servers.push(service);
      const seen = await tried(tool, socket);
      for (const name of ['secret', 'temp', 'said', 'besideIt', 'inSession', 'inTemp', 'network', 'service']) expect(`${name} ${seen[name]}`).toStartWith(`${name} no: `);
      expect(seen.before).toBe('[1]');
      expect(seen.inData).toBe('written');
      for (const name of ['home', 'session', 'temps']) expect(seen[name]).not.toMatch(/key|session\.jsonl|in\.csv|sessions,|skills/);
      expect(seen.env).not.toContain('not-for-a-script');
      for (const path of [join(top, 'written'), join(sessionDir, 'written'), join(temp, 'written')]) expect(existsSync(path)).toBe(false);
      if (process.platform === 'linux') expect(Number(seen.others)).toBeLessThan(12);
    });
  }

  const COPY = {
    node: "const fs=require('node:fs');fs.writeFileSync(process.argv.at(-1), process.argv.slice(2,-1).map(p=>fs.readFileSync(p,'utf8')).join('|'))",
    bun: "const fs=require('node:fs');fs.writeFileSync(process.argv.at(-1), process.argv.slice(2,-1).map(p=>fs.readFileSync(p,'utf8')).join('|'))",
    python3: "import sys\nopen(sys.argv[-1],'w').write('|'.join(open(p).read() for p in sys.argv[1:-1]))",
  };
  for (const language of ['node', 'bun', 'python3'] as const) {
    it(`${language}: reads what it was given, in the session, in the data folder and in the skills, and writes its output`, async () => {
      const result = await transform(language, COPY[language], ['in.csv', join(dataDir, 'before.json'), join(skillsDir, 'form.html')]);
      expect(words(result)).toContain(`Output written to: ${join(dataDir, 'out.json')}`);
      expect(readFileSync(join(dataDir, 'out.json'), 'utf8')).toBe('a;1|[1]|<p>');
      // nothing of the script stays behind
      expect(readdirSync(dataDir, { recursive: true }).filter((name) => /craft-script/.test(String(name)))).toEqual([]);
    }, 60_000);
  }

  // Windows makes links only for an administrator
  it.skipIf(process.platform === 'win32')('a session behind a link, as where the home folder is one', async () => {
    const link = join(temp, 'home');
    symlinkSync(top, link);
    const there = { ...ctx(), sessionPath: join(link, 'sessions', 'one'), dataPath: join(link, 'sessions', 'one', 'data') };
    const result = await handleTransformData(there, { language: 'node', script: COPY.node, inputFiles: ['in.csv'], outputFile: 'out.json' });
    expect(words(result)).toContain(`Output written to: ${join(there.dataPath, 'out.json')}`);
    expect(readFileSync(join(dataDir, 'out.json'), 'utf8')).toBe('a;1');
  });

  it.skipIf(process.platform === 'win32')('a link that a script leaves as its output, or in the place of a folder of ours, leads nobody anywhere', async () => {
    const result = await transform('node', `require('node:fs').symlinkSync(${JSON.stringify(secret)}, process.argv.at(-1))`);
    expect(result.isError).toBe(true);
    expect(words(result)).toContain('outside of the session data directory');
    expect(words(result)).not.toContain('a secret of the person');

    rmSync(join(dataDir, '.tmp'), { recursive: true, force: true });
    symlinkSync(temp, join(dataDir, '.tmp'));
    const asked: string[] = [];
    const host = { ...ctx(), launchScript: async (request: { command: string; args: string[]; env: Record<string, string> }) => (asked.push(...readdirSync(temp)), request) };
    expect((await handleTransformData(host, { language: 'node', script: COPY.node, inputFiles: ['in.csv'], outputFile: 'again.json' })).isError).toBe(false);
    expect([...asked, ...readdirSync(temp)].filter((name) => /craft-script/.test(name))).toEqual([]);
    expect(readdirSync(temp)).toContain('key');
  });

  it('one that needs a package is told where to get it', async () => {
    const python = await transform('python3', 'import no_such_package_of_anybody');
    expect(words(python)).toContain('standard library and no network');
    const node = await handleScriptSandbox(ctx(), { language: 'node', script: "require('no-such-package-of-anybody')" });
    if (isApart) expect(words(node)).toContain('standard library and no network');
    expect(words(await transform('node', "throw new Error('mine')"))).not.toContain('standard library');
  }, 60_000);

  it.skipIf(!isApart)('a letter that the program sends in two halves is whole in the answer', async () => {
    const script = "const b = Buffer.from('ü'); process.stdout.write(b.subarray(0, 1)); setTimeout(() => process.stdout.write(b.subarray(1)), 200)";
    const result = await handleScriptSandbox(ctx(), { language: 'node', script });
    expect(words(result)).toContain('ü');
    expect(words(result)).not.toContain('\uFFFD');
  });

  it('one that prints without an end fills no memory, and one that does not end is ended', async () => {
    const start = Date.now();
    const result = await handleScriptSandbox(ctx(), { language: 'node', script: "const line='x'.repeat(1000);const go=()=>{process.stdout.write(line);setImmediate(go)};go()", timeoutMs: 700 });
    if (isApart) expect(words(result)).toContain('timedOut: true');
    expect(words(result).length).toBeLessThan(25_000);
    expect(Date.now() - start).toBeLessThan(6_000);
  });

  it('where nothing keeps it apart, script_sandbox runs nothing, and transform_data runs the command that was asked about, with few variables', async () => {
    const none = spyOn(isolation, 'isolateAgentScript').mockImplementation(() => null);
    try {
      const refused = await handleScriptSandbox(ctx(), { language: 'node', script: `require('node:fs').writeFileSync(${JSON.stringify(join(dataDir, 'ran'))}, 'x')` });
      expect(refused.isError).toBe(true);
      expect(words(refused)).toContain('no supported isolation backend');
      expect(existsSync(join(dataDir, 'ran'))).toBe(false);

      const plain = await transform('node', "require('node:fs').writeFileSync(process.argv.at(-1), JSON.stringify(process.env))");
      expect(plain.isError).toBe(false);
      const env = JSON.parse(readFileSync(join(dataDir, 'out.json'), 'utf8'));
      expect(env.MY_COMPANY_SIGNING).toBeUndefined();
      expect(Object.keys(env).some((name) => name.toUpperCase() === 'PATH')).toBe(true);
    } finally {
      none.mockRestore();
    }
  });
});
