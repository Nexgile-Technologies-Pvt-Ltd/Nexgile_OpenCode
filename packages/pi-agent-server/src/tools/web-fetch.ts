import { Type } from 'typebox';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { ToolDefinition } from '@earendil-works/pi-coding-agent';
import TurndownService from 'turndown';
import { parse as parseHtml } from 'node-html-parser';
import { join } from 'node:path';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { randomUUID } from 'node:crypto';
import { isFileClosedToTools, makeProjectFolder, writeProjectFile } from '../../../shared/src/agent/core/project-files.ts';
import { isOwnContainer } from '../../../shared/src/sandbox/settings.ts';
import { networkProblemText, onClosedCloudPort, refusedByNetworkRules } from '../../../shared/src/utils/network-refusal.ts';

const schema = Type.Object({
  url: Type.String({ description: 'URL to fetch' }),
  prompt: Type.Optional(
    Type.String({
      description:
        'Context hint included in the output prefix (e.g. "find the pricing table"). The full page content is always returned — use this to annotate what you were looking for.',
    }),
  ),
});

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
});

const NOISE_ELEMENTS = ['script', 'style', 'nav', 'footer', 'header', 'aside', 'noscript', 'iframe', 'svg'];
turndown.remove(NOISE_ELEMENTS);

const MAX_DOWNLOAD_SIZE = 50 * 1024 * 1024; // 50MB
const MAX_TEXT_LENGTH = 50_000;

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/svg+xml': '.svg',
};

// ============================================================
// SSRF protection
// ============================================================

/** This machine, the networks inside of a house, and where a machine in a cloud asks for its own keys. */
const PRIVATE_V4 = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '168.63.129.16/32', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4',
];
const PRIVATE_V6 = ['::/96', '::ffff:0:0:0/96', '64:ff9b::/96', '64:ff9b:1::/48', '100::/64', '2002::/16', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8'];
const PRIVATE = new BlockList();
for (const [family, nets] of [['ipv4', PRIVATE_V4], ['ipv6', PRIVATE_V6]] as const)
  for (const net of nets) PRIVATE.addSubnet(net.split('/')[0]!, Number(net.split('/')[1]), family);

export function isPrivateIp(ip: string): boolean {
  // An IPv4 address in the clothes of an IPv6 one (`::ffff:127.0.0.1`) is judged as what it is
  const plain = ip.replace(/%.*$/, '').replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  const family = isIP(plain);
  return family === 0 || PRIVATE.check(plain, family === 4 ? 'ipv4' : 'ipv6');
}

/** Every request of a cloud workspace goes to its gateway, which the runner names as the proxy. */
const goesThroughTheGateway = (): boolean => isOwnContainer() && Boolean(process.env.HTTPS_PROXY && process.env.HTTP_PROXY);

/** What the agent reads where the gateway of its workspace let nothing through; null for any other failure. */
function gatewayProblem(said: string, url: string): string | null {
  if (!goesThroughTheGateway()) return null;
  if (!refusedByNetworkRules(said) || onClosedCloudPort(url)) return networkProblemText(said, url);
  return `This workspace may not reach ${new URL(url).hostname}: the organisation does not allow that address. An owner or admin can allow it in Settings > Network access; `
    + 'the workspace has to be stopped and started after that. A command such as curl does not reach it either, so go on without this page and say so.';
}

/**
 * Validate URL before fetching — blocks non-HTTP schemes and private/reserved IPs.
 *
 * Always resolves through dns.lookup() (getaddrinfo) to get the canonical IP form,
 * which normalizes IPv6 (0:0:0:0:0:0:0:1 → ::1) and platform-specific IPv4 forms
 * (octal 0177.0.0.1, hex 0x7f.0.0.1 → 127.0.0.1). This avoids regex-bypass attacks
 * using non-standard IP representations.
 *
 * Note: there is an inherent TOCTOU gap between this DNS check and the subsequent
 * fetch(). This is defense-in-depth, not a complete SSRF mitigation.
 *
 * A cloud workspace may stand in a network that knows no name of the internet (an
 * internal network of Docker): its gateway looks the name up, lets through only what
 * the organisation allows, and refuses an inner address itself. So a name that is not
 * known here is left to the gateway there. Until then no page could be read at all.
 */
async function validateUrl(url: string): Promise<void> {
  const parsed = new URL(url);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked: unsupported protocol "${parsed.protocol}"`);
  }

  const hostname = parsed.hostname;

  // Resolve to canonical IP — works for both hostnames and IP literals.
  try {
    const addresses = await lookup(hostname, { all: true });
    if (addresses.some(({ address }) => isPrivateIp(address))) {
      throw new Error('Blocked: resolves to private/reserved IP address');
    }
  } catch (err: any) {
    if ((err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') && goesThroughTheGateway()) return;
    if (err.code === 'ENOTFOUND') {
      throw new Error(`Blocked: hostname "${hostname}" could not be resolved`);
    }
    throw err;
  }
}

// ============================================================
// Streaming size-limited reader
// ============================================================

/**
 * Read the full response body while enforcing a byte-size limit.
 * Unlike checking Content-Length (which can be absent or lie),
 * this actually caps how many bytes we buffer.
 */
async function readResponseBytes(response: Response, maxSize: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) {
    // Fallback for runtimes without streaming body
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxSize) {
      throw new Error(`Response exceeded ${Math.round(maxSize / 1024 / 1024)}MB limit`);
    }
    return Buffer.from(ab);
  }

  const chunks: Uint8Array[] = [];
  let totalSize = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalSize += value.byteLength;
      if (totalSize > maxSize) {
        throw new Error(`Response exceeded ${Math.round(maxSize / 1024 / 1024)}MB limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalSize);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return Buffer.from(combined.buffer, combined.byteOffset, combined.byteLength);
}

