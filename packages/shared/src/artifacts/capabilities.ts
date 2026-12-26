/**
 * Page capabilities (ART-45, #278): what a page artifact may ask the viewer for, and the bridge
 * that carries it. Browser-safe (no Node imports): the viewer, the server and the tests share it.
 *
 * - **Declared by the page.** `<meta name="nexgile-capabilities" content="artifact downloads">` in
 *   its content (or `capabilities` in its record). A call to a capability the page did not declare
 *   is refused with `not_declared`, and nothing is asked.
 * - **The bridge.** The viewer adds one script (`capabilityShimScript`) as the first thing in the
 *   page's head, and only for a page that declares something. It defines `window.nexgile` in the
 *   frame: each function posts `{ protocol, type: 'call', call, name, method, args }` to the viewer
 *   and resolves with its `result`. The frame keeps its sandbox (scripts, never same origin): the
 *   script has no more reach than the page's own code. `stripCapabilityShim` takes it out again of
 *   anything the page saves, with the viewer's no-network policy (`frame-policy.ts`, ART-60).
 * - **Consent at first use, never on open.** `artifact.read()` is not asked. `artifact.publish(html)`
 *   and `downloads.offer(file)` are asked the first time the page calls them; the answer is kept per
 *   artifact (`ArtifactConfig.capabilityGrants`) until the person resets it in Permissions. A
 *   `downloads.offer` also shows a Save dialog for every file: nothing lands without that click.
 * - **Bounded.** `publish` at most 5 MB, a download at most 50 MB, and a rate per artifact
 *   (`ArtifactCapabilityRateLimiter`).
 * - **`ai` (ART-76).** `ai.complete({ prompt, system, maxTokens })` → `{ text }` on the person's model
 *   connection, through the server (`ai.ts`); asked once, with limits of its own.
 */

import {
  ARTIFACT_CAPABILITIES,
  ARTIFACT_LIMITS,
  isArtifactCapability,
  type ArtifactCapability,
  type ArtifactConfig,
} from '@nexgile/core/types';
import { stripArtifactFramePolicy } from './frame-policy.ts';
import { isPageType } from './page-types.ts';

export { ARTIFACT_CAPABILITIES, isArtifactCapability, type ArtifactCapability };

export const CAPABILITY_PROTOCOL = 'nexgile-capabilities/v1';

/** The `<meta name>` a page declares its capabilities with. */
export const CAPABILITY_META_NAME = 'nexgile-capabilities';

/** The attribute that marks the viewer's script in a page (stripped from what the page saves). */
export const CAPABILITY_SHIM_ATTRIBUTE = 'data-nexgile-capabilities';

/** The functions of each capability's namespace (`window.nexgile.<capability>.<method>`). */
export const CAPABILITY_METHODS: Readonly<Record<ArtifactCapability, readonly string[]>> = {
  artifact: ['read', 'publish'],
  downloads: ['offer'],
  // `db.watch` lives in the frame: a `list`, then again whenever the rows change
  db: ['get', 'list', 'add', 'set', 'update', 'delete'],
  files: ['list', 'read'],
  // ART-76: text in, text out
  ai: ['complete'],
};

/** Methods that only read what the artifact itself is: they run without the question. */
export const UNASKED_METHODS: Readonly<Record<ArtifactCapability, readonly string[]>> = {
  artifact: ['read'],
  downloads: [],
  // The page's own rows: shown when it opens, never asked; the first write is
  db: ['get', 'list'],
  files: [],
  ai: [],
};

/**
 * What a page may do for a person who can only view the workspace (a viewer of a cloud workspace): read, and hand
 * over a file. It changes nothing there and asks no model, which would be paid for by the workspace.
 */
export const VIEWING_METHODS: Readonly<Record<ArtifactCapability, readonly string[]>> = {
  artifact: ['read'],
  downloads: ['offer'],
  db: ['get', 'list'],
  files: ['list', 'read'],
  ai: [],
};

