/**
 * A local stand-in for GitHub's API and raw.githubusercontent.com, for the marketplace
 * preview and install tests (SKL-02/03). Repositories are file maps; a commit sha is
 * derived from the content, so changing a file makes a new commit, and folder tree shas
 * change exactly when something under the folder changes.
 */
import { createHash } from 'crypto';
import { createServer, type Server } from 'http';
import type { AddressInfo } from 'net';
import { GITHUB_API_URL_ENV, GITHUB_RAW_URL_ENV } from '../catalogs.ts';

export type FakeRepos = Record<string, Record<string, string | Buffer>>;

export interface FakeGitHub {
  url: string;
  repos: FakeRepos;
  rateLimited: boolean;
  /** Answers 401 to a request with a token, as GitHub does for a wrong one */
  tokenRefused?: boolean;
  requests: Array<{ path: string; authorization?: string }>;
  /** Corrupt the bytes served for this repo path (blob sha check) */
  tamper: Set<string>;
  /** Branches and tags a repo has (`owner/repo` → names); without an entry every ref resolves */
  refs: Record<string, string[]>;
  close(): Promise<void>;
  useEnv(): void;
}

function sha1(text: string | Buffer): string {
  return createHash('sha1').update(text).digest('hex');
}

function blobSha(content: Buffer): string {
  return createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
}

function commitOf(files: Record<string, string | Buffer>): string {
  return sha1(Object.keys(files).sort().map(p => `${p}\0${blobSha(Buffer.from(files[p]!))}`).join('\n'));
}

function treeOf(files: Record<string, string | Buffer>, dir: string): string {
  const prefix = dir ? `${dir}/` : '';
  return sha1(`tree:${Object.keys(files).filter(p => p.startsWith(prefix)).sort().map(p => `${p}\0${blobSha(Buffer.from(files[p]!))}`).join('\n')}`);
}

export async function startFakeGitHub(repos: FakeRepos): Promise<FakeGitHub> {
  const state: FakeGitHub = {
    url: '',
    repos,
    rateLimited: false,
    requests: [],
    tamper: new Set(),
    refs: {},
    close: async () => {},
    useEnv: () => {
      process.env[GITHUB_API_URL_ENV] = `${state.url}/api`;
      process.env[GITHUB_RAW_URL_ENV] = `${state.url}/raw`;
    },
  };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    state.requests.push({ path: url.pathname + url.search, authorization: req.headers.authorization });
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close', ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname.startsWith('/api/') && state.tokenRefused && req.headers.authorization) {
      return json(401, { message: 'Bad credentials' });
    }
    if (url.pathname.startsWith('/api/') && state.rateLimited) {
      return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1900000000' });
    }
    let m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/commits\/([^/]+)$/);
    if (m) {
      const files = state.repos[`${m[1]}/${m[2]}`];
      const refs = state.refs[`${m[1]}/${m[2]}`];
      const ref = decodeURIComponent(m[3]!);
      if (refs && ref !== 'HEAD' && !/^[0-9a-f]{40}$/.test(ref) && !refs.includes(ref)) return json(422, { message: `No commit found for SHA: ${ref}` });
      return files ? json(200, { sha: commitOf(files) }) : json(404, { message: 'Not Found' });
    }
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/git\/commits\/([^/]+)$/);
    if (m) {
      const files = state.repos[`${m[1]}/${m[2]}`];
      return files ? json(200, { sha: m[3], tree: { sha: treeOf(files, '') } }) : json(404, { message: 'Not Found' });
    }
    m = url.pathname.match(/^\/api\/repos\/([^/]+)\/([^/]+)\/contents\/?(.*)$/);
    if (m) {
      const files = state.repos[`${m[1]}/${m[2]}`];
      if (!files) return json(404, { message: 'Not Found' });
      const dir = decodeURIComponent(m[3] ?? '').replace(/\/+$/, '');
      const prefix = dir ? `${dir}/` : '';
      const entries = new Map<string, unknown>();
      for (const [path, content] of Object.entries(files)) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const [name, ...more] = rest.split('/');
        if (more.length === 0) {
          const buffer = Buffer.from(content);
          entries.set(name!, { name, path, type: 'file', size: buffer.length, sha: blobSha(buffer) });
        } else if (!entries.has(name!)) {
          entries.set(name!, { name, path: `${prefix}${name}`, type: 'dir', size: 0, sha: treeOf(files, `${prefix}${name}`) });
        }
      }
      if (entries.size === 0) return json(404, { message: 'Not Found' });
      return json(200, [...entries.values()]);
    }
    m = url.pathname.match(/^\/raw\/([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/);
    if (m) {
      const path = decodeURIComponent(m[4]!);
      const content = state.repos[`${m[1]}/${m[2]}`]?.[path];
      if (content === undefined) {
        res.writeHead(404, { Connection: 'close' });
        return res.end('404: Not Found');
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', Connection: 'close' });
      return res.end(state.tamper.has(`${m[1]}/${m[2]}/${path}`) ? Buffer.concat([Buffer.from(content), Buffer.from('!')]) : Buffer.from(content));
    }
    json(404, { message: 'Not Found' });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  state.close = () => new Promise<void>(resolve => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
  return state;
}
