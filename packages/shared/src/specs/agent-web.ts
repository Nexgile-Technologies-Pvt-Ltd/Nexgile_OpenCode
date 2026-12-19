/**
 * AGT-8: the Specs agent searches the web with the browser of its agent workspace (ADR 0017: decision D12's option (c)
 * for the Specs agent only, on by default; an organisation's owner or admin turns it off).
 *
 * platform-api's Specs MCP tools `search_web` and `read_web_page` (an Ask the agent turn's own, while the organisation
 * allows it and the kill switch `specs.agent_web_search` is on) call the project's agent runner:
 *
 * - `specs:agentWebOpen(workspaceId, SpecAgentWebOpenRequest)` → `SpecAgentWebPage`. The runner opens the address in a
 *   Chromium of its own (no saved sign-in, no cookie kept, downloads refused), whose every request goes through the
 *   egress gateway's `browse` listener: public hosts on ports 80 and 443 only, private, link-local and metadata
 *   addresses refused before and after DNS (ADR 0012's checks). It answers the page's title, text and links, cut to the
 *   limits below. An address the rules refuse is `refused`; a page that could not be opened is `failed`; a page that
 *   blocks the browser (a captcha or challenge, 403, 429, a server error; for the results page any error) is `blocked`:
 *   the agent then says "I could not search the web just now" and never tries to get around it.
 * - The results page is a platform setting (`SPECS_WEB_SEARCH_URL`, DuckDuckGo's HTML results by default): `{query}`
 *   in it is replaced with the query, URL-encoded (`searchUrlOf`). `searchResultsOf` reads the results from its links.
 *
 * Pure, browser-safe. Neither side logs a page's address beyond its host, its text or a query.
 */

/** DuckDuckGo's results page without scripts (the owner's choice of 18 December 2026); replaceable by the platform setting. */
export const SPEC_AGENT_WEB_SEARCH_URL_DEFAULT = 'https://html.duckduckgo.com/html/?q={query}';
/** The longest address the runner opens, and the longest results page template. */
export const SPEC_AGENT_WEB_URL_MAX = 2048;
/** The longest search query (characters). */
export const SPEC_AGENT_WEB_QUERY_MAX = 300;
/** Characters of a page's text the runner answers. */
export const SPEC_AGENT_WEB_TEXT_MAX = 60_000;
/** Characters of a page's title. */
export const SPEC_AGENT_WEB_TITLE_MAX = 300;
/** Links of a page the runner answers, and the characters of each one's text and of the block around it. */
export const SPEC_AGENT_WEB_LINKS_MAX = 200;
export const SPEC_AGENT_WEB_LINK_TEXT_MAX = 300;
export const SPEC_AGENT_WEB_LINK_CONTEXT_MAX = 600;
/** Results `searchResultsOf` keeps, and the characters of a result's snippet. */
export const SPEC_AGENT_WEB_RESULTS_MAX = 10;
export const SPEC_AGENT_WEB_SNIPPET_MAX = 300;
/** How long the runner waits for a page (the MCP call has 15 s in all). */
export const SPEC_AGENT_WEB_OPEN_TIMEOUT_MS = 12_000;
/** What the agent says when the results page blocked the browser or failed (the owner's wording). */
export const SPEC_AGENT_WEB_UNAVAILABLE = 'I could not search the web just now';
/** Searches one answer may make (`search_web`); one more answers `limit_reached`. */
export const SPEC_AGENT_WEB_SEARCHES_PER_TURN = 8;
/** Pages one answer may read (`read_web_page`); one more answers `limit_reached`. */
export const SPEC_AGENT_WEB_PAGES_PER_TURN = 20;

export type SpecAgentWebOpenKind = 'search' | 'page';

export interface SpecAgentWebOpenRequest {
  /** An http(s) address without a user name, password or fragment, at most 2,048 characters. */
  url: string;
  /** `search`: the results page (any error blocks the search); `page`: a page the agent chose. */
  kind: SpecAgentWebOpenKind;
}

export type SpecAgentWebOutcome = 'ok' | 'blocked' | 'refused' | 'failed';

export interface SpecAgentWebLink {
  /** The link's address as the page resolved it. */
  url: string;
  /** Its text (or the image's alt text). */
  text: string;
  /** The text of the block around it (a result's title and snippet), for the results page. */
  context: string;
}

export interface SpecAgentWebPage {
  outcome: SpecAgentWebOutcome;
  /** The address the page ended at, after redirects (the request's when it was not opened). */
  url: string;
  /** The HTTP status of the page's own answer; null when there was none. */
  status: number | null;
  title: string;
  /** The page's visible text, cut to SPEC_AGENT_WEB_TEXT_MAX. */
  text: string;
  /** The text was longer and was cut. */
  truncated: boolean;
  links: SpecAgentWebLink[];
  /**
   * Why it was not `ok`, a short code: `private_address`, `metadata`, `port`, `scheme`, `not_allowed` (refused);
   * `challenge`, `status_<n>` (blocked); `timeout`, `network`, `download`, `status_<n>`, `no_browser`, `switched_off`,
   * `busy` (failed). Null when `ok`.
   */
  reason: string | null;
}

