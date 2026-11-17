import { afterEach, expect, it } from 'bun:test';
import { createWebFetchTool } from './web-fetch';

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