/** A page saves at most what a version may hold (5 MB). */
export const CAPABILITY_PUBLISH_MAX_BYTES = ARTIFACT_LIMITS.maxVersionBytes;
/** One offered file is at most 50 MB. */
export const CAPABILITY_DOWNLOAD_MAX_BYTES = 50 * 1024 * 1024;
const MAX_FILE_NAME_CHARS = 200;
const MAX_MIME_CHARS = 100;
const MAX_CALL_ID = 1_000_000_000;

/** Why a call did not do what it was asked. The page reads `error.code`. */
export type CapabilityErrorCode =
  /** The page did not declare the capability (nothing is asked). */
  | 'not_declared'
  /** The capability has no such function. */
  | 'unknown_method'
  /** The person said Don't allow (kept until they reset it in Permissions). */
  | 'not_granted'
  /** Settings turn page capabilities (or artifacts) off. */
  | 'disabled'
  /** No such row or file (a file outside the project, or one that may hold secrets, answers the same). */
  | 'not_found'
  /** A page drawn outside the viewer (an export), or shown to a person who can only view the workspace, reads its rows but cannot write them. */
  | 'read_only'
  /** What the page passed is not what the function takes. */
  | 'bad_request'
  | 'too_large'
  /** Too many calls in the last minute, or (`ai`) today. */
  | 'rate_limited'
  /** Another call of the same kind is still waiting (a question, a Save dialog). */
  | 'busy'
  /** The page was drawn from a version that is no longer the latest. */
  | 'stale'
  /** The person closed the Save dialog. */
  | 'cancelled'
  /** What the page saves holds what looks like a credential, or a form that sends a password away. */
  | 'refused'
  /** Not available here (an older version, a card, an artifact that is not a page, `ai` with no model connection). */
  | 'unavailable'
  | 'failed';

export interface CapabilityError {
  code: CapabilityErrorCode;
  message: string;
}

export type CapabilityOutcome<T = unknown> = { ok: true; value: T } | { ok: false; error: CapabilityError };

export const capabilityError = (code: CapabilityErrorCode, message: string): { ok: false; error: CapabilityError } => ({
  ok: false,
  error: { code, message },
});

/** One call, as the viewer forwards it to the server. `downloads.offer` carries `{ name, mime, sizeBytes }`, never the bytes. */
export interface ArtifactCapabilityCallRequest {
  id: string;
  /** The version the page's frame was drawn from (or the one it saved last). */
  base: number;
  capability: string;
  method: string;
  args?: unknown[];
}

/**
 * What the server did with a call. `needs_consent` never reaches the page: the viewer asks the
 * person, records the answer (`artifacts:setCapabilityGrant`) and calls again.
 */
export type ArtifactCapabilityCallResult =
  | { ok: true; value: unknown }
  | { ok: false; error: CapabilityError | { code: 'needs_consent'; message: string; capability: ArtifactCapability } };

// ============================================================================
// Declared capabilities
// ============================================================================

const META_TAG = /<meta\b[^>]*>/gi;

function attributeOf(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(tag);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? '';
}

/** The capabilities a page's content declares in its `<meta name="nexgile-capabilities">` tags. */
export function capabilitiesInContent(html: string): ArtifactCapability[] {
  const found = new Set<ArtifactCapability>();
  for (const match of html.matchAll(META_TAG)) {
    const tag = match[0];
    if ((attributeOf(tag, 'name') ?? '').trim().toLowerCase() !== CAPABILITY_META_NAME) continue;
    for (const word of (attributeOf(tag, 'content') ?? '').split(/[\s,]+/)) {
      const name = word.trim().toLowerCase();
      if (isArtifactCapability(name)) found.add(name);
    }
  }
  return ARTIFACT_CAPABILITIES.filter((name) => found.has(name));
}

/**
 * What a page artifact declares: its page's meta tags and its record's `capabilities`. `content`
 * is the page (`pageContentOf`: an html version's content, an app's built page, ART-65).
 */