/**
 * Read the full response body as text while enforcing a byte-size limit.
 */
async function readResponseText(response: Response, maxSize: number): Promise<string> {
  const buffer = await readResponseBytes(response, maxSize);
  return buffer.toString('utf-8');
}

// ============================================================
// Helpers
// ============================================================

function result(text: string, isError = false): AgentToolResult<Record<string, never>> {
  return {
    content: [{ type: 'text', text }],
    details: {},
    // Pi >=0.99: an error result for the model and the UI, without throwing.
    ...(isError ? { isError: true } : {}),
  };
}

function truncate(text: string, maxLen: number = MAX_TEXT_LENGTH): string {
  return text.length > maxLen
    ? text.slice(0, maxLen) + '\n\n[Content truncated]'
    : text;
}

// ============================================================
// Content-type handlers
// ============================================================

function ensurePdfjsPolyfills(): void {
  // pdfjs-dist uses browser-only APIs at module scope (e.g. `const SCALE_MATRIX = new DOMMatrix()`).
  // Provide minimal stubs so it can load in Node.js — only text extraction is used, not rendering.
  if (typeof globalThis.DOMMatrix === 'undefined') {
    (globalThis as any).DOMMatrix = class DOMMatrix {
      a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
      m11 = 1; m12 = 0; m13 = 0; m14 = 0;
      m21 = 0; m22 = 1; m23 = 0; m24 = 0;
      m31 = 0; m32 = 0; m33 = 1; m34 = 0;
      m41 = 0; m42 = 0; m43 = 0; m44 = 1;
      is2D = true;
      constructor(init?: any) {
        if (Array.isArray(init) && init.length >= 6) {
          this.a = init[0]; this.b = init[1]; this.c = init[2];
          this.d = init[3]; this.e = init[4]; this.f = init[5];
        }
      }
      multiply() { return new (globalThis as any).DOMMatrix(); }
      preMultiplySelf() { return this; }
      invertSelf() { return this; }
      translate() { return new (globalThis as any).DOMMatrix(); }
      scale() { return new (globalThis as any).DOMMatrix(); }
      transformPoint(p: any) { return p || { x: 0, y: 0 }; }
      static fromMatrix() { return new (globalThis as any).DOMMatrix(); }
    };
  }
  if (typeof globalThis.Path2D === 'undefined') {
    (globalThis as any).Path2D = class Path2D {
      addPath() {}
    };
  }
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  ensurePdfjsPolyfills();
  // Pre-load worker on the main thread so pdfjs-dist doesn't try to resolve
  // pdf.worker.mjs from disk (fails when externalized via bun build).
  if (!(globalThis as any).pdfjsWorker) {
    (globalThis as any).pdfjsWorker = await import('pdfjs-dist/build/pdf.worker.mjs');
  }
  const pdfjs = await import('pdfjs-dist/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useWorkerFetch: false, isEvalSupported: false, useSystemFonts: true }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const text = content.items
      .filter((item: any) => 'str' in item)
      .map((item: any) => item.str)
      .join(' ');
    if (text.trim()) pages.push(`--- Page ${i} ---\n${text}`);
  }
  return pages.join('\n\n');
}