export interface SpecAgentWebResult {
  url: string;
  title: string;
  snippet: string;
}

/** An error of the request checks (the runner answers it as `invalid_argument`). */
export class SpecAgentWebRequestError extends TypeError {}

/**
 * The address to open: http or https, no user name or password, no fragment, at most 2,048 characters; null for
 * anything else. A host is lower-cased by the URL parser, and IPv4 forms like `2130706433` become `127.0.0.1`, so the
 * runner's address checks see the address they open.
 */
export function webAddressOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > SPEC_AGENT_WEB_URL_MAX || /[\s<>"]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || !url.hostname) return null;
  url.hash = '';
  const href = url.href;
  return href.length <= SPEC_AGENT_WEB_URL_MAX ? href : null;
}

/** The request after its checks; throws `SpecAgentWebRequestError` naming the first bad field (never its value). */
export function checkSpecAgentWebOpenRequest(value: unknown): SpecAgentWebOpenRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SpecAgentWebRequestError('web request must be an object');
  const v = value as Record<string, unknown>;
  const extra = Object.keys(v).find((k) => k !== 'url' && k !== 'kind');
  if (extra) throw new SpecAgentWebRequestError(`web request has an unknown field: ${extra.slice(0, 40)}`);
  if (v.kind !== 'search' && v.kind !== 'page') throw new SpecAgentWebRequestError('kind must be search or page');
  const url = webAddressOf(v.url);
  if (!url) throw new SpecAgentWebRequestError('url must be an http(s) address without a user name, password or fragment');
  return { url, kind: v.kind };
}

/**
 * Why the platform's results page template cannot be used, or null: an http(s) address (http only where
 * `allowHttp`, for development and the test stack) holding `{query}` once, in its query string, without a user name,
 * password or fragment.
 */
export function searchUrlProblem(template: string, opts: { allowHttp?: boolean } = {}): string | null {
  if (!template || template.length > SPEC_AGENT_WEB_URL_MAX) return `must be an address of at most ${SPEC_AGENT_WEB_URL_MAX} characters`;
  const count = template.split('{query}').length - 1;
  if (count !== 1) return 'must hold {query} once';
  let url: URL;
  try {
    url = new URL(template.replace('{query}', 'q'));
  } catch {
    return 'must be an address';
  }
  if (url.protocol !== 'https:' && !(opts.allowHttp && url.protocol === 'http:')) return opts.allowHttp ? 'must be http or https' : 'must be https';
  if (url.username || url.password) return 'must not hold a user name or password';
  if (url.hash || template.includes('#')) return 'must not hold a fragment';
  const at = template.indexOf('{query}');
  const queryStart = template.indexOf('?');
  if (queryStart < 0 || at < queryStart) return 'must hold {query} in its query string';
  return null;
}

/** The results page for a query: `{query}` replaced with the query, URL-encoded. */
export function searchUrlOf(template: string, query: string): string {
  return template.replace('{query}', encodeURIComponent(query.trim()));
}

/** The query as the tools accept it: one line, spaces collapsed, 1 to 300 characters; null otherwise. */
export function webQueryOf(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const query = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return query && query.length <= SPEC_AGENT_WEB_QUERY_MAX ? query : null;
}