export function declaredCapabilities(
  config: { type: string; capabilities?: readonly string[] },
  content: string,
): ArtifactCapability[] {
  if (!isPageType(config.type)) return [];
  const found = new Set<ArtifactCapability>(capabilitiesInContent(content));
  for (const name of config.capabilities ?? []) if (isArtifactCapability(name)) found.add(name);
  return ARTIFACT_CAPABILITIES.filter((name) => found.has(name));
}

// ============================================================================
// The person's answers
// ============================================================================

export type CapabilityAccess = 'allowed' | 'ask' | 'denied';

/** What happens when the page calls `capability.method`: run it, ask first, or refuse. */
export function capabilityAccess(
  config: { capabilityGrants?: ArtifactConfig['capabilityGrants'] },
  capability: ArtifactCapability,
  method: string,
): CapabilityAccess {
  if (UNASKED_METHODS[capability].includes(method)) return 'allowed';
  const grant = config.capabilityGrants?.[capability];
  if (!grant) return 'ask';
  return grant.allowed ? 'allowed' : 'denied';
}

/** How the Permissions tab shows a capability: Allowed, Not allowed, or Asks at first use. */
export function capabilityState(
  config: { capabilityGrants?: ArtifactConfig['capabilityGrants'] },
  capability: ArtifactCapability,
): 'allowed' | 'denied' | 'ask' {
  const grant = config.capabilityGrants?.[capability];
  return !grant ? 'ask' : grant.allowed ? 'allowed' : 'denied';
}

export type CapabilityDecision = 'allow' | 'deny' | 'reset';

export function isCapabilityDecision(value: unknown): value is CapabilityDecision {
  return value === 'allow' || value === 'deny' || value === 'reset';
}

// ============================================================================
// Messages
// ============================================================================

/** A call the page posted: which function, with what. Validated, never trusted by shape. */
export interface CapabilityCallMessage {
  call: number;
  name: string;
  method: string;
  args: unknown[];
}

/** Parses one message from the frame; null when it is not a well-formed capability call. */
export function parseCapabilityCall(data: unknown): CapabilityCallMessage | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const message = data as Record<string, unknown>;
  if (message.protocol !== CAPABILITY_PROTOCOL || message.type !== 'call') return null;
  const call = message.call;
  if (typeof call !== 'number' || !Number.isInteger(call) || call < 1 || call > MAX_CALL_ID) return null;
  if (typeof message.name !== 'string' || message.name.length === 0 || message.name.length > 32) return null;
  if (typeof message.method !== 'string' || message.method.length === 0 || message.method.length > 32) return null;
  const args = message.args === undefined ? [] : message.args;
  if (!Array.isArray(args) || args.length > 4) return null;
  return { call, name: message.name, method: message.method, args };
}

/** The viewer telling the frame its rows changed (ART-46): `db.watch` lists them again. */
export function capabilityRowsMessage(collections: readonly string[]): Record<string, unknown> {
  return { protocol: CAPABILITY_PROTOCOL, type: 'rows', collections: [...collections] };
}

/** The viewer's answer to call `call`. */
export function capabilityResultMessage(call: number, outcome: CapabilityOutcome): Record<string, unknown> {
  return outcome.ok
    ? { protocol: CAPABILITY_PROTOCOL, type: 'result', call, ok: true, value: outcome.value ?? null }
    : { protocol: CAPABILITY_PROTOCOL, type: 'result', call, ok: false, error: outcome.error };
}

/** A call's capability and function, when the page declared it and it has that function. */
export function resolveCapabilityCall(
  declared: readonly ArtifactCapability[],
  name: string,
  method: string,
): CapabilityOutcome<{ capability: ArtifactCapability; method: string }> {
  if (!isArtifactCapability(name) || !declared.includes(name)) {
    return capabilityError(
      'not_declared',
      `This page did not declare "${name}". Add it to <meta name="${CAPABILITY_META_NAME}" content="…"> to use it.`,
    );
  }
  if (!CAPABILITY_METHODS[name].includes(method)) {
    return capabilityError('unknown_method', `"${name}" has no function "${method}".`);
  }
  return { ok: true, value: { capability: name, method } };
}