async function handlePdf(
  buffer: Buffer,
  url: string,
  saveBinary: (buffer: Buffer, url: string, ext: string) => Promise<string>,
): Promise<AgentToolResult<{ isError?: boolean }>> {
  let savedPath: string;
  try {
    savedPath = await saveBinary(buffer, url, '.pdf');
  } catch {
    savedPath = '(failed to save)';
  }

  try {
    const text = await extractPdfText(buffer);
    if (!text.trim()) {
      return result(
        `PDF from ${url} (saved to ${savedPath})\n\nNo extractable text (likely scanned/image-based).`,
      );
    }
    return result(`PDF content from ${url} (saved to ${savedPath}):\n\n${truncate(text)}`);
  } catch (err) {
    return result(
      `PDF from ${url} (saved to ${savedPath})\n\nFailed to extract text: ${err instanceof Error ? err.message : String(err)}`,
      true,
    );
  }
}

async function handleImage(
  buffer: Buffer,
  url: string,
  contentType: string,
  saveBinary: (buffer: Buffer, url: string, ext: string) => Promise<string>,
): Promise<AgentToolResult<{ isError?: boolean }>> {
  const ext = MIME_TO_EXT[contentType] || '.bin';
  const savedPath = await saveBinary(buffer, url, ext);
  const sizeKb = Math.round(buffer.length / 1024);

  return result(
    `Image downloaded from ${url}\nType: ${contentType}, Size: ${sizeKb}KB\n` +
      `Saved to: ${savedPath}\n\nUse the Read tool to view this image.`,
  );
}

function handleHtml(
  html: string,
  url: string,
  prompt: string | undefined,
): AgentToolResult<{ isError?: boolean }> {
  const root = parseHtml(html);
  // Strip noise elements from the DOM before selecting mainContent.
  root
    .querySelectorAll(NOISE_ELEMENTS.join(', '))
    .forEach((el) => el.remove());

  const mainContent =
    root.querySelector('main, article, [role="main"], .content, #content') ||
    root.querySelector('body') ||
    root;

  const markdown = turndown.turndown(mainContent.innerHTML);

  const prefix = prompt
    ? `Content from ${url} (asked: "${prompt}"):\n\n`
    : `Content from ${url}:\n\n`;

  return result(prefix + truncate(markdown));
}

function handleJson(
  raw: string,
  url: string,
): AgentToolResult<{ isError?: boolean }> {
  let formatted: string;
  try {
    formatted = JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    formatted = raw;
  }
  return result(`JSON from ${url}:\n\n${truncate(formatted)}`);
}

function handleText(
  raw: string,
  url: string,
): AgentToolResult<{ isError?: boolean }> {
  return result(`Content from ${url}:\n\n${truncate(raw)}`);
}

// ============================================================
// Factory
// ============================================================

/** How many times a page may lead on to another address, as for a browser. */
const MAX_REDIRECTS = 20;

/** One site, however it is written: with `www.` or without, and the same one with a certificate. */
const siteOf = (url: URL): string => `${url.hostname.replace(/^www\./, '')}:${url.protocol === 'http:' && !url.port ? 443 : url.port || 443}`;

/**
 * Follows a page from address to address and looks at each one before it is asked, so that no page leads to this machine, into the network around it, or to an address that
 * the rules of this chat refuse. A page that leads to another site is not followed: the yes, and the rules, were about the site that was asked for.
 */
async function fetchStepByStep(url: string, init: RequestInit, refused: ((url: URL) => string | undefined) | null): Promise<Response | { elsewhere: string }> {
  let at = url;
  for (let steps = 0; steps <= MAX_REDIRECTS; steps++) {
    const response = await fetch(at, { ...init, redirect: 'manual' });
    const to = [301, 302, 303, 307, 308].includes(response.status) ? response.headers.get('location') : null;
    if (to === null) return response;
    await response.body?.cancel();
    at = new URL(to, at).href;
    await validateUrl(at);
    const why = refused?.(new URL(at));
    if (why) throw new Error(why);
    if (siteOf(new URL(at)) !== siteOf(new URL(url))) return { elsewhere: at };
  }
  throw new Error('it leads from address to address without an end');
}

