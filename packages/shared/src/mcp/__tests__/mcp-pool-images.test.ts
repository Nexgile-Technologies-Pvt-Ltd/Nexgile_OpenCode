/**
 * Image results of MCP tools (KB-1): the pool passes a result's images on with it, within the types and sizes a model
 * takes, and `mcpResultImagesFor` gives them to a model that sees images and a line instead to one that does not.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createSourceProxyServers } from '../../agent/claude-agent/source-proxy-servers.ts';
import { routeToolCall } from '../../agent/pi-agent/tool-calls.ts';
import type { PiAgent } from '../../agent/pi-agent.ts';
import { MCP_RESULT_IMAGES_MAX, MCP_TEXT_ONLY_IMAGE, McpClientPool, mcpResultImagesFor, type McpToolResult } from '../mcp-pool.ts';
import { proxyToolName } from '../proxy-tool-name.ts';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('McpClientPool image results', () => {
  let session: string;
  let pool: McpClientPool;
  const tool = (name: string) => proxyToolName('specs', name);

  beforeAll(async () => {
    session = mkdtempSync(join(tmpdir(), 'mcp-pool-images-'));
    pool = new McpClientPool({ sessionPath: session });
    await pool.connect('specs', { type: 'stdio', command: 'node', args: [join(FIXTURES, 'mcp-server-images.mjs')] });
  }, 20_000);

  afterAll(async () => {
    await pool.disconnectAll();
    rmSync(session, { recursive: true, force: true });
  });

  test('a PNG comes back with the text, and is also saved to the downloads and named there', async () => {
    const r = await pool.callTool(tool('picture'), {});
    expect(r.isError).toBe(false);
    expect(r.images).toEqual([{ data: PNG, mimeType: 'image/png' }]);
    expect(r.content).toContain('checkout.png (image/png, 1 × 1 pixels).');
    expect(readdirSync(join(session, 'downloads')).length).toBeGreaterThan(0);
  });

  test('only PNG, JPEG, GIF and WebP up to 5 MB of base64 are passed on, at most four of a result', async () => {
    const r = await pool.callTool(tool('many'), {});
    expect(r.images).toHaveLength(MCP_RESULT_IMAGES_MAX);
    expect(r.images!.map((i) => i.mimeType)).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
    expect(r.images!.every((i) => i.data === PNG)).toBe(true);
  });

  test("Claude's source proxy hands the image to a model that sees images, and only the line to one that does not", async () => {
    const callThrough = async (seesImages: boolean, name: string) => {
      const server = createSourceProxyServers(pool, { seesImages: () => seesImages }).specs!;
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.instance.connect(serverTransport);
      const client = new Client({ name: 'test', version: '1.0.0' });
      await client.connect(clientTransport);
      try {
        return (await client.callTool({ name, arguments: { _intent: 'Look at the checkout screen' } })) as { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; isError?: boolean };
      } finally {
        await client.close();
      }
    };
    const sees = await callThrough(true, 'picture');
    expect(sees.content.map((b) => b.type)).toEqual(['text', 'image']);
    expect(sees.content[1]).toEqual({ type: 'image', data: PNG, mimeType: 'image/png' });
    const blind = await callThrough(false, 'picture');
    expect(blind.content.map((b) => b.type)).toEqual(['text']);
    expect(blind.content[0]!.text).toContain(MCP_TEXT_ONLY_IMAGE);
    const broken = await callThrough(true, 'broken');
    expect(broken.isError).toBe(true);
    expect(broken.content.map((b) => b.type)).toEqual(['text']);
  });

  test("Pi's tool routing passes the images on with the result for a model that sees images, and the line otherwise", async () => {
    const agentOf = (seesImages: boolean) => ({ mcpPool: pool, modelSeesImages: () => seesImages }) as unknown as PiAgent;
    const sees = await routeToolCall.call(agentOf(true), tool('picture'), {}, 'Look at it');
    expect(sees).toMatchObject({ isError: false, images: [{ data: PNG, mimeType: 'image/png' }] });
    const blind = await routeToolCall.call(agentOf(false), tool('picture'), {}, 'Look at it');
    expect(blind.images).toBeUndefined();
    expect(blind.content).toContain(MCP_TEXT_ONLY_IMAGE);
    const broken = await routeToolCall.call(agentOf(true), tool('broken'), {}, 'Look at it');
    expect(broken).toMatchObject({ isError: true });
    expect(broken.images).toBeUndefined();
  });

  test('an error result and an answer-only call carry no image; a sound is never one', async () => {
    const broken = await pool.callTool(tool('broken'), {});
    expect(broken.isError).toBe(true);
    expect(broken.images).toBeUndefined();
    expect((await pool.callTool(tool('picture'), {}, { answerOnly: true })).images).toBeUndefined();
    expect((await pool.callTool(tool('audio'), {})).images).toBeUndefined();
  });
});

describe('mcpResultImagesFor', () => {
  const withImage: McpToolResult = { content: 'checkout.png', isError: false, images: [{ data: PNG, mimeType: 'image/png' }] };

  test('a model that sees images gets them, the text unchanged', () => {
    expect(mcpResultImagesFor(withImage, true)).toEqual({ content: 'checkout.png', images: withImage.images! });
  });

  test('a model that does not gets the text and a line that the image was not shown', () => {
    const out = mcpResultImagesFor(withImage, false);
    expect(out.images).toEqual([]);
    expect(out.content).toBe(`checkout.png\n\n${MCP_TEXT_ONLY_IMAGE}`);
  });

  test('a result without images, or an error, is left as it is', () => {
    expect(mcpResultImagesFor({ content: 'text only', isError: false }, false)).toEqual({ content: 'text only', images: [] });
    expect(mcpResultImagesFor({ content: 'text only', isError: false, images: [] }, false)).toEqual({ content: 'text only', images: [] });
    expect(mcpResultImagesFor({ ...withImage, isError: true }, true)).toEqual({ content: 'checkout.png', images: [] });
  });
});