// ============================================================================
// Arguments
// ============================================================================

const utf8 = new TextEncoder();

export function utf8Bytes(text: string): number {
  return utf8.encode(text).length;
}

/**
 * What `artifact.publish(html)` takes: the page's whole HTML, at most 5 MB. The answer is the page as
 * it is kept, without what the viewer added to it. The viewer has to ask first, before the page leaves
 * for the server: only it knows the address it loads the kit from (the web app and Open in browser), and
 * the server refuses a page that names an address in place of `kit:`.
 */
export function validatePublishArgs(args: readonly unknown[]): CapabilityOutcome<{ html: string }> {
  if (typeof args[0] !== 'string' || !args[0].trim()) {
    return capabilityError('bad_request', 'publish takes the page\'s whole HTML as a string.');
  }
  const html = stripCapabilityShim(args[0]);
  if (utf8Bytes(html) > CAPABILITY_PUBLISH_MAX_BYTES) {
    return capabilityError('too_large', `The page is larger than ${CAPABILITY_PUBLISH_MAX_BYTES / (1024 * 1024)} MB, so it was not saved.`);
  }
  return { ok: true, value: { html } };
}

/** One offered file, as the bridge carries it: text, or bytes as base64. */
export interface OfferedFile {
  name: string;
  mime: string;
  /** Exactly one of the two. */
  text?: string;
  base64?: string;
  sizeBytes: number;
}

const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:\s*;\s*charset=[a-z0-9_-]+)?$/i;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** A file name for a Save dialog: no folders, no control characters, never empty. */
export function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').replace(/^\.+/, '').trim();
  return cleaned.slice(0, MAX_FILE_NAME_CHARS) || 'download';
}

function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** What `downloads.offer({ name, mime, bytes })` takes. `bytes` arrives as `{ text }` or `{ $bytes }`. */
export function validateOfferArgs(args: readonly unknown[]): CapabilityOutcome<OfferedFile> {
  const file = args[0];
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    return capabilityError('bad_request', 'offer takes { name, mime, bytes }.');
  }
  const { name, mime, bytes } = file as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim()) return capabilityError('bad_request', 'offer needs a file name.');
  const type = typeof mime === 'string' && mime.trim() ? mime.trim() : 'application/octet-stream';
  if (type.length > MAX_MIME_CHARS || !MIME.test(type)) return capabilityError('bad_request', `"${String(mime)}" is not a media type.`);
  const tooLarge = () => capabilityError('too_large', `The file is larger than ${CAPABILITY_DOWNLOAD_MAX_BYTES / (1024 * 1024)} MB, so it was not offered.`);
  const packed = bytes as Record<string, unknown> | null;
  if (packed && typeof packed === 'object' && typeof packed.text === 'string') {
    // A UTF-8 character is at most 4 bytes: only count the long ones
    if (packed.text.length * 4 > CAPABILITY_DOWNLOAD_MAX_BYTES && utf8Bytes(packed.text) > CAPABILITY_DOWNLOAD_MAX_BYTES) return tooLarge();
    return { ok: true, value: { name: safeFileName(name), mime: type, text: packed.text, sizeBytes: utf8Bytes(packed.text) } };
  }
  if (packed && typeof packed === 'object' && typeof packed.$bytes === 'string') {
    if (base64Bytes(packed.$bytes) > CAPABILITY_DOWNLOAD_MAX_BYTES) return tooLarge();
    if (packed.$bytes.length % 4 !== 0 || !BASE64.test(packed.$bytes)) return capabilityError('bad_request', 'The file\'s bytes could not be read.');
    return { ok: true, value: { name: safeFileName(name), mime: type, base64: packed.$bytes, sizeBytes: base64Bytes(packed.$bytes) } };
  }
  return capabilityError('bad_request', 'offer needs bytes: a string, an ArrayBuffer, a typed array or a Blob.');
}

