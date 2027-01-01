import { afterEach, expect, it } from 'bun:test';
import { createWebFetchTool, isPrivateIp } from './web-fetch';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
it('retains a 404 as an error with recovery guidance, then accepts a valid source', async () => {
  let requests = 0;
  globalThis.fetch = (async () => {
    requests++;
    return requests === 1 ? new Response('', { status: 404, statusText: 'Not Found' })
      : new Response('verified source text', { headers: { 'content-type': 'text/plain' } });
  }) as typeof fetch;
  const tool = createWebFetchTool(() => null);
  // A public numeric host avoids DNS network requests; HTTP is fully mocked.
  const run = (url: string) => tool.execute('test', { url }, undefined, undefined, undefined as any);
  const missing = await run('https://8.8.8.8/missing');
  expect(missing.isError).toBe(true);
  expect(JSON.stringify(missing.content)).toContain('Do not cite it as retrieved evidence');
  const found = await run('https://8.8.8.8/verified');
  expect(found.isError).not.toBe(true);
  expect(JSON.stringify(found.content)).toContain('verified source text');
  expect(requests).toBe(2);
});

it('says where a page leads that is another site, and asks nothing inside: not this machine, not its network, not where a cloud gives a machine its keys', async () => {
  const asked: string[] = [];
  let next = '';
  globalThis.fetch = (async (to: string, init?: RequestInit) => {
    asked.push(String(to));
    expect(init?.redirect).toBe('manual');
    return String(to).startsWith('https://8.8.8.8/') ? new Response(null, { status: 302, headers: { location: next } }) : new Response('what stands there', { headers: { 'content-type': 'text/plain' } });
  }) as typeof fetch;
  const run = () => createWebFetchTool(() => null).execute('test', { url: 'https://8.8.8.8/start' }, undefined, undefined, undefined as any);
  for (next of ['http://127.0.0.1:4100/api', 'http://2130706433/', 'http://10.0.0.5/', 'http://169.254.169.254/latest/meta-data/', 'http://168.63.129.16/machine/?comp=goalstate', 'http://[::1]/', 'file:///etc/passwd']) {
    asked.length = 0;
    const answer = await run();
    expect(answer.isError, next).toBe(true);
    expect(JSON.stringify(answer.content), next).not.toContain('what stands there');
    expect(asked, next).toEqual(['https://8.8.8.8/start']);
  }
  // Another site: the yes and the rules of the chat were about the first one
  for (next of ['https://1.1.1.1/there?a=1', 'https://8.8.8.8:8443/there', '//1.1.1.1/there']) {
    asked.length = 0;
    const answer = await run();
    expect(answer.isError, next).not.toBe(true);
    expect(JSON.stringify(answer.content), next).toContain(new URL(next, 'https://8.8.8.8/start').href);
    expect(JSON.stringify(answer.content), next).not.toContain('what stands there');
    expect(asked, next).toEqual(['https://8.8.8.8/start']);
  }
});

it('follows a page on its own site: to another path, to its certificate, and with www or without', async () => {
  const pages: Record<string, string> = { 'http://8.8.8.8/a': 'https://8.8.8.8/b', 'https://8.8.8.8/b': '/c' };
  globalThis.fetch = (async (to: string) => (pages[to] ? new Response(null, { status: 301, headers: { location: pages[to] } }) : new Response(`this is ${to}`, { headers: { 'content-type': 'text/plain' } }))) as typeof fetch;
  const answer = await createWebFetchTool(() => null).execute('test', { url: 'http://8.8.8.8/a' }, undefined, undefined, undefined as any);
  expect(JSON.stringify(answer.content)).toContain('this is https://8.8.8.8/c');
});

it('knows an inner address in each of its forms, and lets public ones be', () => {
  for (const address of ['127.0.0.1', '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.255', '168.63.129.16', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.192', '192.168.1.1', '198.19.0.1', '224.0.0.1',
    '255.255.255.255', '::', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::FFFF:10.0.0.1', '::ffff:0:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', 'fc00::1', 'fd20:ce::254', 'fe80::1', 'fe80::1%eth0', 'febf::1', 'fec0::1', 'ff02::1', '', 'not an address'])
    expect(isPrivateIp(address), address).toBe(true);
  for (const address of ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '168.63.129.15', '168.63.129.17', '172.15.0.1', '172.32.0.1', '192.0.1.1', '198.20.0.1', '::ffff:8.8.8.8', '2606:4700::1111', '2001:4860:4860::8888'])
    expect(isPrivateIp(address), address).toBe(false);
});
