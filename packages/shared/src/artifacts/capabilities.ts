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
 *   anything the page saves.
 * - **Consent at first use, never on open.** `artifact.read()` is not asked. `artifact.publish(html)`
 *   and `downloads.offer(file)` are asked the first time the page calls them; the answer is kept per
 *   artifact (`ArtifactConfig.capabilityGrants`) until the person resets it in Permissions. A
 *   `downloads.offer` also shows a Save dialog for every file: nothing lands without that click.
 * - **Bounded.** `publish` at most 5 MB, a download at most 50 MB, and a rate per artifact
 *   (`ArtifactCapabilityRateLimiter`).
 */

import {
  ARTIFACT_CAPABILITIES,
  ARTIFACT_LIMITS,
  isArtifactCapability,
  type ArtifactCapability,
  type ArtifactConfig,
} from '@nexgile/core/types';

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
};

/** Methods that only read what the artifact itself is: they run without the question. */
export const UNASKED_METHODS: Readonly<Record<ArtifactCapability, readonly string[]>> = {
  artifact: ['read'],
  downloads: [],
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
  /** What the page passed is not what the function takes. */
  | 'bad_request'
  | 'too_large'
  | 'rate_limited'
  /** Another call of the same kind is still waiting (a question, a Save dialog). */
  | 'busy'
  /** The page was drawn from a version that is no longer the latest. */
  | 'stale'
  /** The person closed the Save dialog. */
  | 'cancelled'
  /** What the page saves holds what looks like a credential, or a form that sends a password away. */
  | 'refused'
  /** Not available here (an older version, a card, an artifact that is not a page). */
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

/** What an html artifact declares: its content's meta tags and its record's `capabilities`. */
export function declaredCapabilities(
  config: { type: string; capabilities?: readonly string[] },
  content: string,
): ArtifactCapability[] {
  if (config.type !== 'html') return [];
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

/** What `artifact.publish(html)` takes: the page's whole HTML, at most 5 MB. */
export function validatePublishArgs(args: readonly unknown[]): CapabilityOutcome<{ html: string }> {
  const html = args[0];
  if (typeof html !== 'string' || !html.trim()) {
    return capabilityError('bad_request', 'publish takes the page\'s whole HTML as a string.');
  }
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

/** Calls per minute: every call of a page, and the ones that write or offer a file. */
export const CAPABILITY_RATE_LIMITS = { total: 60, publish: 10, offer: 10 } as const;
const WINDOW_MS = 60_000;

/** A sliding one-minute window per key (an artifact), shared by the viewer and the server. */
export class ArtifactCapabilityRateLimiter {
  private readonly calls = new Map<string, Array<{ at: number; method: string }>>();

  constructor(private readonly limits: { total: number; publish: number; offer: number } = CAPABILITY_RATE_LIMITS) {}

  /** Takes one call for `key`; false (nothing taken) when the minute's budget is spent. */
  take(key: string, method: string, now: number = Date.now()): boolean {
    const recent = (this.calls.get(key) ?? []).filter((call) => now - call.at < WINDOW_MS);
    const limit = method === 'publish' ? this.limits.publish : method === 'offer' ? this.limits.offer : null;
    if (recent.length >= this.limits.total || (limit !== null && recent.filter((call) => call.method === method).length >= limit)) {
      this.calls.set(key, recent);
      return false;
    }
    recent.push({ at: now, method });
    this.calls.set(key, recent);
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
 *
 * A refusal rejects with an `Error` whose `code` is a `CapabilityErrorCode`.
 * It holds no `</script>` and reads nothing from the page.
 */
export function capabilityShimScript(declared: readonly ArtifactCapability[]): string {
  const body = `(function () {
  "use strict";
  if (window.nexgile || !window.parent || window.parent === window) return;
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
  function call(name, method, args) {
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
  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var message = event.data;
    if (!message || message.protocol !== P || message.type !== "result") return;
    var pending = calls[message.call];
    if (!pending) return;
    delete calls[message.call];
    if (message.ok) pending.resolve(message.value);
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
    })
  };
  Object.defineProperty(window, "nexgile", { value: Object.freeze(api), enumerable: false, configurable: false, writable: false });
})();`;
  return `<script ${CAPABILITY_SHIM_ATTRIBUTE}="shim">${body}</script>`;
}

const SHIM_TAG = new RegExp(`<script\\b[^>]*\\s${CAPABILITY_SHIM_ATTRIBUTE}\\b[^>]*>[\\s\\S]*?</script>`, 'gi');

/** The page with the viewer's script first in its head (before any of the page's own scripts). */
export function injectCapabilityShim(html: string, declared: readonly ArtifactCapability[]): string {
  if (declared.length === 0) return html;
  const script = capabilityShimScript(declared);
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + script + html.slice(head.index + head[0].length);
  const root = /<html\b[^>]*>/i.exec(html);
  if (root) return html.slice(0, root.index + root[0].length) + script + html.slice(root.index + root[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return doctype[0] + script + html.slice(doctype[0].length);
  return script + html;
}

/** What the page saves, without the viewer's script (a page that saves itself carries it in its DOM). */
export function stripCapabilityShim(html: string): string {
  return html.replace(SHIM_TAG, '');
}