// ============================================================================
// Rate limits
// ============================================================================

/**
 * Calls per minute: every call that writes, asks or offers (`total`), the saves and offers on their
 * own, and reads (`get`, `list`, `read`: a page that watches its rows lists them on every change)
 * in a budget of their own.
 */
export const CAPABILITY_RATE_LIMITS = { total: 60, publish: 10, offer: 10, reads: 600 } as const;
const WINDOW_MS = 60_000;
const READ_METHODS = new Set(['get', 'list', 'read']);

/** A sliding one-minute window per key (an artifact), shared by the viewer and the server. */
export class ArtifactCapabilityRateLimiter {
  private readonly calls = new Map<string, Array<{ at: number; method: string }>>();

  constructor(private readonly limits: { total: number; publish: number; offer: number; reads?: number } = CAPABILITY_RATE_LIMITS) {}

  /** Takes one call for `key`; false (nothing taken) when the minute's budget is spent. */
  take(key: string, method: string, now: number = Date.now()): boolean {
    const recent = (this.calls.get(key) ?? []).filter((call) => now - call.at < WINDOW_MS);
    this.calls.set(key, recent);
    const reading = READ_METHODS.has(method);
    const sameBucket = recent.filter((call) => READ_METHODS.has(call.method) === reading);
    const bucket = reading ? this.limits.reads ?? CAPABILITY_RATE_LIMITS.reads : this.limits.total;
    const limit = method === 'publish' ? this.limits.publish : method === 'offer' ? this.limits.offer : null;
    if (sameBucket.length >= bucket || (limit !== null && recent.filter((call) => call.method === method).length >= limit)) return false;
    recent.push({ at: now, method });
    return true;
  }

  clear(): void {
    this.calls.clear();
  }
}

// ============================================================================
// The script in the frame
// ============================================================================

/**
 * The script the viewer adds to a page that declares capabilities: `window.nexgile`, frozen.
 *
 * - `nexgile.capabilities`: what the page declared.
 * - `nexgile.artifact.read()` → `{ html, version, name }`; `nexgile.artifact.publish(html?)` →
 *   `{ version }` (no argument: the page as it is now, `<!doctype html>` and its root element).
 * - `nexgile.downloads.offer({ name, mime, bytes })` → `{ saved: true }`; `bytes` is a string, an
 *   ArrayBuffer, a typed array or a Blob.
 * - `nexgile.db` (ART-46): `get(collection, id)` → the row's data or null, `list(collection)` →
 *   `[{ id, data, updatedAt, by }]`, `watch(collection, onRows)` → calls `onRows` with the rows now
 *   and after every change (from this page, another view or the agent) and resolves with a
 *   function that stops it; `add(collection, data)` → `{ id }`, `set(collection, id, data)`,
 *   `update(collection, id, fields)`, `delete(collection, id)`.
 * - `nexgile.files` (ART-46): `list({ path, recursive })` → `{ path, entries, truncated }`,
 *   `read(path, { offset, length })` → `{ path, size, offset, bytes: Uint8Array, truncated }`.
 *
 * - `nexgile.ai` (ART-76): `complete({ prompt, system, maxTokens })` (or `complete(prompt)`) →
 *   `{ text }`.
 *
 * With `kept` (an export of the page, ART-36): no viewer behind it; `db` reads the rows the
 * export holds, every write is refused with `read_only`, and the rest with `unavailable`.
 *
 * A refusal rejects with an `Error` whose `code` is a `CapabilityErrorCode`.
 * It holds no `</script>` and reads nothing from the page.
 */