/** `refusedAddress` (CTL-6): why a set of rules lets no page lead to an address; null while no set says anything of addresses. */
export function createWebFetchTool(
  getSessionPath: () => string | null,
  refusedAddress: () => ((url: URL) => string | undefined) | null = () => null,
): ToolDefinition<typeof schema> {
  async function saveBinary(buffer: Buffer, url: string, ext: string): Promise<string> {
    const sessionPath = getSessionPath();
    if (!sessionPath) throw new Error('No active session — cannot save file to disk');
    const dir = join(sessionPath, 'long_responses');
    makeProjectFolder(dir, isFileClosedToTools);
    let urlName = '';
    try { urlName = new URL(url).pathname.split('/').pop() || ''; } catch { /* malformed URL */ }
    const safe =
      urlName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 40) || 'download';
    const file = `${randomUUID()}_${safe}${ext}`;
    const abs = join(dir, file);
    writeProjectFile(abs, buffer, isFileClosedToTools);
    return abs;
  }

  return {
    name: 'web_fetch',
    label: 'Web Fetch',
    description:
      'Fetch a URL and extract its content. Handles HTML (→ markdown), PDF (→ extracted text), images (→ saved to disk), JSON (→ pretty-printed), and plain text.',
    promptSnippet:
      'Use web_fetch to retrieve and extract content from a URL. Supports HTML (converted to markdown), PDF (text extraction), images (saved to disk), JSON (pretty-printed), and plain text. Pass url (required) and optional prompt to focus extraction.',
    parameters: schema,
    async execute(toolCallId, params) {
      const { url, prompt } = params;

      // SSRF protection: block non-HTTP schemes and private/reserved IPs
      try {
        await validateUrl(url);
      } catch (err) {
        return result(
          `Refused to fetch ${url}: ${err instanceof Error ? err.message : String(err)}`,
          true,
        );
      }

      let response: Response;
      try {
        const init: RequestInit = {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; CraftAgent/1.0)',
            Accept:
              'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
          signal: AbortSignal.timeout(30_000),
        };
        const answer = await fetchStepByStep(url, init, refusedAddress());
        if ('elsewhere' in answer) return result(`${url} leads to another site: ${answer.elsewhere}\nNothing of it was read. Fetch that address if you need it.`);
        response = answer;
        // `http:` has an answer of the gateway's own, `https:` ends before the page
        const refusal = response.headers.has('x-nexgile-egress-reason') ? gatewayProblem(`Proxy refused to open a tunnel: ${response.status}`, url) : null;
        if (refusal) return result(`Failed to fetch ${url}: ${refusal}`, true);
      } catch (err) {
        const said = err instanceof Error ? err.message : String(err);
        return result(
          `Failed to fetch ${url}: ${gatewayProblem(said, url) ?? said}`,
          true,
        );
      }

      if (!response.ok) {
        return result(
          `Failed to fetch ${url}: HTTP ${response.status} ${response.statusText}${response.status === 404 ? '\nThis URL is unavailable. Do not cite it as retrieved evidence or retry it unchanged. Verify the repository branch and file path from an available index, use local source or a known official documentation URL, or report the evidence gap.' : ''}`,
          true,
        );
      }

      // Use the final URL after redirects for all output messages
      const finalUrl = response.url || url;

      const contentType = (response.headers.get('content-type') || '')
        .toLowerCase()
        .split(';')[0]
        .trim();

      // Binary content types — stream with size limit
      if (contentType === 'application/pdf') {
        const buffer = await readResponseBytes(response, MAX_DOWNLOAD_SIZE);
        return handlePdf(buffer, finalUrl, saveBinary);
      }

      if (contentType.startsWith('image/')) {
        const buffer = await readResponseBytes(response, MAX_DOWNLOAD_SIZE);
        return handleImage(buffer, finalUrl, contentType, saveBinary);
      }

      // Text content types — stream with size limit then decode
      const text = await readResponseText(response, MAX_DOWNLOAD_SIZE);

      if (contentType.includes('html')) {
        return handleHtml(text, finalUrl, prompt);
      }

      if (
        contentType === 'application/json' ||
        contentType.endsWith('+json')
      ) {
        return handleJson(text, finalUrl);
      }

      return handleText(text, finalUrl);
    },
  };
}
