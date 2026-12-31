/**
 * MCH-12 (#2337): how a session's egress proxy reaches the systems of the company's network through the runner's door, and what it says when
 * it cannot. The door is made up here; the runner's own, the bridge and real sandboxes are tried in `apps/cloud-runner/src/inner-systems`.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOTE_HEADER, noteOf, REASON_HEADER, startEgressProxy, type EgressProxyOptions } from '../egress-proxy.ts';
import { SandboxSystems, SYSTEM_CLOSED, SYSTEM_UNKNOWN, systemName, systemsFiles } from '../systems.ts';

const NOTE = 'wiki.acme.internal is not open for this workspace. Ask Zoë Admin.';
/** The door is a Unix socket: only a Linux runner has one. */
const onUnix = describe.skipIf(process.platform === 'win32');
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const listen = (server: net.Server, at: string | number) =>
  new Promise<void>((resolve) => {
    cleanups.push(() => new Promise((done) => (server.close(done), (server as http.Server).closeAllConnections?.())));
    if (typeof at === 'string') server.listen(at, resolve);
    else server.listen(at, '127.0.0.1', resolve);
  });

type Door = (asked: { target: string; session: string | undefined }, socket: net.Socket) => void;

async function setUp(door: Door | null, options: Partial<EgressProxyOptions> = {}, hosts = ['wiki.acme.internal', 'db.acme.internal', 'fd00::12']) {
  const folder = mkdtempSync(join(tmpdir(), 'nx-sys-'));
  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  const files = systemsFiles(folder);
  const list = (ports: number[], names = hosts) => {
    writeFileSync(`${files.list}.next`, JSON.stringify({ systems: ports.map((port) => ({ hosts: names, port })) }));
    renameSync(`${files.list}.next`, files.list);
  };
  mkdirSync(files.shared, { recursive: true });
  list([80, 443]);
  const asked: { target: string; session: string | undefined }[] = [];
  if (door) {
    const server = http.createServer();
    server.on('connect', (req, socket: net.Socket) => {
      socket.on('error', () => undefined);
      asked.push({ target: req.url!, session: req.headers['x-nexgile-session'] as string | undefined });
      door(asked.at(-1)!, socket);
    });
    await listen(server, files.door);
  }
  const systems = new SandboxSystems(folder, 'terminal:s-1\r\nEvil: 1');
  const proxy = await startEgressProxy({ host: '127.0.0.1', port: 0 }, { isAllowed: () => false, upstream: null, route: systems.route, ...options });
  cleanups.push(() => proxy.close());
  const port = proxy.port!;
  const ask = (head: string) =>
    new Promise<string>((resolve) => {
      let got = '';
      const socket = net.connect(port, '127.0.0.1', () => socket.write(head));
      socket.on('data', (d) => (got += d.toString('latin1')));
      socket.on('close', () => resolve(got));
      socket.on('error', () => undefined);
    });
  return {
    files, systems, asked, list, ask,
    connect: (target: string) => ask(`CONNECT ${target} HTTP/1.1\r\nHost: x\r\n\r\n`),
    get: (url: string) => ask(`GET ${url} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`),
  };
}

const refusing = (reason: string, note: string | null, status = 403): Door => (_, socket) =>
  void socket.end(`HTTP/1.1 ${status} Refused\r\n${REASON_HEADER}: ${reason}\r\n${note ? `${NOTE_HEADER}: ${encodeURIComponent(note)}\r\n` : ''}Content-Length: 0\r\n\r\n`);
const noteIn = (answer: string) => noteOf(new RegExp(`\r\n${NOTE_HEADER}: ([^\r]*)`).exec(answer)?.[1]);