export function capabilityShimScript(
  declared: readonly ArtifactCapability[],
  kept?: { collections: Array<{ name: string; rows: unknown[] }>; readOnly: string },
): string {
  // Inside a <script>: no "</" may close it early, whatever the rows hold
  const keptJson = kept ? JSON.stringify(kept).replace(/</g, '\\u003c') : 'null';
  const body = `(function () {
  "use strict";
  var kept = ${keptJson};
  if (window.nexgile || (!kept && (!window.parent || window.parent === window))) return;
  var P = ${JSON.stringify(CAPABILITY_PROTOCOL)};
  var declared = ${JSON.stringify(declared)};
  var parent = window.parent;
  var calls = Object.create(null);
  var next = 0;
  function failure(code, message) {
    var error = new Error(String(message || code || "Not available."));
    error.code = String(code || "unavailable");
    return error;
  }
  function base64(bytes) {
    var text = "";
    for (var at = 0; at < bytes.length; at += 32768) text += String.fromCharCode.apply(null, bytes.subarray(at, at + 32768));
    return btoa(text);
  }
  function pack(value) {
    if (typeof value === "string") return Promise.resolve({ text: value });
    if (value instanceof ArrayBuffer) return Promise.resolve({ $bytes: base64(new Uint8Array(value)) });
    if (ArrayBuffer.isView(value)) return Promise.resolve({ $bytes: base64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) });
    if (typeof Blob === "function" && value instanceof Blob) {
      return value.arrayBuffer().then(function (buffer) { return { $bytes: base64(new Uint8Array(buffer)) }; });
    }
    return Promise.reject(failure("bad_request", "offer needs bytes: a string, an ArrayBuffer, a typed array or a Blob."));
  }
  function unpack(value, depth) {
    if (!value || typeof value !== "object" || depth > 8) return value;
    if (Array.isArray(value)) return value.map(function (item) { return unpack(item, depth + 1); });
    var keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$bytes" && typeof value.$bytes === "string") {
      var text = atob(value.$bytes);
      var bytes = new Uint8Array(text.length);
      for (var at = 0; at < text.length; at++) bytes[at] = text.charCodeAt(at);
      return bytes;
    }
    var out = {};
    keys.forEach(function (key) { out[key] = unpack(value[key], depth + 1); });
    return out;
  }
  function keptRows(collection) {
    var found = kept.collections.filter(function (one) { return one && one.name === String(collection); })[0];
    return found ? JSON.parse(JSON.stringify(found.rows)) : [];
  }
  function fromKept(name, method, args) {
    return Promise.resolve().then(function () {
      if (declared.indexOf(name) < 0) throw failure("not_declared", "This page did not declare " + name + ".");
      if (name !== "db") throw failure("unavailable", "Not available outside the app.");
      if (method === "list") return keptRows(args[0]);
      if (method === "get") {
        var row = keptRows(args[0]).filter(function (one) { return one && one.id === String(args[1]); })[0];
        return row ? row.data : null;
      }
      throw failure("read_only", kept.readOnly);
    });
  }
  function call(name, method, args) {
    if (kept) return fromKept(name, method, args);
    return new Promise(function (resolve, reject) {
      var id = ++next;
      calls[id] = { resolve: resolve, reject: reject };
      try {
        parent.postMessage({ protocol: P, type: "call", call: id, name: name, method: method, args: args }, "*");
      } catch (error) {
        delete calls[id];
        reject(failure("bad_request", "What was passed could not be sent."));
      }
    });
  }
  var watchers = [];
  function refresh(watcher) {
    call("db", "list", [watcher.collection]).then(function (rows) {
      if (watchers.indexOf(watcher) < 0) return;
      try { watcher.onRows(rows); } catch (error) { setTimeout(function () { throw error; }); }
    }, function () {});
  }
  window.addEventListener("message", function (event) {
    if (kept || event.source !== parent) return;
    var message = event.data;
    if (!message || message.protocol !== P) return;
    if (message.type === "rows" && Array.isArray(message.collections)) {
      watchers.forEach(function (watcher) { if (message.collections.indexOf(watcher.collection) >= 0) refresh(watcher); });
      return;
    }
    if (message.type !== "result") return;
    var pending = calls[message.call];
    if (!pending) return;
    delete calls[message.call];
    if (message.ok) pending.resolve(unpack(message.value, 0));
    else pending.reject(failure(message.error && message.error.code, message.error && message.error.message));
  });
  function page() {
    var doctype = document.doctype ? "<!doctype " + document.doctype.name + ">" : "<!doctype html>";
    return doctype + "\\n" + document.documentElement.outerHTML;
  }
  var api = {
    capabilities: Object.freeze(declared.slice()),
    artifact: Object.freeze({
      read: function () { return call("artifact", "read", []); },
      publish: function (html) { return call("artifact", "publish", [html === undefined ? page() : html]); }
    }),
    downloads: Object.freeze({
      offer: function (file) {
        if (!file || typeof file !== "object") return Promise.reject(failure("bad_request", "offer takes { name, mime, bytes }."));
        return pack(file.bytes).then(function (bytes) {
          return call("downloads", "offer", [{ name: String(file.name || ""), mime: String(file.mime || ""), bytes: bytes }]);
        });
      }
    }),
    db: Object.freeze({
      get: function (collection, id) { return call("db", "get", [collection, id]); },
      list: function (collection) { return call("db", "list", [collection]); },
      watch: function (collection, onRows) {
        if (typeof onRows !== "function") return Promise.reject(failure("bad_request", "watch takes a collection and a function."));
        var watcher = { collection: String(collection), onRows: onRows };
        return call("db", "list", [watcher.collection]).then(function (rows) {
          watchers.push(watcher);
          try { onRows(rows); } catch (error) { setTimeout(function () { throw error; }); }
          return function () {
            var at = watchers.indexOf(watcher);
            if (at >= 0) watchers.splice(at, 1);
          };
        });
      },
      add: function (collection, data) { return call("db", "add", [collection, data]); },
      set: function (collection, id, data) { return call("db", "set", [collection, id, data]); },
      update: function (collection, id, fields) { return call("db", "update", [collection, id, fields]); },
      delete: function (collection, id) { return call("db", "delete", [collection, id]); }
    }),
    files: Object.freeze({
      list: function (options) { return call("files", "list", [options || {}]); },
      read: function (path, options) { return call("files", "read", [path, options || {}]); }
    }),
    ai: Object.freeze({
      complete: function (request) {
        if (typeof request === "string") request = { prompt: request };
        if (!request || typeof request !== "object") return Promise.reject(failure("bad_request", "complete takes { prompt, system, maxTokens }."));
        var sent = { prompt: request.prompt };
        if (request.system !== undefined) sent.system = request.system;
        if (request.maxTokens !== undefined) sent.maxTokens = request.maxTokens;
        return call("ai", "complete", [sent]);
      }
    })
  };
  Object.defineProperty(window, "nexgile", { value: Object.freeze(api), enumerable: false, configurable: false, writable: false });
})();`;
  return `<script ${CAPABILITY_SHIM_ATTRIBUTE}="shim">${body}</script>`;
}

const SHIM_TAG = new RegExp(`<script\\b[^>]*\\s${CAPABILITY_SHIM_ATTRIBUTE}\\b[^>]*>[\\s\\S]*?</script>`, 'gi');

/** The page with the viewer's script first in its head (before any of the page's own scripts). */
export function injectCapabilityShim(
  html: string,
  declared: readonly ArtifactCapability[],
  kept?: { collections: Array<{ name: string; rows: unknown[] }>; readOnly: string },
): string {
  if (declared.length === 0) return html;
  const script = capabilityShimScript(declared, kept);
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length);
  const root = /<html\b[^>]*>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + script + html.slice(root.index + root[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + script + html.slice(doctype[0].length);
  return script + html;
}

/**
 * What the page saves, without the viewer's script and policy (a page that saves itself carries
 * both in its DOM).
 */
export function stripCapabilityShim(html: string): string {
  return stripArtifactFramePolicy(html.replace(SHIM_TAG, ''));
}