/** Words of a challenge page: a captcha, a bot check, an access refusal (DuckDuckGo's own included). */
const CHALLENGE = /captcha|unusual traffic|are you (?:a )?(?:robot|human)|not a robot|verify (?:that )?you(?:'re| are) (?:a )?human|bots use duckduckgo too|anomaly-modal|complete the security check|attention required|access denied|request blocked|too many requests/i;

/**
 * Whether the page blocks the browser, and how (`challenge`, `status_<n>`); null when it does not.
 *
 * - The results page: any status from 400 up, or a challenge's words in its title or its first 5,000 characters.
 * - Another page: 403, 429 or a status from 500 up; a challenge's words in its title, or in a short page (under 1,500
 *   characters, so an article about captchas is not a block).
 */
export function webPageBlock(page: Pick<SpecAgentWebPage, 'status' | 'title' | 'text'>, kind: SpecAgentWebOpenKind): string | null {
  const status = page.status;
  if (status !== null) {
    if (kind === 'search' && status >= 400) return `status_${status}`;
    if (status === 403 || status === 429 || status >= 500) return `status_${status}`;
  }
  if (CHALLENGE.test(page.title)) return 'challenge';
  if (kind === 'search') return CHALLENGE.test(page.text.slice(0, 5_000)) ? 'challenge' : null;
  return page.text.length < 1_500 && CHALLENGE.test(page.text) ? 'challenge' : null;
}

/** The registrable part of a host, roughly (its last two labels): `html.duckduckgo.com` → `duckduckgo.com`. */
function siteOf(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  return labels.length <= 2 ? labels.join('.') : labels.slice(-2).join('.');
}

/** A results page's link to a result: the target of a redirect link (`/l/?uddg=…`, `?u=`, `?url=`), else the link. */
function resultTarget(link: string, engineSite: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (siteOf(url.hostname) === engineSite) {
    for (const param of ['uddg', 'u', 'url']) {
      const target = webAddressOf(url.searchParams.get(param) ?? '');
      if (target && siteOf(new URL(target).hostname) !== engineSite) return target;
    }
    return null;
  }
  return webAddressOf(link);
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = text.slice(0, max - 1);
  const last = out.charCodeAt(out.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  return `${out}…`;
}

/**
 * The results of a results page, in its order: each link that leads off the search engine's own site (its redirect
 * links followed), once per address, with the link's text as the title and the rest of the block around it as the
 * snippet. At most SPEC_AGENT_WEB_RESULTS_MAX; links without text are left out.
 */
export function searchResultsOf(page: Pick<SpecAgentWebPage, 'links'>, searchUrl: string): SpecAgentWebResult[] {
  let engineSite: string;
  try {
    engineSite = siteOf(new URL(searchUrl).hostname);
  } catch {
    return [];
  }
  const byUrl = new Map<string, SpecAgentWebResult>();
  for (const link of page.links) {
    const target = resultTarget(link.url, engineSite);
    if (!target) continue;
    const text = oneLine(link.text);
    const known = byUrl.get(target);
    if (known) {
      // a second link to the same result (DuckDuckGo's snippet is one): its text fills an empty snippet
      if (!known.snippet && text && text !== known.title) known.snippet = cut(text, SPEC_AGENT_WEB_SNIPPET_MAX);
      continue;
    }
    if (!text) continue;
    if (byUrl.size >= SPEC_AGENT_WEB_RESULTS_MAX) break;
    const title = cut(text, SPEC_AGENT_WEB_TITLE_MAX);
    const context = oneLine(link.context);
    const rest = oneLine(context.startsWith(text) ? context.slice(text.length) : context.replace(text, ' '));
    byUrl.set(target, { url: target, title, snippet: cut(rest, SPEC_AGENT_WEB_SNIPPET_MAX) });
  }
  return [...byUrl.values()];
}

/**
 * The form of an address that `[web:…]` citations and the pages a turn read are compared by: `webAddressOf`'s, and a
 * trailing `/` of the path left out.
 */
export function webCitationKey(raw: string): string | null {
  const href = webAddressOf(raw);
  if (!href) return null;
  return href.replace(/\/(?=$|\?)/, '');
}

/** A page's answer cut to the limits (the runner's last step, and platform-api's check of what a runner answered). */
export function fitSpecAgentWebPage(page: SpecAgentWebPage): SpecAgentWebPage {
  const text = typeof page.text === 'string' ? page.text : '';
  const links = Array.isArray(page.links) ? page.links : [];
  return {
    outcome: page.outcome,
    url: typeof page.url === 'string' ? page.url.slice(0, SPEC_AGENT_WEB_URL_MAX) : '',
    status: typeof page.status === 'number' && Number.isInteger(page.status) && page.status >= 100 && page.status <= 599 ? page.status : null,
    title: cut(oneLine(typeof page.title === 'string' ? page.title : ''), SPEC_AGENT_WEB_TITLE_MAX),
    text: text.length > SPEC_AGENT_WEB_TEXT_MAX ? cut(text, SPEC_AGENT_WEB_TEXT_MAX) : text,
    truncated: page.truncated === true || text.length > SPEC_AGENT_WEB_TEXT_MAX,
    links: links
      .filter((l) => l && typeof l.url === 'string' && l.url.length <= SPEC_AGENT_WEB_URL_MAX)
      .slice(0, SPEC_AGENT_WEB_LINKS_MAX)
      .map((l) => ({
        url: l.url,
        text: cut(oneLine(typeof l.text === 'string' ? l.text : ''), SPEC_AGENT_WEB_LINK_TEXT_MAX),
        context: cut(oneLine(typeof l.context === 'string' ? l.context : ''), SPEC_AGENT_WEB_LINK_CONTEXT_MAX),
      })),
    reason: typeof page.reason === 'string' ? page.reason.slice(0, 40) : null,
  };
}

/** A page that was not opened, with its outcome and reason. */
export function unopenedWebPage(url: string, outcome: Exclude<SpecAgentWebOutcome, 'ok'>, reason: string, status: number | null = null): SpecAgentWebPage {
  return { outcome, url, status, title: '', text: '', truncated: false, links: [], reason };
}