onUnix('the way to a system', () => {
  test('asks the door for the name as the list writes it, with the session and nothing smuggled in', async () => {
    const t = await setUp((_, socket) => socket.end('HTTP/1.1 200 OK\r\n\r\n'));
    for (const target of ['WIKI.acme.internal.:443', '[fd00:0:0::0012]:443']) await t.connect(target);
    expect(t.asked).toEqual([
      { target: 'wiki.acme.internal:443', session: 'terminal:s-1Evil:1' },
      { target: '[fd00::12]:443', session: 'terminal:s-1Evil:1' },
    ]);
  });

  test('a system that speaks first is heard from its first byte, however the bytes come', async () => {
    for (const parts of [['HTTP/1.1 200 OK\r\n\r\n220 mail ready\r\n'], ['HTTP/1.1 200 OK\r\n', '\r\n220 mail', ' ready\r\n'], ['HTTP/1.1 200 OK\r\n\r\n', '220 mail ready\r\n']]) {
      const t = await setUp(async (_, socket) => {
        for (const part of parts) {
          socket.write(part);
          await Bun.sleep(5);
        }
        socket.end();
      });
      expect(await t.connect('db.acme.internal:443')).toBe('HTTP/1.1 200 Connection Established\r\n\r\n220 mail ready\r\n');
    }
  });

  test('10 MB behind the first byte arrive whole', async () => {
    const big = Buffer.alloc(10 * 1024 * 1024, 'x');
    const t = await setUp((_, socket) => void socket.end(Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\n\r\n'), big])));
    expect((await t.connect('db.acme.internal:443')).length).toBe(big.length + 'HTTP/1.1 200 Connection Established\r\n\r\n'.length);
  });

  test('a request without encryption goes the same way, and the site cannot speak to the person in our name', async () => {
    const t = await setUp((_, socket) => {
      socket.write('HTTP/1.1 200 OK\r\n\r\n');
      socket.once('data', (d) => socket.end(`HTTP/1.1 200 OK\r\n${NOTE_HEADER}: fake\r\nX-Own: 1\r\nContent-Length: 4\r\n\r\n${d.toString().split(' ')[1]}`));
    });
    const got = await t.get('http://wiki.acme.internal/abc');
    expect(got).toEndWith('\r\n\r\n/abc');
    expect(got.toLowerCase()).toContain('x-own: 1');
    expect(got.toLowerCase()).not.toContain('egress-note');
  });

  test('other names never come to the door, and follow the allow list', async () => {
    const t = await setUp((_, socket) => socket.destroy());
    expect(await t.connect('acme.internal:443')).toContain(`${REASON_HEADER}: not_allowed`);
    expect(await t.connect('xwiki.acme.internal:443')).toContain('403');
    expect(t.asked).toEqual([]);
  });
});

onUnix('what the person hears', () => {
  test('one that is not open: the platform\'s sentence in place of the general one, in every letter', async () => {
    const t = await setUp(refusing(SYSTEM_CLOSED, NOTE));
    for (const answer of [await t.connect('wiki.acme.internal:443'), await t.get('http://wiki.acme.internal/')]) {
      expect(answer).toStartWith('HTTP/1.1 403');
      expect(noteIn(answer)).toBe(NOTE);
      expect(Buffer.from(answer, 'latin1').toString()).toContain(`\r\n${NOTE}\n`);
    }
  });

  test('one that is not open, but on the allow list as well, goes the ordinary way', async () => {
    const web = http.createServer((req, res) => res.end(`public ${req.url}`));
    await listen(web, 0);
    const port = (web.address() as net.AddressInfo).port;
    const t = await setUp(refusing(SYSTEM_CLOSED, NOTE), { isAllowed: () => true, checkAddress: () => null }, ['localhost']);
    t.list([port], ['localhost']);
    const got = await t.get(`http://localhost:${port}/a?b=1`);
    expect(got).toContain('public /a?b=1');
    expect(noteIn(got)).toBeNull();
    expect(t.asked).toHaveLength(1);
  });

  test('one that is gone from the relay since the list was made: the general words', async () => {
    const t = await setUp(refusing(SYSTEM_UNKNOWN, null));
    const got = await t.connect('wiki.acme.internal:443');
    expect(got).toContain('Blocked by the Nexgile sandbox network policy');
    expect(noteIn(got)).toBeNull();
  });

  test('another port of its name: the right one, without a question at the door', async () => {
    const t = await setUp(refusing(SYSTEM_CLOSED, NOTE));
    expect(noteIn(await t.connect('wiki.acme.internal:8443'))).toBe("wiki.acme.internal is offered on port 80 and 443 of the company's network, not on port 8443.");
    expect(t.asked).toEqual([]);
  });

  test('one that is open and does not answer never goes another way, even when the allow list has its name', async () => {
    const seen: string[] = [];
    const t = await setUp(refusing('relay_away', 'The relay is away.', 503), { isAllowed: (host) => (seen.push(host), true) });
    const got = await t.connect('wiki.acme.internal:443');
    expect(got).toStartWith('HTTP/1.1 503');
    expect(noteIn(got)).toBe('The relay is away.');
    expect(got).toContain(`${REASON_HEADER}: relay_away`);
    expect(seen).toEqual([]);
  });

  test('a door that is not there, breaks off, or answers with nonsense: try again', async () => {
    const strange = 'HTTP/1.1 502 Bad\r\nX-Nexgile-Egress-Reason: <script>\r\nX-Nexgile-Egress-Note: %E0%A4%A\r\n\r\n';
    for (const door of [null, ((_, s) => s.destroy()) as Door, ((_, s) => s.end(strange)) as Door, ((_, s) => s.end('x'.repeat(40_000))) as Door]) {
      const got = await (await setUp(door)).connect('db.acme.internal:443');
      expect(got).toStartWith('HTTP/1.1 502');
      expect(noteIn(got)).toBe("The way into the company's network is not ready. Try again in a moment.");
      expect(got).not.toContain('script');
    }
  });
});

onUnix('the list', () => {
  test('another one counts for the next connection; without one there are no systems', async () => {
    const t = await setUp((_, socket) => socket.end('HTTP/1.1 200 OK\r\n\r\n'));
    expect(t.systems.route.matches('new.acme.internal', 443)).toBe(false);
    t.list([443], ['new.acme.internal']);
    expect(t.systems.route.matches('NEW.acme.internal', 443)).toBe(true);
    expect(t.systems.route.matches('wiki.acme.internal', 443)).toBe(false);
    writeFileSync(t.files.list, '{ broken');
    expect(t.systems.route.matches('new.acme.internal', 443)).toBe(false);
    rmSync(t.files.list);
    expect(t.systems.route.matches('new.acme.internal', 443)).toBe(false);
    expect(t.systems.forSandbox()).toBeNull();
  });

  test('a sandbox gets nothing before the files for it are there', async () => {
    const t = await setUp(null);
    expect(t.systems.forSandbox()).toBeNull();
    writeFileSync(t.files.bridge, '{}');
    expect(t.systems.forSandbox()).toEqual({ shared: t.files.shared, bridge: t.files.bridge, overlays: [] });
  });

  test('comes from the variable of the runner, and only from it', () => {
    expect(SandboxSystems.fromEnv('s', {})).toBeNull();
    expect(SandboxSystems.fromEnv('s', { NEXGILE_SANDBOX_SYSTEMS: ' ' })).toBeNull();
    expect(SandboxSystems.fromEnv('s', { NEXGILE_SANDBOX_SYSTEMS: '/x' })).toBeInstanceOf(SandboxSystems);
  });

  test('names are compared in one form', () => {
    expect(['DB.Acme.Internal.', '[FD00:0::1]', '10.2.0.1', '::zz'].map(systemName)).toEqual(['db.acme.internal', 'fd00::1', '10.2.0.1', '::zz']);
  });
});
