import { afterAll, describe, expect, it } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// bunfig.toml loads the interceptor into every program that starts in the repository's folder, the service of the sealed boxes too (SBX-1, #2072).
// That one asks Docker at its socket, and Bun refuses a request that has a socket and a proxy.
describe('a request that has chosen its way', () => {
  const folder = mkdtempSync(join(tmpdir(), 'own-way-'));
  const socket = join(folder, 'engine.sock');
  const engine = Bun.serve({ unix: socket, fetch: () => new Response('the socket') });
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('the server') });
  const proxy = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('the proxy') });
  afterAll(async () => {
    await Promise.all([engine, server, proxy].map((one) => one.stop(true)));
    rmSync(folder, { recursive: true, force: true });
  });

  it('keeps it, and every other request goes through the proxy of the environment', async () => {
    const at = `http://127.0.0.1:${server.port}/`;
    const program = `
      const say = (init) => fetch(${JSON.stringify(at)}, init).then((r) => r.text(), (error) => String(error));
      console.log(JSON.stringify([await say(), await say({ method: 'POST' }), await say({ proxy: false }), await say({ unix: ${JSON.stringify(socket)}, proxy: false })]));`;
    const way = `http://127.0.0.1:${proxy.port}`;
    // The variables of a proxy are read once, when a program starts
    const child = Bun.spawn(['bun', '--no-env-file', '--preload', join(import.meta.dir, '../unified-network-interceptor.ts'), '-e', program], {
      cwd: folder,
      env: { PATH: process.env.PATH, HOME: folder, HTTP_PROXY: way, http_proxy: way, HTTPS_PROXY: way, https_proxy: way },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [said, wrong] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect(wrong).toBe('');
    expect(JSON.parse(said)).toEqual(['the proxy', 'the proxy', 'the server', 'the socket']);
  });
});
