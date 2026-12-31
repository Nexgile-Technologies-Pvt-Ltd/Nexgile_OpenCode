import type {
  BrowserConsoleArgs,
  BrowserDownloadsArgs,
  BrowserLifecycleActionResult,
  BrowserNetworkArgs,
  BrowserPaneFns,
  BrowserScreenshotRegionArgs,
  BrowserWaitArgs,
} from './browser-tools.ts';
import {
  DEFAULT_BROWSER_SESSION,
  browserSessionLostError,
  browserSessionStartsOverNote,
  isValidBrowserSessionName,
  normalizeBrowserSessionName,
} from '@nexgile/protocol/browser-sessions';
import {
  BROWSER_TAKEOVER_MAX_MINUTES,
  BROWSER_TAKEOVER_STILL_DRIVING_MS,
  browserTakeoverHandBackNote,
  browserTakeoverMinutes,
  browserTakeoverRecordingResult,
  browserTakeoverRequestResult,
  browserTakeoverWaitTimeoutError,
  normalizeBrowserTakeoverReason,
  BROWSER_PAUSE_WAIT_MINUTES,
  browserPauseClosedError,
  browserPausePassNote,
  browserPauseWaitTimeoutError,
  describeBrowserHeldCommand,
  type BrowserHeldCall,
  type BrowserTakeoverAction,
  type BrowserTakeoverStatus,
} from '@nexgile/protocol/browser-takeover';
import { isBrowserStepCommand } from '@nexgile/protocol/browser-steps';
import {
  blockedByDialogNote,
  describePageCardForAgent,
  isBlockingPageCard,
  resolvePickValue,
  type BrowserPageCard,
  type BrowserPageCardStatus,
} from '@nexgile/protocol/browser-page-cards';
import type { BrowserRecordingAction } from '@nexgile/protocol/browser-recording';
import {
  BROWSER_DEVICES,
  BROWSER_MEDIA_VALUES,
  isBrowserDevice,
  type BrowserDevice,
  type BrowserEmulationAction,
  type BrowserMediaChanges,
  type BrowserMediaFeature,
} from '@nexgile/protocol/browser-devices';
import { BROWSER_EVALUATE_ANSWERS_REFUSAL, browserEvaluateAnswersRequests } from '@nexgile/protocol/browser-mocks';
import type { PageEditCheck } from '@nexgile/protocol/page-edits';
import { PARITY_COMMANDS, PARITY_HELP_LINES, executeParityCommand } from './browser-tool-parity.ts';

export interface BrowserCommandImage {
  data: string;
  mimeType: 'image/png' | 'image/jpeg';
  sizeBytes: number;
}

export interface BrowserCommandResult {
  output: string;
  appendReleaseHint: boolean;
  image?: BrowserCommandImage;
  /** A full-page screenshot's other parts, in order after `image` (BRW-14). */
  moreImages?: BrowserCommandImage[];
  /** The call stopped waiting because the page opened a dialog (BRW-11); its output says so. */
  dialogOpened?: boolean;
  /** The page's address when a screenshot was taken, when the caller asked for it (`pageUrlWithImage`). */
  pageUrl?: string;
}

interface BrowserPageMetrics {
  url: string;
  title: string;
  viewportWidth: number;
  viewportHeight: number;
  documentWidth: number;
  documentHeight: number;
  scrollX: number;
  scrollY: number;
  maxScrollX: number;
  maxScrollY: number;
  activeElementTag?: string;
  activeElementRole?: string;
  activeElementId?: string;
  activeElementName?: string;
  /** Focused field holds a secret: password input, password autocomplete, or text masked by CSS. */
  activeElementIsPassword?: boolean;
}

/**
 * Opens the output of a fill into a password field, followed by the ref. The session layer
 * finds the ref after it to redact the value from the stored tool input (browser-tool-redaction.ts).
 */
export const PASSWORD_FILL_MARKER = 'Filled password field';

/**
 * Opens the output of a `type` or `paste` that went into a password field. These name no ref, so
 * the session layer redacts the text of every type/paste in that call.
 */
export const PASSWORD_TEXT_MARKER = 'Entered text into a password field';

/** How a result names what was typed for a test account's name: never the value, and not its length. */
const valueOfAccount = (account: string) => `the value of ${account}`;

export function getBrowserToolHelp(): string {
  return [
    'browser_tool command help',
    '',
    'Usage:',
    '  --help',
    '  open [--foreground|-f]                         open browser (background by default)',
    '  navigate <url>',
    '  snapshot',
    '  find <query>                                   search elements by keyword (matches role, name, value)',
    '  click <ref> [none|navigation|network-idle] [timeoutMs]',
    '  click-at <x> <y>                               click at pixel coordinates (canvas elements)',
    '  drag <x1> <y1> <x2> <y2>                      drag from (x1,y1) to (x2,y2)',
    '  fill <ref> <value>',
    '  type <text>                                    type into focused element (no ref needed)',
    '  select <ref> <value> [--assert-text <text>] [--assert-value <value>] [--timeout <ms>]',
    '  upload <ref> <path> [path2...]                 attach local file(s) to a file input',
    '  upload <path> [path2...] | upload --cancel      answer the page\'s open file chooser',
    '  pick <value> [value2...] | pick --cancel|--clear  answer the open field picker (select, date, time, colour…)',
    '  set-clipboard <text>                           write text to page clipboard',
    '  get-clipboard                                  read clipboard text content',
    '  paste <text>                                   set clipboard + trigger Ctrl/Cmd+V',
    '  screenshot [--annotated|-a] [--png]            capture screenshot (JPEG default, --png for lossless)',
    '  screenshot --full [--scale css|device] [--name <name>]',
    '                                                 the whole scrollable page (over 2000 px: several images, in order);',
    '                                                 --scale device keeps the device\'s pixels; --name keeps it as a file',
    '  screenshot-region <x> <y> <width> <height> [--png]',
    '  screenshot-region --ref <@eN> [--padding <px>] [--png]',
    '  screenshot-region --selector <css-selector> [--padding <px>] [--png]',
    '  console [limit] [level]',
    '  window-resize <width> <height>',
    '  network [limit] [status]',
    '  wait <selector|text|url|network-idle> <value?> [timeoutMs]',
    '  key <key> [modifiers]',
    '  downloads [list|wait] [limit|timeoutMs]',
    '  scroll <up|down|left|right> [amount]',
    '  back',
    '  forward',
    '  evaluate <expression>',
    '  focus [windowId]                               focus existing browser window (no new window)',
    '  windows',
    '  release [windowId|all]                         dismiss agent overlay (user keeps browsing)',
    '  close [windowId]                               close & destroy the browser window',
    '  hide [windowId]                                hide the window (keeps state, "open" re-shows)',
    '  navigate <url> --device <phone|tablet|desktop>  open the page as a phone (Pixel 7) or tablet (Galaxy Tab S9)',
    '  device <phone|tablet|desktop>                  make the session that device (keeps cookies and sign-ins)',
    '  emulate-media [--color-scheme light|dark] [--reduced-motion reduce|no-preference] [--forced-colors active|none]',
    '                [--contrast more|no-preference] [--media screen|print]   (value "default" or "reset" undoes)',
    '  network-state <online|offline>                 take the session offline (every request fails)',
    ...PARITY_HELP_LINES,
    '  check-edits                                    after changes by hand came into the chat: loads the page and says which are in the code',
    '  start-video [gif|webm] [--name <file>] [--fps <n>] [--size <w>x<h>]   record the page (GIF by default)',
    '  video-chapter <title> [--description <text>] [--duration <ms>]       chapter card in the recording',
    '  stop-video                                     save the recording; the step links the file',
    '  start-tracing                                  keep each step with a picture, requests and console',
    '  stop-tracing                                   save the trace (index.html viewer + trace.har)',
    '',
    'Batching (string mode, semicolon-separated, stops after navigation commands):',
    '  fill @e1 user@example.com; fill @e2 password123; click @e3',
    '',
    'Array mode (JSON array input, no batch splitting/tokenization):',
    '  ["evaluate", "var x = 1; var y = 2; x + y"]',
    '  ["paste", "Name\\tAge\\nAlice\\t30"]',
    '',
    'Examples:',
    '  navigate https://example.com',
    '  click @e12',
    '  click-at 350 200',
    '  drag 100 200 300 400',
    '  fill @e5 user@example.com',
    '  type Hello World',
    '  upload @e3 /path/to/file.pdf',
    '  set-clipboard Name\\tAge\\nAlice\\t30',
    '  get-clipboard',
    '  paste Name\\tAge\\nAlice\\t30',
    '  scroll down 800',
    '  evaluate document.title',
    '  screenshot --annotated',
    '  screenshot --png',
    '  screenshot --full --name checkout-page',
    '  screenshot-region --ref @e9 --padding 12',
    '  screenshot-region --selector div[data-testid="chart"]',
    '  console 100 warn',
    '  window-resize 1280 720',
    '  network 50 failed',
    '  wait network-idle 8000',
    '  key Enter',
    '  downloads wait 15000',
    '  focus',
    '  focus browser-1',
    '  windows',
    '  navigate http://localhost:3000 --device phone',
    '  emulate-media --color-scheme dark',
    '  network-state offline',
    '  start-video webm --fps 15',
    '  video-chapter "Checkout" --description "Pays with the test card"',
    '  stop-video',
  ].join('\n');
}

function formatNodeLine(
  node: {
    ref: string;
    role: string;
    name: string;
    value?: string;
    description?: string;
    focused?: boolean;
    checked?: boolean;
    disabled?: boolean;
  },
  options?: { includeState?: boolean },
): string {
  let line = `  ${node.ref} [${node.role}] "${node.name}"`;
  if (node.value !== undefined) line += ` value="${node.value}"`;
  if (options?.includeState !== false) {
    if (node.focused) line += ' (focused)';
    if (node.checked) line += ' (checked)';
    if (node.disabled) line += ' (disabled)';
  }
  if (node.description) line += ` — ${node.description}`;
  return line;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

function formatPercent(numerator: number, denominator: number): string {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return '0.0%';
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function shortText(text: string, max = 160): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max - 1)}…`;
}

function statusBucket(status: number): '2xx' | '3xx' | '4xx' | '5xx' | 'other' {
  if (status >= 200 && status < 300) return '2xx';
  if (status >= 300 && status < 400) return '3xx';
  if (status >= 400 && status < 500) return '4xx';
  if (status >= 500 && status < 600) return '5xx';
  return 'other';
}

async function safeEvaluate<T>(fns: BrowserPaneFns, expression: string): Promise<T | null> {
  try {
    const value = await fns.evaluate(expression);
    return value as T;
  } catch {
    return null;
  }
}

async function getPageMetrics(fns: BrowserPaneFns): Promise<BrowserPageMetrics | null> {
  return safeEvaluate<BrowserPageMetrics>(
    fns,
    `(() => {
      const doc = document.documentElement;
      const body = document.body;
      const scrollWidth = Math.max(doc?.scrollWidth || 0, body?.scrollWidth || 0, window.innerWidth || 0);
      const scrollHeight = Math.max(doc?.scrollHeight || 0, body?.scrollHeight || 0, window.innerHeight || 0);
      const viewportWidth = window.innerWidth || 0;
      const viewportHeight = window.innerHeight || 0;
      const scrollX = window.scrollX || window.pageXOffset || 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const active = document.activeElement;
      // Focus inside an open shadow root reports the host; look through to the field itself.
      let field = active;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      return {
        url: window.location.href,
        title: document.title || '',
        viewportWidth,
        viewportHeight,
        documentWidth: scrollWidth,
        documentHeight: scrollHeight,
        scrollX,
        scrollY,
        maxScrollX: Math.max(0, scrollWidth - viewportWidth),
        maxScrollY: Math.max(0, scrollHeight - viewportHeight),
        activeElementTag: active?.tagName?.toLowerCase() || '',
        activeElementRole: active?.getAttribute?.('role') || '',
        activeElementId: active?.id || '',
        activeElementName: active?.getAttribute?.('name') || active?.getAttribute?.('aria-label') || active?.textContent?.trim?.().slice(0, 80) || '',
        activeElementIsPassword: !!field && (
          field.type === 'password'
          || /password/i.test(field.getAttribute?.('autocomplete') || '')
          || (window.getComputedStyle(field).webkitTextSecurity || 'none') !== 'none'
        ),
      };
    })()`
  );
}

function describeActive(metrics: BrowserPageMetrics | null): string {
  if (!metrics) return 'unknown';
  const tag = metrics.activeElementTag || 'unknown';
  const id = metrics.activeElementId ? `#${metrics.activeElementId}` : '';
  const role = metrics.activeElementRole ? ` role=${metrics.activeElementRole}` : '';
  const name = metrics.activeElementName ? ` "${shortText(metrics.activeElementName, 60)}"` : '';
  return `${tag}${id}${role}${name}`;
}

const ACTIONABLE_AX_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'checkbox',
  'radio',
  'switch',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'option',
  'slider',
  'spinbutton',
  'listbox',
]);

function countActionableNodes(nodes: Array<{ role: string; disabled?: boolean }>): number {
  return nodes.filter((node) => ACTIONABLE_AX_ROLES.has((node.role || '').toLowerCase()) && !node.disabled).length;
}

/**
 * Hands a blocking security challenge to the user, the only one who can solve it: drops
 * the agent overlay and brings the window up. Returns the line saying what happened.
 */
async function handChallengeToUser(fns: BrowserPaneFns, provider?: string): Promise<string> {
  // The same takeover state as Take over (BRW-03): the agent's next call waits until the user hands it back
  if (fns.takeover) {
    try {
      await fns.takeover({ op: 'challenge', reason: `Complete the security check${provider && provider !== 'none' ? ` (${provider})` : ''} on this page, then press Done.` });
      return 'The page is handed to the user to complete the verification check; your next browser call waits until they press Done.';
    } catch {
      // Fall back to showing the window
    }
  }
  await fns.releaseControl();
  try {
    await fns.focusWindow();
    return 'Browser shown — please complete the verification check.';
  } catch {
    return 'The browser window could not be shown — ask the user to open it and complete the verification check.';
  }
}

/** Evidence too weak to hand the page over (e.g. a visible Turnstile widget) only earns a note. */
function suspectedChallengeNote(challenge: Awaited<ReturnType<BrowserPaneFns['detectChallenge']>>): string | undefined {
  return challenge.suspected ? `Note: the page may show a verification widget (${challenge.provider}).` : undefined;
}

function summarizeWindows(windows: Awaited<ReturnType<BrowserPaneFns['listWindows']>>): string {
  const visible = windows.filter((w) => w.isVisible).length;
  const locked = windows.filter((w) => !!w.boundSessionId).length;
  const withOverlay = windows.filter((w) => !!w.agentControlActive).length;
  return `total=${windows.length}, visible=${visible}, locked=${locked}, overlays=${withOverlay}`;
}

function getOpenVisibilitySettleTimeoutMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override)) {
    return Math.max(100, override);
  }
  const envValue = Number(process.env.NEXGILE_BROWSER_OPEN_SETTLE_TIMEOUT_MS);
  if (Number.isFinite(envValue) && envValue > 0) {
    return Math.max(100, envValue);
  }
  return 1500;
}

function getOpenVisibilitySettlePollMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override)) {
    return Math.max(25, override);
  }
  const envValue = Number(process.env.NEXGILE_BROWSER_OPEN_SETTLE_POLL_MS);
  if (Number.isFinite(envValue) && envValue > 0) {
    return Math.max(25, envValue);
  }
  return 100;
}

async function waitForForegroundOpenVisibility(args: {
  fns: BrowserPaneFns;
  instanceId: string;
  timeoutMs?: number;
  pollMs?: number;
}): Promise<{
  windows: Awaited<ReturnType<BrowserPaneFns['listWindows']>>;
  win: Awaited<ReturnType<BrowserPaneFns['listWindows']>>[number] | undefined;
  settledByWait: boolean;
  usedFocusFallback: boolean;
}> {
  const timeoutMs = getOpenVisibilitySettleTimeoutMs(args.timeoutMs);
  const pollMs = getOpenVisibilitySettlePollMs(args.pollMs);
  const started = Date.now();

  const readWindowState = async () => {
    const windows = await args.fns.listWindows();
    const win = windows.find((w) => w.id === args.instanceId);
    return { windows, win };
  };

  let state = await readWindowState();
  while (Date.now() - started < timeoutMs) {
    if (!state.win || state.win.isVisible) {
      return {
        ...state,
        settledByWait: true,
        usedFocusFallback: false,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    state = await readWindowState();
  }

  let usedFocusFallback = false;
  if (state.win && !state.win.isVisible) {
    try {
      await args.fns.focusWindow(args.instanceId);
      usedFocusFallback = true;
      state = await readWindowState();
    } catch {
      // Keep existing state if focus fallback fails; caller output will surface visibility.
    }
  }

  return {
    ...state,
    settledByWait: false,
    usedFocusFallback,
  };
}

function formatLifecycleResultLine(result: BrowserLifecycleActionResult): string {
  if (result.action === 'noop') {
    return [
      'No window state changed.',
      result.reason ? `Reason: ${result.reason}` : undefined,
      result.requestedInstanceId ? `Requested window: ${result.requestedInstanceId}` : undefined,
    ].filter(Boolean).join(' ');
  }

  const affected = result.affectedIds.length > 0 ? result.affectedIds.join(', ') : 'none';
  const resolved = result.resolvedInstanceId ?? 'none';
  return [
    `Action: ${result.action}`,
    `resolved=${resolved}`,
    `affected=[${affected}]`,
    result.requestedInstanceId ? `requested=${result.requestedInstanceId}` : undefined,
  ].filter(Boolean).join(', ');
}

const MAX_LISTED_SCREENSHOT_TARGETS = 50;

/** Rounded pixel value, or undefined when metadata (which crosses RPC) holds no finite number. */
function toPx(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined;
}

function formatScreenshotTarget(target: unknown): string {
  const { ref, role, name, box, clickPoint } = (target ?? {}) as {
    ref?: unknown;
    role?: unknown;
    name?: unknown;
    box?: { width?: unknown; height?: unknown };
    clickPoint?: { x?: unknown; y?: unknown };
  };
  let line = typeof ref === 'string' ? ref : '?';
  if (typeof role === 'string' && role) line += ` ${role}`;
  if (typeof name === 'string' && name.trim()) line += ` "${shortText(name, 40)}"`;
  const x = toPx(clickPoint?.x);
  const y = toPx(clickPoint?.y);
  if (x !== undefined && y !== undefined) line += ` at (${x},${y})`;
  const width = toPx(box?.width);
  const height = toPx(box?.height);
  if (width !== undefined && height !== undefined) line += ` ${width}x${height}`;
  return line;
}

/** The longest side of one part of a full-page screenshot (BRW-14): any provider takes it, at full size. */
export const BROWSER_SCREENSHOT_PART_MAX_SIDE = 2000;

/** The order a full-page screenshot's parts come in. */
function describePartOrder(parts: Array<{ area: { x: number; y: number } }>): string {
  const columns = new Set(parts.map(part => part.area.x)).size;
  const rows = new Set(parts.map(part => part.area.y)).size;
  if (columns === 1) return 'top to bottom';
  if (rows === 1) return 'left to right';
  return 'row by row, left to right then top to bottom';
}

/**
 * One short line per known screenshot metadata field; unknown fields are skipped.
 * Annotated captures carry up to 100 targets, which cost ~15k tokens as pretty JSON.
 */
function formatScreenshotMetadata(metadata: Record<string, unknown> | undefined): string[] {
  if (!metadata) return [];
  const lines: string[] = [];

  const viewport = metadata.viewport as { width?: number; height?: number; dpr?: number } | undefined;
  if (viewport?.width && viewport?.height) {
    lines.push(`Viewport: ${viewport.width}x${viewport.height} @ DPR ${viewport.dpr ?? 1}`);
  }

  const region = metadata.region as { x?: unknown; y?: unknown; width?: unknown; height?: unknown } | undefined;
  const [regionX, regionY, regionWidth, regionHeight] = [region?.x, region?.y, region?.width, region?.height].map(toPx);
  if (regionX !== undefined && regionY !== undefined && regionWidth !== undefined && regionHeight !== undefined) {
    lines.push(`Captured region: (${regionX},${regionY}) ${regionWidth}x${regionHeight}`);
  }

  if (Array.isArray(metadata.warnings)) {
    for (const warning of metadata.warnings) lines.push(`Warning: ${String(warning)}`);
  }
  if (metadata.annotationPartial === true) lines.push('Annotation incomplete');

  const action = metadata.action as { tool?: unknown; ref?: unknown; status?: unknown; timestamp?: unknown } | undefined;
  if (typeof action?.tool === 'string') {
    const parts = [action.tool, action.ref, action.status].filter((part) => typeof part === 'string' && part);
    const time = typeof action.timestamp === 'number' ? new Date(action.timestamp) : undefined;
    const at = time && !Number.isNaN(time.getTime()) ? ` at ${time.toISOString()}` : '';
    lines.push(`Last action: ${parts.join(' ')}${at}`);
  }

  if (Array.isArray(metadata.targets)) {
    const targets = metadata.targets;
    lines.push(`Annotated targets: ${targets.length}${targets.length > 0 ? ' ("at" is the click point)' : ''}`);
    for (const target of targets.slice(0, MAX_LISTED_SCREENSHOT_TARGETS)) {
      lines.push(`  ${formatScreenshotTarget(target)}`);
    }
    if (targets.length > MAX_LISTED_SCREENSHOT_TARGETS) {
      lines.push(`  …${targets.length - MAX_LISTED_SCREENSHOT_TARGETS} more targets (use snapshot or find)`);
    }
  }

  return lines;
}

const NAVIGATION_COMMANDS = new Set([
  'navigate',
  'click',
  'mouse-click',
  'back',
  'forward',
]);

function decodeEscapes(input: string): string {
  return input.replace(/\\(.)/g, (_match, ch: string) => {
    if (ch === 'n') return '\n';
    if (ch === 't') return '\t';
    if (ch === 'r') return '\r';
    if (ch === '"') return '"';
    if (ch === "'") return "'";
    if (ch === '\\') return '\\';
    if (ch === ';') return ';';
    return `\\${ch}`;
  });
}

const UNCLOSED_QUOTE_ERROR = 'Parse error: unclosed quote in browser_tool command. '
  + 'An argument that starts with a quote must end with the same quote (escape inner quotes with \\, or use array mode).';

/**
 * Quote rule shared by splitBatchCommands and tokenizeCommand, so plain-text
 * apostrophes (`fill @e5 Don't do this`) stay literal:
 * - A quote at the start of a token (start of input, after whitespace or a `;`
 *   separator) opens a span that closes only at the same quote followed by
 *   whitespace, `;` or the end of input. The tokenizer strips these quotes.
 * - Any other quote is literal and kept. When the same quote recurs before the
 *   token ends, the span between still protects `;` from batch splitting, so
 *   unquoted selectors like `div[data-x='a;b']` survive.
 *
 * Returns the index of the closing quote, or -1: unclosed at a token start,
 * literal elsewhere.
 */
function findClosingQuote(input: string, openIndex: number, atTokenStart: boolean): number {
  const quote = input[openIndex];
  for (let i = openIndex + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (!atTokenStart && /\s/.test(ch)) return -1;
    if (ch !== quote) continue;
    if (!atTokenStart) return i;
    const next = input[i + 1];
    if (next === undefined || next === ';' || /\s/.test(next)) return i;
  }
  return -1;
}

/**
 * `evaluate` takes JavaScript, and in a command line its script is taken as written: from after the
 * word to the first `;` outside the script's strings, template literals, regular expressions,
 * comments and brackets (or to the end). Only the command language's `\;` becomes `;`. The argument
 * quote rule above is not applied to a script: it removed the quotes of `' | '` and `' => '`, broke
 * `'\n'` and split `(() => { a; b })()` at its own `;`, so such scripts never ran.
 */
const EVALUATE_WORD = 'evaluate';

/** Whether an `evaluate` command starts at `index` (the word, then a space or the end). */
function evaluateAt(input: string, index: number): boolean {
  if (input.slice(index, index + EVALUATE_WORD.length).toLowerCase() !== EVALUATE_WORD) return false;
  const after = input[index + EVALUATE_WORD.length];
  return after === undefined || /\s/.test(after);
}

/** Characters after which a `/` starts a regular expression rather than dividing. */
const REGEX_AFTER_CHARS = new Set('(,=:[!&|?{};+-*%<>~^'.split(''));
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

/** Whether the `/` at `index` starts a regular expression: what comes before it decides. */
function regexCanStart(input: string, index: number, start: number): boolean {
  let i = index - 1;
  while (i >= start && /\s/.test(input[i]!)) i -= 1;
  if (i < start) return true;
  const previous = input[i]!;
  if (REGEX_AFTER_CHARS.has(previous)) return true;
  if (!/[A-Za-z0-9_$]/.test(previous)) return false;
  let wordStart = i;
  while (wordStart > start && /[A-Za-z0-9_$]/.test(input[wordStart - 1]!)) wordStart -= 1;
  return REGEX_AFTER_WORDS.has(input.slice(wordStart, i + 1));
}

/** Index of the `/` that closes the regular expression opening at `open`, or `open` when it is a division. */
function endOfRegex(input: string, open: number): number {
  let inClass = false;
  for (let i = open + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '\n') return open;
    if (inClass) {
      if (ch === ']') inClass = false;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === '/') return i;
  }
  return open;
}

/** Index of the quote or backtick that closes the string opening at `open`, or the input's length. */
function endOfQuoted(input: string, open: number): number {
  const quote = input[open];
  for (let i = open + 1; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (quote === '`' && ch === '$' && input[i + 1] === '{') {
      i = scanScript(input, i + 2, '}');
      continue;
    }
    if (ch === quote) return i;
  }
  return input.length;
}

/**
 * Where JavaScript that starts at `start` ends: the index of `closer` (`;` for a script, `}` for a
 * template literal's `${…}`) outside its strings, template literals, regular expressions, comments
 * and brackets, or the input's length.
 */
function scanScript(input: string, start: number, closer: ';' | '}'): number {
  let depth = 0;
  for (let i = start; i < input.length; i += 1) {
    const ch = input[i]!;
    if (ch === '\\') {
      // An escape outside a string (the command language's `\;`) keeps its character
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      i = endOfQuoted(input, i);
      continue;
    }
    if (ch === '/') {
      const next = input[i + 1];
      if (next === '/') {
        const lineEnd = input.indexOf('\n', i);
        if (lineEnd === -1) return input.length;
        i = lineEnd;
      } else if (next === '*') {
        const close = input.indexOf('*/', i + 2);
        if (close === -1) return input.length;
        i = close + 1;
      } else if (regexCanStart(input, i, start)) {
        i = endOfRegex(input, i);
      }
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0 && ch === closer) return i;
      depth = Math.max(0, depth - 1);
    } else if (ch === ';' && closer === ';' && depth === 0) {
      return i;
    }
  }
  return input.length;
}

/** The script of an `evaluate` command line, from the text after the word. */
function evaluateScript(rest: string): string {
  const text = rest.trim();
  if (!text) return '';
  // One quoted argument holding the whole script (`evaluate "document.title + ';' + location.href"`)
  // is read as before: its quotes go and the escapes inside are read
  if ((text[0] === '"' || text[0] === "'") && findClosingQuote(text, 0, true) === text.length - 1) {
    return tokenizeArguments(text)[0] ?? '';
  }
  // The command language's `\;` is a `;`; every other character is the script's own
  return text.replace(/\\[\\;]/g, pair => (pair === '\\;' ? ';' : pair));
}

export function splitBatchCommands(input: string): string[] {
  const commands: string[] = [];
  let current = '';
  let atTokenStart = true;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    // An `evaluate` command runs to the first `;` outside its script's own strings and brackets
    if (current.trim() === '' && evaluateAt(input, i)) {
      const end = scanScript(input, i + EVALUATE_WORD.length, ';');
      commands.push(input.slice(i, end).trim());
      current = '';
      atTokenStart = true;
      i = end; // the separator: the loop steps past it
      continue;
    }

    if (ch === '\\') {
      // Keep escapes verbatim; tokenizeCommand decodes them.
      current += input.slice(i, i + 2);
      i += 1;
      atTokenStart = false;
      continue;
    }

    if (ch === '"' || ch === "'") {
      const close = findClosingQuote(input, i, atTokenStart);
      if (close === -1 && atTokenStart) throw new Error(UNCLOSED_QUOTE_ERROR);
      const end = close === -1 ? i : close;
      current += input.slice(i, end + 1);
      i = end;
      atTokenStart = false;
      continue;
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed.length > 0) commands.push(trimmed);
      current = '';
      atTokenStart = true;
      continue;
    }

    current += ch;
    atTokenStart = /\s/.test(ch);
  }

  const trimmed = current.trim();
  if (trimmed.length > 0) commands.push(trimmed);
  return commands;
}

export function tokenizeCommand(input: string): string[] {
  // `evaluate <script>`: the script is one part, as written (see evaluateScript)
  const start = input.length - input.trimStart().length;
  if (evaluateAt(input, start)) {
    const name = input.slice(start, start + EVALUATE_WORD.length);
    const script = evaluateScript(input.slice(start + EVALUATE_WORD.length));
    return script ? [name, script] : [name];
  }
  return tokenizeArguments(input);
}

/** A command line's words under the quote rule of findClosingQuote, escapes read. */
function tokenizeArguments(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let tokenStarted = false;

  const pushCurrent = () => {
    if (!tokenStarted) return;
    tokens.push(decodeEscapes(current));
    current = '';
    tokenStarted = false;
  };

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;

    if (ch === '\\') {
      // Keep the escape pair; decodeEscapes resolves it when the token ends.
      current += input.slice(i, i + 2);
      i += 1;
      tokenStarted = true;
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (tokenStarted) {
        // Mid-token quotes are literal (their `;` protection only matters when splitting).
        current += ch;
        continue;
      }
      const close = findClosingQuote(input, i, true);
      if (close === -1) throw new Error(UNCLOSED_QUOTE_ERROR);
      current += input.slice(i + 1, close);
      i = close;
      tokenStarted = true;
      continue;
    }

    if (/\s/.test(ch)) {
      pushCurrent();
      continue;
    }

    current += ch;
    tokenStarted = true;
  }

  pushCurrent();
  return tokens;
}

interface ParsedSelectCommand {
  ref: string;
  value: string;
  assertText?: string;
  assertValue?: string;
  timeoutMs: number;
}

function parseSelectCommand(parts: string[]): ParsedSelectCommand {
  const ref = parts[1];
  if (!ref) throw new Error('select requires ref and value. Example: select @e3 optionValue');

  const tokens = parts.slice(2);
  const valueTokens: string[] = [];
  let assertText: string | undefined;
  let assertValue: string | undefined;
  let timeoutMs = 2000;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === '--assert-text') {
      const next = tokens[i + 1];
      if (!next) throw new Error('select --assert-text requires a value. Example: select @e3 CNAME --assert-text Target');
      assertText = next;
      i += 1;
      continue;
    }
    if (token === '--assert-value') {
      const next = tokens[i + 1];
      if (!next) throw new Error('select --assert-value requires a value. Example: select @e3 CNAME --assert-value CNAME');
      assertValue = next;
      i += 1;
      continue;
    }
    if (token === '--timeout') {
      const next = tokens[i + 1];
      if (!next) throw new Error('select --timeout requires milliseconds. Example: select @e3 CNAME --timeout 3000');
      const parsed = Number(next);
      if (Number.isNaN(parsed)) throw new Error(`Invalid select timeout "${next}". Expected a number.`);
      timeoutMs = Math.max(100, parsed);
      i += 1;
      continue;
    }
    valueTokens.push(token);
  }

  const value = valueTokens.join(' ').trim();
  if (!value) throw new Error('select requires ref and value. Example: select @e3 optionValue');

  return { ref, value, assertText, assertValue, timeoutMs };
}

function includesNormalized(haystack: string | undefined, needle: string): boolean {
  const h = (haystack ?? '').trim().toLowerCase();
  const n = needle.trim().toLowerCase();
  if (!h || !n) return false;
  return h.includes(n);
}

async function verifySelectResult(args: {
  fns: BrowserPaneFns;
  ref: string;
  selectedValue: string;
  assertText?: string;
  assertValue?: string;
  timeoutMs: number;
}): Promise<{
  selectedRefMatched: boolean;
  assertTextMatched: boolean;
  assertValueMatched: boolean;
  elapsedMs: number;
}> {
  const { fns, ref, selectedValue, assertText, assertValue, timeoutMs } = args;
  const started = Date.now();
  const pollMs = 120;

  let selectedRefMatched = false;
  let assertTextMatched = false;
  let assertValueMatched = false;

  while (Date.now() - started <= timeoutMs) {
    const snapshot = await fns.snapshot();
    const selectedNode = snapshot.nodes.find((n) => n.ref === ref);

    selectedRefMatched = !!selectedNode
      && (
        includesNormalized(selectedNode.value, selectedValue)
        || includesNormalized(selectedNode.name, selectedValue)
      );

    if (assertText) {
      assertTextMatched = snapshot.nodes.some((n) =>
        includesNormalized(n.name, assertText)
        || includesNormalized(n.value, assertText)
        || includesNormalized(n.description, assertText)
      );
    } else {
      assertTextMatched = true;
    }

    if (assertValue) {
      const selectedNodeMatches = !!selectedNode
        && (
          includesNormalized(selectedNode.value, assertValue)
          || includesNormalized(selectedNode.name, assertValue)
          || includesNormalized(selectedNode.description, assertValue)
        );

      const anyNodeMatches = snapshot.nodes.some((n) =>
        includesNormalized(n.value, assertValue)
        || includesNormalized(n.name, assertValue)
        || includesNormalized(n.description, assertValue)
      );

      assertValueMatched = selectedNodeMatches || anyNodeMatches;
    } else {
      assertValueMatched = true;
    }

    const strongMatch = selectedRefMatched || assertValueMatched;
    const assertionsOk = assertTextMatched && assertValueMatched;
    if (strongMatch && assertionsOk) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  return {
    selectedRefMatched,
    assertTextMatched,
    assertValueMatched,
    elapsedMs: Date.now() - started,
  };
}


/**
 * Run a browser_tool call in one of the task's browser sessions (BRW-02): `browserSession` names it
 * (default "main"). A call on a session that ended since the last one (closed by the user in the
 * Browser panel, or lost with its browser) starts it over and says so first; a call whose session
 * is lost while it runs fails with what to do next.
 */
export async function executeBrowserToolCommand(args: {
  command: string | string[];
  fns: BrowserPaneFns;
  sessionId: string;
  platform?: NodeJS.Platform;
  browserSession?: string;
  /** Read the page's address when the result has a screenshot (BRW-15: is it the app running here?). */
  pageUrlWithImage?: boolean;
}): Promise<BrowserCommandResult> {
  args = { ...args, command: normalizeBrowserCommand(args.command) };
  const name = normalizeBrowserSessionName(args.browserSession);
  if (!isValidBrowserSessionName(name)) {
    throw new Error(`"${name}" is not a browser session name: use a letter, then up to 31 letters, digits, "-" or "_" (or leave "session" out for "main").`);
  }
  let fns = args.fns;
  if (name !== DEFAULT_BROWSER_SESSION) {
    if (!fns.forSession) {
      throw new Error(`This browser has a single session: call without "session" (or with "main") to use it. Named sessions such as "${name}" need the built-in browser (Settings > Browser).`);
    }
    fns = fns.forSession(name);
  }

  const ended = fns.takeSessionEnd ? await fns.takeSessionEnd({ consume: true }).catch(() => null) : null;
  // While the user has the session (Take over, a request, a security check), the call waits (BRW-03);
  // while they paused the agent's calls, it waits for Step or Resume (BRW-04)
  const gateNotes = isHelpCommand(args.command) ? [] : await passBrowserGates(fns, name, heldCallOf(args.command));
  const notes = [
    ...(ended ? [browserSessionStartsOverNote(name, ended.reason)] : []),
    ...gateNotes,
  ];
  // A dialog holds the page (BRW-11): its scripts wait, so a call that needs the page would hang.
  // Say what the page asks instead, and how to answer it.
  const watchCards = !!fns.pageCards && reachesPage(args.command) && !answersPageCard(args.command);
  if (watchCards) {
    const open = await readPageCard(fns);
    if (isBlockingPageCard(open)) {
      const health = fns.takePageHealth ? await fns.takePageHealth().catch(() => null) : null;
      return redactResult(fns, { output: [...notes, blockedByDialogNote(open), ...(health ? [health] : [])].join('\n\n'), appendReleaseHint: false });
    }
  }
  let result: BrowserCommandResult;
  try {
    const run = executeBrowserCommandIn({ ...args, fns });
    result = watchCards ? await untilDialogOpens(run, fns, args.command) : await run;
  } catch (error) {
    const lost = fns.takeSessionEnd ? await fns.takeSessionEnd({ consume: false }).catch(() => null) : null;
    if (lost?.reason === 'lost') {
      throw new Error(browserSessionLostError(name, lost.detail ?? (error instanceof Error ? error.message : String(error))));
    }
    // A navigation the page's "Leave this page?" question stopped fails: say so with the error
    const card = watchCards ? await readPageCard(fns) : null;
    if (card && error instanceof Error) error.message = `${error.message}\n\n${describePageCardForAgent(card)}`;
    // An error that quotes the page (an evaluate, an assertion) never shows a value typed by name
    if (fns.redactSecrets && error instanceof Error) error.message = await fns.redactSecrets(error.message).catch(() => error.message);
    throw error;
  }
  if (args.pageUrlWithImage && result.image) {
    const href = await fns.evaluate('location.href').catch(() => undefined);
    if (typeof href === 'string') result = { ...result, pageUrl: href };
  }
  // A card the call opened (or one still open) ends the result, with how to answer it (BRW-11)
  const card = watchCards && !result.dialogOpened ? await readPageCard(fns) : null;
  // Every result that reaches a page ends with what went wrong there since the last one (BRW-06)
  const health = fns.takePageHealth && reachesPage(args.command) ? await fns.takePageHealth().catch(() => null) : null;
  // What a person changed by hand on the page is not in the code (SHW-5): the agent would take it for the code's page
  const byHand = fns.pageEdits && looksAtPage(args.command) ? await fns.pageEdits.onPage().catch(() => 0) : 0;
  if (byHand > 0) notes.push(changedByHandNote(byHand));
  if (notes.length === 0 && !health && !card) return redactResult(fns, result);
  const output = [...notes, result.output, ...(card ? [describePageCardForAgent(card)] : []), ...(health ? [health] : [])].join('\n\n');
  return redactResult(fns, { ...result, output });
}

/** The page's open card, or null (none, no cards here, or the browser could not say). */
async function readPageCard(fns: BrowserPaneFns): Promise<BrowserPageCard | null> {
  if (!fns.pageCards) return null;
  const status: BrowserPageCardStatus | null = await fns.pageCards({ op: 'status' }).catch(() => null);
  return status?.card ?? null;
}

/** `upload <path>` / `upload --cancel` (no ref) and `pick` answer a card: they run while one is open. */
function answersPageCard(command: string | string[]): boolean {
  const parts = Array.isArray(command) ? command : tokenizeCommand(command.trim());
  const name = parts[0]?.toLowerCase();
  if (name === 'pick') return true;
  return name === 'upload' && !!parts[1] && !parts[1].startsWith('@');
}

/** How often a running call looks whether the page opened a dialog (tests shorten it). */
function pageCardPollMs(): number {
  const env = Number(process.env.NEXGILE_BROWSER_CARD_POLL_MS);
  return Number.isFinite(env) && env > 0 ? env : 150;
}

/**
 * Runs a call until it ends or the page opens a dialog. A click whose handler calls `confirm()`
 * cannot end before the dialog is answered, and the dialog waits for the agent: the result then
 * says what the page asks, and the call finishes on its own once the dialog is answered.
 */
async function untilDialogOpens(run: Promise<BrowserCommandResult>, fns: BrowserPaneFns, command: string | string[]): Promise<BrowserCommandResult> {
  let settled = false;
  const finished = run.finally(() => { settled = true; });
  const opened = (async (): Promise<BrowserCommandResult | null> => {
    while (!settled) {
      await sleep(pageCardPollMs());
      if (settled) return null;
      const card = await readPageCard(fns);
      if (isBlockingPageCard(card) && !settled) {
        const what = Array.isArray(command) ? command[0] : command.trim();
        return {
          output: `The page opened a dialog while running "${shortText(what ?? '', 80)}", and waits for an answer before the command can finish.\n${describePageCardForAgent(card)}`,
          appendReleaseHint: false,
          dialogOpened: true,
        };
      }
    }
    return null;
  })();
  const first = await Promise.race([finished.then(r => ({ r })), opened.then(o => (o ? { o } : null))]);
  if (first && 'o' in first) {
    finished.catch(() => {}); // it ends once the dialog is answered; nobody waits for it
    return first.o;
  }
  if (first && 'r' in first) return first.r;
  return finished;
}

/**
 * `browser_handle_dialog` (BRW-11): answer the page's dialog (or print request) in one of the
 * task's browser sessions, then say what the page shows now.
 */
export async function executeBrowserDialogAnswer(args: {
  accept: unknown;
  promptText?: unknown;
  browserSession?: string;
  fns: BrowserPaneFns;
}): Promise<{ output: string }> {
  const name = normalizeBrowserSessionName(args.browserSession);
  if (!isValidBrowserSessionName(name)) {
    throw new Error(`"${name}" is not a browser session name: use a letter, then up to 31 letters, digits, "-" or "_" (or leave "session" out for "main").`);
  }
  if (typeof args.accept !== 'boolean') throw new Error('browser_handle_dialog needs accept: true or false.');
  let fns = args.fns;
  if (name !== DEFAULT_BROWSER_SESSION) {
    if (!fns.forSession) throw new Error(`This browser has a single session: call without "session" (or with "main") to use it.`);
    fns = fns.forSession(name);
  }
  if (!fns.pageCards) throw new Error('This browser shows no page dialogs here: the page answers them itself.');
  // Like every call: it waits while the user has the session (BRW-03) or paused the agent (BRW-04)
  const gateNotes = await passBrowserGates(fns, name, { command: 'handle_dialog' });
  let status: BrowserPageCardStatus;
  try {
    status = await fns.pageCards({
      op: 'dialog',
      accept: args.accept,
      ...(typeof args.promptText === 'string' ? { promptText: args.promptText } : {}),
    });
  } catch (error) {
    // The user may have answered it while they had the page: say so with the error
    if (gateNotes.length > 0 && error instanceof Error) error.message = [...gateNotes, error.message].join('\n\n');
    throw error;
  }
  if (!status.exists) throw new Error(`The "${name}" browser session is not open.`);
  const parts = [...gateNotes, status.result ?? 'Answered the dialog.'];
  // The page runs again: give it a moment, then say where it is and what it asks next
  await sleep(250);
  const metrics = await Promise.race([getPageMetrics(fns), sleep(2_000).then(() => null)]);
  if (metrics) parts.push(`Page: ${metrics.title ? `"${shortText(metrics.title, 80)}" ` : ''}${metrics.url}`);
  const next = await readPageCard(fns);
  if (next) parts.push(describePageCardForAgent(next));
  const health = fns.takePageHealth ? await fns.takePageHealth().catch(() => null) : null;
  if (health) parts.push(health);
  return { output: (await redactResult(fns, { output: parts.join('\n'), appendReleaseHint: false })).output };
}

/**
 * A result with every test-account value typed by name (BRW-12) replaced by `[NAME]`: a snapshot, an
 * evaluate or a console line that echoes one never puts it in the transcript.
 */
async function redactResult(fns: BrowserPaneFns, result: BrowserCommandResult): Promise<BrowserCommandResult> {
  if (!fns.redactSecrets || !result.output) return result;
  const output = await fns.redactSecrets(result.output).catch(() => result.output);
  return output === result.output ? result : { ...result, output };
}

/** Commands whose result reaches no page, so it has no page-health line. */
const NO_PAGE_COMMANDS = new Set(['--help', '-h', 'help', 'release', 'close', 'hide', 'windows', 'route-list', 'tabs']);

/** Whether a call (one command or a batch) acts on or reads a page. */
const LOOKS: ReadonlySet<string> = new Set(['snapshot', 'find', 'screenshot', 'screenshot-region', 'evaluate', 'verify-element', 'verify-text', 'verify-list', 'verify-value']);
/** Whether a call reads what the page shows. */
function looksAtPage(command: string | string[]): boolean {
  if (Array.isArray(command)) return LOOKS.has(command[0]?.toLowerCase() ?? '');
  return command.split(';').some(part => LOOKS.has(part.trim().split(/\s+/)[0]?.toLowerCase() ?? ''));
}

export const changedByHandNote = (count: number): string =>
  `A person changed ${count === 1 ? 'one thing' : `${count} things`} by hand on this page and has not sent ${count === 1 ? 'it' : 'them'} yet. The page shows ${count === 1 ? 'it' : 'them'}, the code does not have ${count === 1 ? 'it' : 'them'}. Leave ${count === 1 ? 'it' : 'them'} to the person.`;

/** `check-edits` in words: what is in the code now, and what is not, with what the page has instead. */
export function describePageEditChecks(checks: PageEditCheck[] | null): string {
  if (!checks || checks.length === 0) return 'No changes by hand were sent from this browser.';
  const done = checks.filter(one => one.isSame).length;
  const lines = checks.map(({ edit, isSame, now, wanted }, at) => {
    const name = [edit.target.tagName, edit.target.name && JSON.stringify(edit.target.name)].filter(Boolean).join(' ');
    if (isSame) return `${at + 1}. ok: ${name}: ${edit.what}`;
    return `${at + 1}. not yet: ${name}: ${edit.what}: ${now === undefined ? 'the element was not found on the page' : `the page has ${JSON.stringify(shortText(now, 200))}`}${wanted === undefined ? '' : `, wanted is ${JSON.stringify(shortText(wanted, 200))}`}`;
  });
  return [
    done === checks.length ? `All ${done} changes by hand are in the code: the page was loaded again and shows them.` : `${done} of ${checks.length} changes by hand are in the code. The page was loaded again for this.`,
    ...lines,
  ].join('\n');
}

function reachesPage(command: string | string[]): boolean {
  const names = Array.isArray(command)
    ? [command[0]]
    : splitBatchCommands(command.trim()).map(part => tokenizeCommand(part)[0]);
  return names.some(name => !!name && !NO_PAGE_COMMANDS.has(name.toLowerCase()));
}

/**
 * A `browser_tool` command as the runtime takes it. A JSON array sent as a string
 * (`"[\"evaluate\", \"document.title\"]"`) is array mode: told to "use array mode" after an
 * unclosed quote, DeepSeek wrote the array that way, and four page checks of one turn failed to
 * parse. No browser command starts with `[`, so a string that is a JSON array of strings is one.
 */
export function normalizeBrowserCommand(command: unknown): string | string[] {
  if (Array.isArray(command)) return command.map(String);
  if (typeof command !== 'string') return '';
  const trimmed = command.trim();
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.length > 0 && parsed.every(part => typeof part === 'string')) return parsed;
    } catch {
      // Not JSON: read as a command line, which reports what is wrong with it
    }
  }
  return command;
}

/**
 * The command names a `browser_tool` call runs, lower-cased, in order: the first word of each
 * batch part, or the array's first element (array mode). For the mode and permission checks.
 */
export function browserCommandNames(input: unknown): string[] {
  const command = normalizeBrowserCommand(input);
  if (Array.isArray(command)) return command.length > 0 ? [String(command[0]).trim().toLowerCase()] : [];
  if (typeof command !== 'string' || !command.trim()) return [];
  try {
    return splitBatchCommands(command.trim()).map(part => (tokenizeCommand(part.trim())[0] ?? '').toLowerCase()).filter(Boolean);
  } catch {
    // An unclosed quote: the call fails to parse anyway; its first word still names a command
    return [command.trim().split(/\s+/)[0]!.toLowerCase()];
  }
}

function isHelpCommand(command: string | string[]): boolean {
  const first = (Array.isArray(command) ? command[0] : command.trim().split(/\s+/)[0])?.toLowerCase();
  return !first || first === '--help' || first === '-h' || first === 'help';
}

/** How often a waiting call looks again whether the user handed the session back. */
function takeoverPollMs(): number {
  const env = Number(process.env.NEXGILE_BROWSER_TAKEOVER_POLL_MS);
  return Number.isFinite(env) && env > 0 ? env : 400;
}

/** How long a call waits while the user has the session (30 minutes; tests shorten it). */
function userControlWaitMs(): number {
  const env = Number(process.env.NEXGILE_BROWSER_TAKEOVER_WAIT_MS);
  return Number.isFinite(env) && env > 0 ? env : BROWSER_TAKEOVER_MAX_MINUTES * 60_000;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits while the user has the session, up to 30 minutes, and returns the note for how they
 * handed it back (undefined when they never had it). Fails when they keep it the whole time.
 */
async function waitForUserControl(fns: BrowserPaneFns, name: string, call?: Omit<BrowserHeldCall, 'since'>): Promise<string | undefined> {
  if (!fns.takeover) return undefined;
  // The waiting call names itself, so the panel can say what the agent waits to do (BRW-13)
  const ask: BrowserTakeoverAction = call ? { op: 'status', awaiting: call } : { op: 'status' };
  let status: BrowserTakeoverStatus = await fns.takeover(ask);
  if (status.takeover) {
    const waitMs = userControlWaitMs();
    const deadline = Date.now() + waitMs;
    while (status.takeover && Date.now() < deadline) {
      await sleep(takeoverPollMs());
      status = await fns.takeover(ask);
    }
    if (status.takeover) throw new Error(browserTakeoverWaitTimeoutError(name, Math.max(1, Math.round(waitMs / 60_000))));
  }
  if (!status.ended) return undefined;
  const consumed = await fns.takeover({ op: 'consume' });
  return consumed.ended ? browserTakeoverHandBackNote(name, consumed.ended) : undefined;
}

/** How long a call waits at Pause (30 minutes; tests shorten it). */
function pauseWaitMs(): number {
  const env = Number(process.env.NEXGILE_BROWSER_PAUSE_WAIT_MS);
  return Number.isFinite(env) && env > 0 ? env : BROWSER_PAUSE_WAIT_MINUTES * 60_000;
}

/** The call Pause would hold, from a browser_tool command (the first of a batch). */
function heldCallOf(command: string | string[]): Omit<BrowserHeldCall, 'since'> {
  if (Array.isArray(command)) return describeBrowserHeldCommand(command);
  const first = splitBatchCommands(command.trim())[0] ?? '';
  return describeBrowserHeldCommand(tokenizeCommand(first));
}

/**
 * Pause (BRW-04): when the user paused the agent's calls on this session, the call waits in front of
 * the browser until Step lets it through or Resume ends the pause, up to 30 minutes. Returns how it
 * passed (undefined when nothing was paused). Fails when the user closed the session meanwhile, or
 * kept it paused the whole time.
 */
async function waitAtPause(fns: BrowserPaneFns, name: string, call: Omit<BrowserHeldCall, 'since'>): Promise<'step' | 'resume' | undefined> {
  if (!fns.takeover) return undefined;
  // A browser from before Pause answers without a gate: nothing waits
  const first = await fns.takeover({ op: 'gate', call }).catch(() => null);
  if (!first?.gate) return undefined;
  if (first.gate.pass) return first.gate.how;
  const holdId = first.gate.holdId;
  const waitMs = pauseWaitMs();
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await sleep(takeoverPollMs());
    const status = await fns.takeover({ op: 'gate', call, holdId });
    if (!status.exists) throw new Error(browserPauseClosedError(name));
    if (!status.gate) return undefined;
    if (status.gate.pass) return status.gate.how;
  }
  await fns.takeover({ op: 'unhold', holdId }).catch(() => undefined);
  throw new Error(browserPauseWaitTimeoutError(name, Math.max(1, Math.round(waitMs / 60_000))));
}

/**
 * Everything between a call and the browser, in order: the user having the session (BRW-03), then
 * Pause (BRW-04). A call Pause let go waits again if the user took the session over meanwhile, but
 * never at Pause twice. Returns the notes the result starts with.
 */
async function passBrowserGates(fns: BrowserPaneFns, name: string, call: Omit<BrowserHeldCall, 'since'>): Promise<string[]> {
  const notes: string[] = [];
  const handedBack = await waitForUserControl(fns, name, call);
  if (handedBack) notes.push(handedBack);
  const how = await waitAtPause(fns, name, call);
  if (how) {
    notes.push(browserPausePassNote(name, how));
    const again = await waitForUserControl(fns, name, call);
    if (again) notes.push(again);
  }
  return notes;
}

/**
 * `browser_request_takeover` (BRW-03): hands the session to the user with the agent's reason and
 * waits until they press Done or Skip, send a message, close the panel, or the time runs out. Done
 * and a run-out request come with a fresh snapshot and what the page did while the user had it.
 */
export async function executeBrowserTakeoverRequest(args: {
  reason: unknown;
  timeoutMinutes?: unknown;
  /** BRW-09: record what the user does as a journey test, saved in the chat's e2e folder on Done. */
  record?: unknown;
  /** The journey's name (its file is `e2e/<name>.spec.ts`); else named after the page it starts on. */
  name?: unknown;
  browserSession?: string;
  fns: BrowserPaneFns;
}): Promise<{ output: string }> {
  const name = normalizeBrowserSessionName(args.browserSession);
  if (!isValidBrowserSessionName(name)) {
    throw new Error(`"${name}" is not a browser session name: use a letter, then up to 31 letters, digits, "-" or "_" (or leave "session" out for "main").`);
  }
  const reason = normalizeBrowserTakeoverReason(args.reason);
  if (!reason) throw new Error('browser_request_takeover needs a reason: what the user should do in the browser.');
  let fns = args.fns;
  if (name !== DEFAULT_BROWSER_SESSION) {
    if (!fns.forSession) throw new Error(`This browser has a single session: call without "session" (or with "main") to use it.`);
    fns = fns.forSession(name);
  }
  if (!fns.takeover) {
    throw new Error('Nobody can take over this browser: the user cannot hand it back from here. Tell the user in the chat what you need instead.');
  }

  // Pause holds this call too (BRW-04)
  await waitAtPause(fns, name, { command: 'request_takeover' });
  const minutes = browserTakeoverMinutes(args.timeoutMinutes);
  const startedAt = Date.now();
  const expiresAt = startedAt + minutes * 60_000;
  // A starts-over note for this session belongs to its next browser call, not to this one
  const record = args.record === true
    ? { ...(typeof args.name === 'string' && args.name.trim() ? { name: args.name.replace(/\s+/g, ' ').trim().slice(0, 80) } : {}) }
    : undefined;
  let status = await fns.takeover({ op: 'request', reason, expiresAt, ...(record ? { record } : {}) });
  while (status.exists && status.takeover?.kind === 'request' && !status.ended) {
    if (Date.now() >= (status.takeover.expiresAt ?? expiresAt)) {
      const lastInput = status.takeover.lastUserInputAt ?? 0;
      const keep = Date.now() - lastInput < BROWSER_TAKEOVER_STILL_DRIVING_MS;
      // A recording the user is still making is waited for, up to the longest wait (then it is saved as it is)
      if (record && keep && Date.now() - startedAt < BROWSER_TAKEOVER_MAX_MINUTES * 60_000) {
        await sleep(takeoverPollMs());
        status = await fns.takeover({ op: 'status' });
        continue;
      }
      status = await fns.takeover({ op: 'expire', keep: keep && !record });
      if (keep && !record) return { output: browserTakeoverRequestResult({ name, reason, minutes, outcome: 'still-driving' }) };
      break;
    }
    await sleep(takeoverPollMs());
    status = await fns.takeover({ op: 'status' });
  }

  if (!status.exists) return { output: browserTakeoverRequestResult({ name, reason, minutes, outcome: 'closed' }) };
  const consumed = await fns.takeover({ op: 'consume' });
  const ended = consumed.ended ?? status.ended;
  if (!ended) {
    // The request was replaced (the user pressed Take over meanwhile): it is theirs now
    return { output: browserTakeoverRequestResult({ name, reason, minutes, outcome: 'still-driving' }) };
  }
  const requestText = browserTakeoverRequestResult({ name, reason, minutes, outcome: { end: ended.end, by: ended.by, ...(ended.holder ? { holder: ended.holder } : {}) } });
  const text = record ? `${requestText}\n\n${browserTakeoverRecordingResult(ended.recording)}` : requestText;
  if (ended.end === 'skipped') return { output: text };

  // Done or run out: the page as it is now, and what it did while the user had it
  const parts = [text];
  try {
    const snapshot = await executeBrowserCommandIn({ command: 'snapshot', fns, sessionId: '' });
    parts.push(snapshot.output);
  } catch (error) {
    parts.push(`(No snapshot: ${error instanceof Error ? error.message : String(error)}. Take one before going on.)`);
  }
  // What the page did while the user had it: the session's page-health line (BRW-06)
  const health = fns.takePageHealth ? await fns.takePageHealth().catch(() => null) : null;
  if (health) parts.push(health);
  return { output: parts.join('\n\n') };
}

async function executeBrowserCommandIn(args: {
  command: string | string[];
  fns: BrowserPaneFns;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<BrowserCommandResult> {
  // Array mode: no batch splitting, pass directly to single command execution
  if (Array.isArray(args.command)) {
    if (args.command.length === 0) {
      throw new Error('Missing command. Use "--help" to see supported browser_tool commands.');
    }
    return executeCommandAsStep(args);
  }

  // String mode: existing behavior unchanged
  const trimmed = args.command.trim();
  if (!trimmed) {
    throw new Error('Missing command. Use "--help" to see supported browser_tool commands.');
  }

  const commands = splitBatchCommands(trimmed);
  if (commands.length === 0) {
    throw new Error('Missing command. Use "--help" to see supported browser_tool commands.');
  }
  if (commands.length > 1) {
    return executeBatchCommands({ ...args, commands });
  }

  // Run the split command so a stray separator (`click @e1;`) never reaches the tokenizer.
  return executeCommandAsStep({ ...args, command: commands[0]! });
}

/**
 * One command as a step of the Browser panel's step rail (BRW-05): the browser is told it starts
 * and how it ended. The rail is the user's view only, so telling it never fails the command.
 */
async function executeCommandAsStep(args: {
  command: string | string[];
  fns: BrowserPaneFns;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<BrowserCommandResult> {
  const { fns } = args;
  const parts = Array.isArray(args.command) ? args.command : tokenizeCommand(args.command.trim());
  if (!fns.recordStep || !isBrowserStepCommand(parts)) return executeSingleCommand(args);
  const startedAt = Date.now();
  const started = await fns.recordStep({ op: 'start', command: parts }).catch(() => null);
  const finish = (ok: boolean, error?: string) =>
    fns.recordStep!({ op: 'finish', id: started?.id, command: parts, startedAt, ok, ...(error ? { error } : {}) }).catch(() => null);
  try {
    const result = await executeSingleCommand(args);
    await finish(true);
    return result;
  } catch (error) {
    await finish(false, error instanceof Error ? error.message : String(error));
    throw error;
  }
}

async function executeBatchCommands(args: {
  commands: string[];
  fns: BrowserPaneFns;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<BrowserCommandResult> {
  const outputs: string[] = [];
  let lastImage: BrowserCommandImage | undefined;
  let appendReleaseHint = false;

  for (let i = 0; i < args.commands.length; i++) {
    const command = args.commands[i]!;
    let result: BrowserCommandResult;
    try {
      result = await executeCommandAsStep({ ...args, command });
    } catch (error) {
      // Keep what the earlier commands did: the agent needs it, and a password fill's output line is
      // what lets the host redact the stored input. Same error object (its code survives); the
      // failing command itself is not quoted, as it may hold the value.
      if (outputs.length === 0 || !(error instanceof Error)) throw error;
      error.message = `${outputs.join('\n')}\n\nCommand ${i + 1} of ${args.commands.length} failed: ${error.message}`;
      throw error;
    }

    outputs.push(result.output);
    if (result.image) lastImage = result.image;
    if (result.appendReleaseHint) appendReleaseHint = true;

    const batchCmd = tokenizeCommand(command)[0]?.toLowerCase();
    if (batchCmd && NAVIGATION_COMMANDS.has(batchCmd) && i < args.commands.length - 1) {
      outputs.push(`(stopped batch after "${batchCmd}" — page may have changed, re-snapshot before continuing)`);
      break;
    }
  }

  return {
    output: outputs.join('\n'),
    appendReleaseHint,
    image: lastImage,
  };
}

async function executeSingleCommand(args: {
  command: string | string[];
  fns: BrowserPaneFns;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<BrowserCommandResult> {
  // Array mode: use parts directly, no parsing needed
  const parts = Array.isArray(args.command)
    ? args.command
    : tokenizeCommand(args.command.trim());
  const cmd = parts[0]?.toLowerCase();

  if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
    return { output: getBrowserToolHelp(), appendReleaseHint: false };
  }

  const { fns } = args;

  if (cmd === 'open') {
    const foreground = parts.includes('--foreground') || parts.includes('-f');
    const windowsBefore = await fns.listWindows();
    const result = await fns.openPanel({ background: !foreground });

    let windowsAfter = await fns.listWindows();
    let win = windowsAfter.find((w) => w.id === result.instanceId);
    let settledByWait = true;
    let usedFocusFallback = false;

    if (foreground) {
      const visibilityResult = await waitForForegroundOpenVisibility({
        fns,
        instanceId: result.instanceId,
      });
      windowsAfter = visibilityResult.windows;
      win = visibilityResult.win;
      settledByWait = visibilityResult.settledByWait;
      usedFocusFallback = visibilityResult.usedFocusFallback;
    }

    const reused = windowsBefore.some((w) => w.id === result.instanceId);
    const mode = foreground ? 'foreground' : 'background';

    const lines = [
      `Opened in-app browser window in ${mode} (instance: ${result.instanceId})`,
      `Window state: ${reused ? 'reused existing window' : 'created new window'}`,
      `Session windows: ${summarizeWindows(windowsAfter)}`,
    ];
    if (foreground) {
      lines.push(`Visibility settle: ${settledByWait ? 'wait-loop' : 'timeout'}${usedFocusFallback ? ' + focus retry' : ''}`);
    }
    if (win) {
      lines.push(
        `Visible: ${win.isVisible}, ownerType: ${win.ownerType}, boundSessionId: ${win.boundSessionId ?? 'none'}`,
      );
    }

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'navigate') {
    const { device, rest } = takeDeviceFlag(parts.slice(1));
    const url = rest.join(' ').trim();
    if (!url) throw new Error('navigate requires a URL. Example: navigate https://example.com');
    // The session becomes the device first, so the page loads as it (BRW-10)
    let deviceLine: string | undefined;
    if (device) {
      if (!fns.emulation) throw new Error('--device is not available here: this browser cannot emulate devices.');
      deviceLine = (await fns.emulation({ op: 'device', device })).text;
    }

    const before = await getPageMetrics(fns);
    const started = Date.now();
    const result = await fns.navigate(url);
    const elapsedMs = Date.now() - started;
    const after = await getPageMetrics(fns);
    const failed = await fns.getNetworkLogs({ limit: 200, status: 'failed' });

    // Check for security challenge after navigation
    const challenge = await fns.detectChallenge();
    if (challenge.detected) {
      const handOff = await handChallengeToUser(fns, challenge.provider);
      return {
        output: [
          `Security verification detected (${challenge.provider}).`,
          `Signals: ${challenge.signals.join(', ')}`,
          `URL: ${result.url}`,
          '',
          handOff,
          'After verification, run "snapshot" to continue.',
        ].join('\n'),
        appendReleaseHint: false,
      };
    }

    const lines = [
      `Navigated to: ${result.url}`,
      ...(deviceLine ? [deviceLine] : []),
      `Title: ${result.title}`,
      `Elapsed: ${elapsedMs}ms`,
      `URL changed: ${before ? before.url !== result.url : 'unknown'}`,
      `Recent failed requests: ${failed.length}`,
    ];
    if (after) {
      lines.push(`Viewport: ${after.viewportWidth}x${after.viewportHeight}, scroll=(${after.scrollX}, ${after.scrollY})`);
    }
    const challengeNote = suspectedChallengeNote(challenge);
    if (challengeNote) lines.push(challengeNote);
    // Test accounts the agent may type by name, a sign-in the session opened with (BRW-12)
    for (const note of result.notes ?? []) lines.push('', note);

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'snapshot') {
    const snapshot = await fns.snapshot();
    const roles = new Map<string, number>();
    let focusedRef: string | null = null;
    let disabledCount = 0;
    for (const node of snapshot.nodes) {
      roles.set(node.role, (roles.get(node.role) ?? 0) + 1);
      if (node.focused && !focusedRef) focusedRef = node.ref;
      if (node.disabled) disabledCount += 1;
    }

    const roleSummary = Array.from(roles.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([role, count]) => `${role}:${count}`)
      .join(', ');

    const lines: string[] = [
      `URL: ${snapshot.url}`,
      `Title: ${snapshot.title}`,
      `Elements: ${snapshot.nodes.length}${roleSummary ? ` (${roleSummary})` : ''}`,
      `Focused ref: ${focusedRef ?? 'none'}, disabled: ${disabledCount}`,
      '',
      `Elements (${snapshot.nodes.length}):`,
    ];
    for (const node of snapshot.nodes) {
      lines.push(formatNodeLine(node));
    }

    const actionableCount = countActionableNodes(snapshot.nodes);
    const nearEmpty = snapshot.nodes.length === 0 || actionableCount <= 2;

    if (nearEmpty) {
      // A sparse view is worth a challenge check, but sparseness itself is no evidence: open
      // menus, consent screens and error cards are sparse too. Only the detector's verdict counts.
      const challenge = await fns.detectChallenge();
      if (challenge.detected) {
        const handOff = await handChallengeToUser(fns, challenge.provider);

        // Auto-take screenshot for visual confirmation
        let screenshotImage: BrowserCommandImage | undefined;
        try {
          const screenshotResult = await fns.screenshot({ format: 'jpeg' });
          const buf = screenshotResult.imageBuffer;
          if (buf && buf.length > 0) {
            screenshotImage = {
              data: buf.toString('base64'),
              mimeType: 'image/jpeg',
              sizeBytes: buf.length,
            };
          }
        } catch {
          // Screenshot failure shouldn't block the challenge warning
        }

        const challengeLines = [
          `Security verification detected (${challenge.provider}).`,
          `Signals: ${challenge.signals.join(', ')}`,
          `URL: ${snapshot.url}`,
          '',
          `Detected only ${actionableCount} actionable element(s) out of ${snapshot.nodes.length} accessibility nodes.`,
          handOff,
          'After verification, run "snapshot" to continue.',
        ];

        return {
          output: challengeLines.join('\n'),
          appendReleaseHint: false,
          image: screenshotImage,
        };
      }

      const challengeNote = suspectedChallengeNote(challenge);
      if (challengeNote) lines.push('', challengeNote);

      if (snapshot.nodes.length === 0) {
        lines.push('');
        lines.push('No accessibility elements were detected on this view.');
        lines.push('This can happen on canvas-heavy/custom UIs. Try: evaluate <js>, click-at <x> <y>, type <text>, screenshot --annotated.');
      }
    }

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'find') {
    const query = parts.slice(1).join(' ').trim();
    if (!query) throw new Error('find requires a search query. Example: find login button');

    const snapshot = await fns.snapshot();
    const queryLower = query.toLowerCase();
    const keywords = queryLower.split(/\s+/).filter(Boolean);

    const scored = snapshot.nodes
      .map((node) => {
        const haystack = [node.role, node.name, node.value, node.description]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!keywords.every((kw) => haystack.includes(kw))) return null;
        let score = 0;
        for (const kw of keywords) {
          if ((node.name ?? '').toLowerCase().includes(kw)) score += 3;
          if ((node.role ?? '').toLowerCase().includes(kw)) score += 2;
          if ((node.value ?? '').toLowerCase().includes(kw)) score += 1;
          if ((node.description ?? '').toLowerCase().includes(kw)) score += 1;
        }
        return { node, score };
      })
      .filter((x): x is { node: typeof snapshot.nodes[number]; score: number } => !!x)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 0) {
      return {
        output: `No elements found matching "${query}" (searched ${snapshot.nodes.length} elements).\nTry a broader search or run "snapshot" to see all elements.`,
        appendReleaseHint: true,
      };
    }

    const lines: string[] = [
      `Found ${scored.length} element(s) matching "${query}" from ${snapshot.nodes.length} scanned elements:`,
    ];
    for (const { node, score } of scored.slice(0, 20)) {
      lines.push(`${formatNodeLine(node, { includeState: false })} (score=${score})`);
    }
    if (scored.length > 20) {
      lines.push(`  ... and ${scored.length - 20} more. Narrow your search.`);
    }
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'click') {
    const ref = parts[1];
    if (!ref) throw new Error('click requires a ref. Example: click @e1');
    const waitForRaw = parts[2] as 'none' | 'navigation' | 'network-idle' | undefined;
    const timeoutRaw = parts[3];
    const waitFor = waitForRaw && ['none', 'navigation', 'network-idle'].includes(waitForRaw)
      ? waitForRaw
      : undefined;
    if (waitForRaw && !waitFor) {
      throw new Error('click waitFor must be one of: none, navigation, network-idle');
    }
    const timeoutMs = timeoutRaw ? Number(timeoutRaw) : undefined;
    if (timeoutRaw && Number.isNaN(timeoutMs)) {
      throw new Error(`Invalid click timeout "${timeoutRaw}". Expected a number.`);
    }

    const before = await getPageMetrics(fns);
    const started = Date.now();
    const clicked = await fns.click(ref, { waitFor, timeoutMs });
    const elapsedMs = Date.now() - started;
    const after = await getPageMetrics(fns);

    const urlChanged = before && after ? before.url !== after.url : false;

    // Check challenge after click regardless of URL change (same-URL challenges are common)
    const challenge = await fns.detectChallenge();
    if (challenge.detected) {
      const handOff = await handChallengeToUser(fns, challenge.provider);
      return {
        output: [
          `Clicked element ${ref} — security challenge detected (${challenge.provider}).`,
          `URL changed: ${urlChanged}`,
          `Signals: ${challenge.signals.join(', ')}`,
          '',
          handOff,
          'After verification, run "snapshot" to continue.',
        ].join('\n'),
        appendReleaseHint: false,
      };
    }

    const lines = [
      `Clicked element ${ref}${waitFor ? ` (waitFor=${waitFor})` : ''}`,
      `Elapsed: ${elapsedMs}ms`,
      `URL changed: ${urlChanged}`,
      `Active element: ${describeActive(after)}`,
    ];
    if (before && after) {
      lines.push(`Scroll Y: ${Math.round(before.scrollY)} → ${Math.round(after.scrollY)}`);
    }
    // A DOM-event click acts like element.click(); say why the mouse could not be used.
    if (clicked?.via === 'script') {
      lines.push(`Clicked with DOM events instead of the mouse${clicked.note ? `: ${clicked.note}` : ''}.`);
    }
    if (clicked?.popup) lines.push(clicked.popup);
    const challengeNote = suspectedChallengeNote(challenge);
    if (challengeNote) lines.push(challengeNote);

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'click-at') {
    const xRaw = parts[1];
    const yRaw = parts[2];
    if (!xRaw || !yRaw) throw new Error('click-at requires x and y coordinates. Example: click-at 350 200');
    const x = Number(xRaw);
    const y = Number(yRaw);
    if (Number.isNaN(x) || Number.isNaN(y)) {
      throw new Error('click-at coordinates must be numbers. Example: click-at 350 200');
    }

    const before = await getPageMetrics(fns);
    const started = Date.now();
    await fns.clickAt(x, y);
    const elapsedMs = Date.now() - started;
    const after = await getPageMetrics(fns);

    const lines = [
      `Clicked at coordinates (${x}, ${y})`,
      `Elapsed: ${elapsedMs}ms`,
      `Within viewport: ${before ? x >= 0 && y >= 0 && x <= before.viewportWidth && y <= before.viewportHeight : 'unknown'}`,
      `Active element: ${describeActive(after)}`,
    ];
    if (before && after) {
      lines.push(`Scroll Y: ${Math.round(before.scrollY)} → ${Math.round(after.scrollY)}`);
    }

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'drag') {
    const x1Raw = parts[1];
    const y1Raw = parts[2];
    const x2Raw = parts[3];
    const y2Raw = parts[4];
    if (!x1Raw || !y1Raw || !x2Raw || !y2Raw) {
      throw new Error('drag requires 4 coordinates: x1 y1 x2 y2. Example: drag 100 200 300 400');
    }
    const x1 = Number(x1Raw);
    const y1 = Number(y1Raw);
    const x2 = Number(x2Raw);
    const y2 = Number(y2Raw);
    if (Number.isNaN(x1) || Number.isNaN(y1) || Number.isNaN(x2) || Number.isNaN(y2)) {
      throw new Error('drag coordinates must be numbers. Example: drag 100 200 300 400');
    }

    const before = await getPageMetrics(fns);
    const started = Date.now();
    await fns.drag(x1, y1, x2, y2);
    const elapsedMs = Date.now() - started;
    const after = await getPageMetrics(fns);

    const distance = Math.round(Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2));
    const lines = [
      `Dragged from (${x1}, ${y1}) to (${x2}, ${y2})`,
      `Distance: ${distance}px`,
      `Elapsed: ${elapsedMs}ms`,
      `Active element: ${describeActive(after)}`,
    ];
    if (before && after) {
      lines.push(`Scroll Y: ${Math.round(before.scrollY)} → ${Math.round(after.scrollY)}`);
    }

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'fill') {
    const ref = parts[1];
    const value = parts.slice(2).join(' ');
    if (!ref || value === undefined) throw new Error('fill requires ref and value. Example: fill @e5 hello world');

    const before = await getPageMetrics(fns);
    const { account, maxLength } = (await fns.fill(ref, value)) ?? {};
    const after = await getPageMetrics(fns);

    // fill focuses its target, so the focused field afterwards is the one filled. Echo the
    // value only when that field is known not to be a password, so secrets stay out of transcripts.
    // A test account's name is said to have been replaced: read as typed, it was reported as a failure.
    // A field with a maxlength holds the start of a longer value (and no half of an emoji).
    const held = maxLength === undefined ? value : value.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, '');
    const summary = after?.activeElementIsPassword
      ? [`${PASSWORD_FILL_MARKER} ${ref} (${account ? valueOfAccount(account) : `${value.length} characters`})`]
      : account
        ? [`Filled element ${ref} with ${valueOfAccount(account)}`]
        : after
          ? [`Filled element ${ref} with "${held}"`, `Value length: ${held.length} characters`]
          : [`Filled element ${ref} (${value.length} characters)`];
    if (maxLength !== undefined) summary.push(`The field takes at most ${maxLength} characters: the rest was not typed, as with a keyboard.`);

    return {
      output: [
        ...summary,
        `Active element before: ${describeActive(before)}`,
        `Active element after: ${describeActive(after)}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'type') {
    const text = parts.slice(1).join(' ');
    if (!text) throw new Error('type requires text. Example: type Hello World');

    const before = await getPageMetrics(fns);
    const account = (await fns.type(text))?.account;
    const after = await getPageMetrics(fns);

    return {
      output: [
        after?.activeElementIsPassword
          ? `${PASSWORD_TEXT_MARKER} (${account ? valueOfAccount(account) : `${text.length} characters`})`
          : account
            ? `Typed ${valueOfAccount(account)} into focused element`
            : `Typed ${text.length} characters into focused element`,
        `Active element before: ${describeActive(before)}`,
        `Active element after: ${describeActive(after)}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'select') {
    const parsed = parseSelectCommand(parts);
    const { ref, value, assertText, assertValue, timeoutMs } = parsed;

    await fns.select(ref, value);
    const after = await getPageMetrics(fns);
    const verification = await verifySelectResult({
      fns,
      ref,
      selectedValue: value,
      assertText,
      assertValue,
      timeoutMs,
    });

    const warnings: string[] = [];
    if (!verification.selectedRefMatched) {
      warnings.push('selected control did not reflect requested value in accessibility snapshot');
    }
    if (assertText && !verification.assertTextMatched) {
      warnings.push(`assert-text did not match: "${assertText}"`);
    }
    if (assertValue && !verification.assertValueMatched) {
      warnings.push(`assert-value did not match: "${assertValue}"`);
    }

    const verificationStatus = warnings.length === 0 ? 'verified' : 'warning';

    return {
      output: [
        `Selected "${value}" in element ${ref} (${verificationStatus})`,
        `Verification: selectedRefMatched=${verification.selectedRefMatched}, assertTextMatched=${verification.assertTextMatched}, assertValueMatched=${verification.assertValueMatched}`,
        `Verification time: ${verification.elapsedMs}ms (timeout=${timeoutMs}ms)`,
        ...(warnings.length > 0
          ? [
            `Warning: select interaction succeeded but effective form state could not be fully verified.`,
            ...warnings.map((warning) => `- ${warning}`),
            'Tip: retry with --assert-text and/or --assert-value targeting downstream field changes.',
          ]
          : []),
        `Value length: ${value.length} characters`,
        `Active element after: ${describeActive(after)}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  // The page's open file chooser (BRW-11): `upload <path…>` or `upload --cancel`, without a ref
  if (cmd === 'upload' && parts[1] && !parts[1].startsWith('@')) {
    if (!fns.pageCards) throw new Error('upload needs a ref here: upload @e3 /path/to/file.pdf');
    const cancel = parts[1] === '--cancel';
    const status = await fns.pageCards({ op: 'upload', paths: cancel ? [] : parts.slice(1) });
    return { output: status.result ?? (cancel ? 'Cancelled the file chooser.' : 'Set the files.'), appendReleaseHint: true };
  }

  // The open field picker (BRW-11): a select's option (value or label), a date, time or colour
  if (cmd === 'pick') {
    if (!fns.pageCards) throw new Error('pick answers a field picker card, which this browser does not show. Use select or fill.');
    const values = parts.slice(1);
    if (values.length === 0) throw new Error('pick needs a value. Example: pick 2026-11-10, pick "United Kingdom", pick --cancel');
    const open = await readPageCard(fns);
    if (!open || open.type !== 'field') throw new Error('No field picker is open. Click a select, date, time or colour field first, or use select/fill.');
    let value: string | string[] | null;
    if (values[0] === '--cancel') value = null;
    else if (values[0] === '--clear') value = '';
    else value = resolvePickValue(open, values);
    const status = await fns.pageCards({ op: 'pick', value });
    return { output: status.result ?? 'Set the field.', appendReleaseHint: true };
  }

  if (cmd === 'upload') {
    const ref = parts[1];
    const filePaths = parts.slice(2);
    if (!ref || filePaths.length === 0) {
      throw new Error('upload requires ref and file path(s). Example: upload @e3 /path/to/file.pdf');
    }

    await fns.upload(ref, filePaths);
    const after = await getPageMetrics(fns);
    const fileList = filePaths.length === 1
      ? filePaths[0]
      : `${filePaths.length} files:\n${filePaths.map((p) => `  - ${p}`).join('\n')}`;

    return {
      output: [
        `Uploaded ${fileList} to element ${ref}`,
        `Active element after: ${describeActive(after)}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'set-clipboard') {
    const text = parts.slice(1).join(' ');
    if (!text) throw new Error('set-clipboard requires text. Example: set-clipboard Hello World');
    await fns.setClipboard(text);

    const lineCount = text.length === 0 ? 0 : text.split(/\r?\n/).length;
    const tabCount = (text.match(/\t/g) ?? []).length;

    return {
      output: [
        `Clipboard set (${text.length} characters)`,
        `Lines: ${lineCount}, tabs: ${tabCount}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'get-clipboard') {
    const text = await fns.getClipboard();
    if (!text) {
      return { output: '(empty clipboard)', appendReleaseHint: true };
    }

    const lineCount = text.split(/\r?\n/).length;
    const tabCount = (text.match(/\t/g) ?? []).length;
    const preview = text.length > 800 ? `${text.slice(0, 800)}\n... (truncated preview)` : text;

    return {
      output: [
        `Clipboard content (${text.length} chars, ${lineCount} lines, ${tabCount} tabs):`,
        preview,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'paste') {
    const text = parts.slice(1).join(' ');
    if (!text) throw new Error('paste requires text. Example: paste Hello World');
    await fns.setClipboard(text);
    const platform = args.platform ?? process.platform;
    const isMac = platform === 'darwin';
    await fns.sendKey({ key: 'v', modifiers: [isMac ? 'meta' : 'control'] });
    const after = await getPageMetrics(fns);

    const lineCount = text.length === 0 ? 0 : text.split(/\r?\n/).length;
    const tabCount = (text.match(/\t/g) ?? []).length;

    return {
      output: [
        after?.activeElementIsPassword ? `${PASSWORD_TEXT_MARKER} (${text.length} characters)` : `Pasted ${text.length} characters`,
        `Shortcut used: ${isMac ? 'Cmd+V' : 'Ctrl+V'}`,
        `Lines: ${lineCount}, tabs: ${tabCount}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'screenshot') {
    const annotate = parts.includes('--annotated') || parts.includes('-a');
    const usePng = parts.includes('--png');
    const format = usePng ? 'png' as const : 'jpeg' as const;
    const fullPage = parts.includes('--full') || parts.includes('--full-page');
    const valueOf = (flag: string): string | undefined => {
      const at = parts.indexOf(flag);
      return at >= 0 ? parts[at + 1] : undefined;
    };
    const scaleArg = valueOf('--scale');
    if (scaleArg !== undefined && scaleArg !== 'css' && scaleArg !== 'device') {
      throw new Error('screenshot --scale takes css or device.');
    }
    const nameArg = valueOf('--name');
    if (parts.includes('--name') && (!nameArg || nameArg.startsWith('--'))) throw new Error('screenshot --name needs a name, such as --name login-page.');
    if (fullPage && annotate) throw new Error('screenshot --full cannot be annotated: take the full page, then screenshot --annotated where you need refs.');

    const started = Date.now();
    const result = await fns.screenshot({
      annotate,
      format,
      ...(fullPage ? { fullPage: true } : {}),
      ...(scaleArg ? { scale: scaleArg } : {}),
      ...(nameArg ? { name: nameArg } : {}),
    });
    const elapsedMs = Date.now() - started;
    const buf = result.imageBuffer;
    const base64 = buf.toString('base64');
    if (!buf || buf.length === 0 || !base64) {
      throw new Error('Screenshot capture returned empty image data. Try waiting for page load (browser_tool wait network-idle), then retry browser_tool screenshot.');
    }

    const ext = result.imageFormat === 'jpeg' ? 'JPG' : 'PNG';
    const mimeOf = (fmt: 'png' | 'jpeg') => fmt === 'jpeg' ? 'image/jpeg' as const : 'image/png' as const;
    const shotParts = result.parts && result.parts.length > 1 ? result.parts : undefined;
    const size = result.pageSize;
    const lines: string[] = [];
    if (shotParts && size) {
      lines.push(`Screenshot of the full page (${size.width}x${size.height} px) in ${shotParts.length} parts, ${describePartOrder(shotParts)}. Each part is at most ${BROWSER_SCREENSHOT_PART_MAX_SIDE} px on a side, so you see it at full size:`);
      shotParts.forEach(({ area }, index) => lines.push(`- Part ${index + 1}: x ${area.x}–${area.x + area.width}, y ${area.y}–${area.y + area.height}`));
      if (result.totalParts && result.totalParts > shotParts.length) {
        const last = shotParts[shotParts.length - 1]!.area;
        lines.push(`Not covered: the page below y ${last.y + last.height} (the page needs ${result.totalParts} parts; at most ${shotParts.length} are taken). Scroll there and take a screenshot to see it.`);
      }
    } else if (fullPage && size) {
      lines.push(`Screenshot of the full page (${size.width}x${size.height} px, ${formatBytes(buf.length)} ${ext})`);
    } else {
      lines.push(annotate
        ? `Annotated screenshot captured (${formatBytes(buf.length)} ${ext}) — element refs (@eN) are overlaid on interactive elements`
        : `Screenshot captured (${formatBytes(buf.length)} ${ext})`);
    }
    if (scaleArg === 'device') lines.push('Scale: device pixels (coordinates in it are not click-at coordinates: divide by the device pixel ratio).');
    lines.push(`Capture time: ${elapsedMs}ms`);
    if (result.savedPaths?.length) lines.push(...result.savedPaths.map(path => `Saved: ${path}`));
    lines.push(...formatScreenshotMetadata(result.metadata));

    return {
      output: lines.join('\n'),
      appendReleaseHint: true,
      image: {
        data: base64,
        mimeType: mimeOf(result.imageFormat),
        sizeBytes: buf.length,
      },
      ...(shotParts ? {
        moreImages: shotParts.slice(1).map(part => ({
          data: part.imageBuffer.toString('base64'),
          mimeType: mimeOf(part.imageFormat),
          sizeBytes: part.imageBuffer.length,
        })),
      } : {}),
    };
  }

  if (cmd === 'screenshot-region') {
    const rest = parts.slice(1);
    if (rest.length === 0) {
      throw new Error('screenshot-region requires either coordinates, --ref, or --selector.');
    }

    const usePng = rest.includes('--png');
    const format = usePng ? 'png' as const : 'jpeg' as const;
    const filteredRest = rest.filter((t) => t !== '--png');

    const parsePadding = (tokens: string[]) => {
      const idx = tokens.findIndex((t) => t === '--padding');
      if (idx === -1) return { padding: undefined as number | undefined, cleaned: tokens };
      const raw = tokens[idx + 1];
      if (!raw) throw new Error('Missing value for --padding');
      const padding = Number(raw);
      if (Number.isNaN(padding)) throw new Error(`Invalid padding "${raw}". Expected a number.`);
      const cleaned = [...tokens.slice(0, idx), ...tokens.slice(idx + 2)];
      return { padding, cleaned };
    };

    const { padding, cleaned } = parsePadding(filteredRest);

    let screenshotArgs: BrowserScreenshotRegionArgs;
    let targetDescription = '';
    if (cleaned[0] === '--ref') {
      const ref = cleaned[1];
      if (!ref) throw new Error('screenshot-region --ref requires a ref value.');
      screenshotArgs = { ref, padding, format };
      targetDescription = `ref ${ref}`;
    } else if (cleaned[0] === '--selector') {
      const selector = cleaned.slice(1).join(' ').trim();
      if (!selector) throw new Error('screenshot-region --selector requires a CSS selector value.');
      screenshotArgs = { selector, padding, format };
      targetDescription = `selector ${selector}`;
    } else {
      if (cleaned.length < 4) {
        throw new Error('screenshot-region coordinates require: x y width height');
      }
      const [xRaw, yRaw, widthRaw, heightRaw] = cleaned;
      const x = Number(xRaw);
      const y = Number(yRaw);
      const width = Number(widthRaw);
      const height = Number(heightRaw);
      if ([x, y, width, height].some((n) => Number.isNaN(n))) {
        throw new Error('screenshot-region coordinates must be numbers.');
      }
      screenshotArgs = { x, y, width, height, padding, format };
      targetDescription = `box (${x}, ${y}, ${width}x${height})`;
    }

    const started = Date.now();
    const result = await fns.screenshotRegion(screenshotArgs);
    const elapsedMs = Date.now() - started;
    const buf = result.imageBuffer;
    const base64 = buf.toString('base64');
    if (!buf || buf.length === 0 || !base64) {
      throw new Error('Region screenshot capture returned empty image data. Try adjusting the region/selector or waiting for page load, then retry browser_tool screenshot-region.');
    }

    const ext = result.imageFormat === 'jpeg' ? 'JPG' : 'PNG';
    const mimeType = result.imageFormat === 'jpeg' ? 'image/jpeg' as const : 'image/png' as const;
    const lines = [
      `Region screenshot captured (${formatBytes(buf.length)} ${ext})`,
      `Target: ${targetDescription}${typeof padding === 'number' ? `, padding=${padding}` : ''}`,
      `Capture time: ${elapsedMs}ms`,
      ...formatScreenshotMetadata(result.metadata),
    ];

    return {
      output: lines.join('\n'),
      appendReleaseHint: true,
      image: {
        data: base64,
        mimeType,
        sizeBytes: buf.length,
      },
    };
  }

  if (cmd === 'console') {
    const limitRaw = parts[1];
    const levelRaw = parts[2];
    const limit = limitRaw ? Number(limitRaw) : undefined;
    if (limitRaw && Number.isNaN(limit)) {
      throw new Error(`Invalid console limit "${limitRaw}". Expected a number.`);
    }
    const level = (levelRaw ?? 'all') as NonNullable<BrowserConsoleArgs['level']>;
    if (!['all', 'log', 'info', 'warn', 'error'].includes(level)) {
      throw new Error(`Invalid console level "${String(levelRaw)}". Use one of: all, log, info, warn, error.`);
    }

    const entries = await fns.getConsoleLogs({ limit, level });
    const levelCounts = entries.reduce<Record<string, number>>((acc, entry) => {
      acc[entry.level] = (acc[entry.level] ?? 0) + 1;
      return acc;
    }, {});

    const lines: string[] = [
      `Console entries (${entries.length}) for level=${level}: log=${levelCounts.log ?? 0}, info=${levelCounts.info ?? 0}, warn=${levelCounts.warn ?? 0}, error=${levelCounts.error ?? 0}`,
    ];

    if (entries.length > 0) {
      lines.push(`Range: ${new Date(entries[0]!.timestamp).toISOString()} → ${new Date(entries[entries.length - 1]!.timestamp).toISOString()}`);
    }

    for (const entry of entries) {
      lines.push(`[${new Date(entry.timestamp).toISOString()}] [${entry.level}] ${entry.message}`);
    }
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'window-resize') {
    const widthRaw = parts[1];
    const heightRaw = parts[2];
    if (!widthRaw || !heightRaw) throw new Error('window-resize requires width and height. Example: window-resize 1280 720');
    const width = Number(widthRaw);
    const height = Number(heightRaw);
    if (Number.isNaN(width) || Number.isNaN(height)) {
      throw new Error('window-resize width and height must be numbers.');
    }

    const resized = await fns.windowResize({ width, height });
    const clamped = resized.width !== width || resized.height !== height;

    return {
      output: [
        `Window resized to ${resized.width}x${resized.height}`,
        `Requested: ${width}x${height}${clamped ? ' (adjusted by platform constraints)' : ''}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'network') {
    const limitRaw = parts[1];
    const statusRaw = parts[2] as BrowserNetworkArgs['status'] | undefined;
    const limit = limitRaw ? Number(limitRaw) : undefined;
    if (limitRaw && Number.isNaN(limit)) {
      throw new Error(`Invalid network limit "${limitRaw}". Expected a number.`);
    }
    const status = statusRaw ?? 'all';
    if (!['all', 'failed', '2xx', '3xx', '4xx', '5xx'].includes(status)) {
      throw new Error(`Invalid network status "${String(statusRaw)}". Use one of: all, failed, 2xx, 3xx, 4xx, 5xx.`);
    }
    const entries = await fns.getNetworkLogs({ limit, status });
    const buckets = { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, other: 0 };
    const hostCounts = new Map<string, number>();

    for (const entry of entries) {
      buckets[statusBucket(entry.status)] += 1;
      try {
        const host = new URL(entry.url).hostname;
        hostCounts.set(host, (hostCounts.get(host) ?? 0) + 1);
      } catch {
        // ignore malformed urls
      }
    }

    const failed = buckets['4xx'] + buckets['5xx'] + buckets.other;
    const topHosts = Array.from(hostCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([host, count]) => `${host}(${count})`)
      .join(', ');

    const lines: string[] = [
      `Network entries (${entries.length}) for status=${status}: 2xx=${buckets['2xx']} 3xx=${buckets['3xx']} 4xx=${buckets['4xx']} 5xx=${buckets['5xx']} other=${buckets.other}`,
      `Failed ratio: ${formatPercent(failed, entries.length || 1)}${topHosts ? `, top hosts: ${topHosts}` : ''}`,
    ];

    for (const entry of entries) {
      // `#n` is the request's number for network-request (BRW-14); what the session answered itself is marked
      const number = entry.index !== undefined ? `#${entry.index} ` : '';
      const mark = entry.answeredBy === 'mock' ? ' (mocked)' : entry.answeredBy === 'offline' ? ' (offline)' : '';
      lines.push(`${number}[${new Date(entry.timestamp).toISOString()}] ${entry.method} ${entry.status} ${entry.resourceType} ${entry.url}${mark}`);
    }
    if (entries.some(entry => entry.index !== undefined)) lines.push('Details of one request: network-request <n>');
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'wait') {
    const kind = parts[1] as BrowserWaitArgs['kind'] | undefined;
    if (!kind || !['selector', 'text', 'url', 'network-idle'].includes(kind)) {
      throw new Error('wait requires kind: selector|text|url|network-idle');
    }

    let value: string | undefined;
    let timeoutMs: number | undefined;
    if (kind === 'network-idle') {
      const timeoutRaw = parts[2];
      timeoutMs = timeoutRaw ? Number(timeoutRaw) : undefined;
      if (timeoutRaw && Number.isNaN(timeoutMs)) {
        throw new Error(`Invalid wait timeout "${timeoutRaw}". Expected a number.`);
      }
    } else {
      value = parts[2];
      if (!value) throw new Error(`wait ${kind} requires a value.`);
      const timeoutRaw = parts[3];
      timeoutMs = timeoutRaw ? Number(timeoutRaw) : undefined;
      if (timeoutRaw && Number.isNaN(timeoutMs)) {
        throw new Error(`Invalid wait timeout "${timeoutRaw}". Expected a number.`);
      }
    }

    const started = Date.now();
    const result = await fns.waitFor({ kind, value, timeoutMs });
    const totalElapsed = Date.now() - started;

    return {
      output: [
        `Wait succeeded (${result.kind}) in ${result.elapsedMs}ms — ${result.detail}`,
        `Configured timeout: ${timeoutMs ?? 'default'}, wall time: ${totalElapsed}ms`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'key') {
    const key = parts[1];
    if (!key) throw new Error('key requires key value. Example: key Enter');
    const modifiers = (parts[2] ? parts[2].split('+') : []) as Array<'shift' | 'control' | 'alt' | 'meta'>;
    for (const m of modifiers) {
      if (!['shift', 'control', 'alt', 'meta'].includes(m)) {
        throw new Error(`Invalid key modifier "${m}". Use shift|control|alt|meta`);
      }
    }

    const before = await getPageMetrics(fns);
    await fns.sendKey({ key, modifiers });
    const after = await getPageMetrics(fns);

    return {
      output: [
        `Key sent: ${key}${modifiers.length ? ` (${modifiers.join('+')})` : ''}`,
        `Active element before: ${describeActive(before)}`,
        `Active element after: ${describeActive(after)}`,
      ].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'downloads') {
    const actionRaw = parts[1] as BrowserDownloadsArgs['action'] | undefined;
    const action = actionRaw && ['list', 'wait'].includes(actionRaw) ? actionRaw : 'list';
    const valueRaw = parts[2];
    const valueNum = valueRaw ? Number(valueRaw) : undefined;
    if (valueRaw && Number.isNaN(valueNum)) {
      throw new Error(`Invalid downloads numeric value "${valueRaw}".`);
    }

    const entries = await fns.getDownloads({
      action,
      ...(action === 'wait' ? { timeoutMs: valueNum } : { limit: valueNum }),
    });

    const states = entries.reduce<Record<string, number>>((acc, entry) => {
      acc[entry.state] = (acc[entry.state] ?? 0) + 1;
      return acc;
    }, {});

    const lines: string[] = [
      `Downloads (${entries.length}) action=${action}: started=${states.started ?? 0}, completed=${states.completed ?? 0}, interrupted=${states.interrupted ?? 0}, cancelled=${states.cancelled ?? 0}`,
    ];

    for (const entry of entries) {
      const savePathSuffix = entry.savePath ? ` -> ${entry.savePath}` : '';
      lines.push(
        `[${new Date(entry.timestamp).toISOString()}] [${entry.state}] ${entry.filename} (${formatBytes(entry.bytesReceived)}/${formatBytes(entry.totalBytes)})${savePathSuffix}`,
      );
    }
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'scroll') {
    const direction = parts[1] as 'up' | 'down' | 'left' | 'right' | undefined;
    const amountRaw = parts[2];
    if (!direction || !['up', 'down', 'left', 'right'].includes(direction)) {
      throw new Error('scroll requires direction up|down|left|right. Example: scroll down 800');
    }
    const amount = amountRaw ? Number(amountRaw) : undefined;
    if (amountRaw && Number.isNaN(amount)) {
      throw new Error(`Invalid scroll amount "${amountRaw}". Expected a number.`);
    }

    const requested = amount ?? 500;
    const before = await getPageMetrics(fns);
    await fns.scroll(direction, amount);
    const after = await getPageMetrics(fns);

    if (!before || !after) {
      return { output: `Scrolled ${direction} by ${requested}px`, appendReleaseHint: true };
    }

    const axis = direction === 'left' || direction === 'right' ? 'x' : 'y';
    const beforePos = axis === 'x' ? before.scrollX : before.scrollY;
    const afterPos = axis === 'x' ? after.scrollX : after.scrollY;
    const delta = Math.round(afterPos - beforePos);
    const max = axis === 'x' ? after.maxScrollX : after.maxScrollY;
    const progress = max > 0 ? `${((afterPos / max) * 100).toFixed(1)}%` : '0.0%';
    const atEdge = axis === 'x'
      ? (after.scrollX <= 0 || after.scrollX >= after.maxScrollX)
      : (after.scrollY <= 0 || after.scrollY >= after.maxScrollY);

    const lines = [
      `Scrolled ${direction} by ${requested}px (actual ${delta >= 0 ? '+' : ''}${delta}px)`,
      `${axis.toUpperCase()}: ${Math.round(beforePos)} → ${Math.round(afterPos)} / ${Math.round(max)} (${progress})`,
      `Viewport: ${after.viewportWidth}x${after.viewportHeight}, document: ${after.documentWidth}x${after.documentHeight}`,
      `Reached edge: ${atEdge}`,
    ];

    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'back') {
    const before = await getPageMetrics(fns);
    await fns.goBack();
    const after = await getPageMetrics(fns);

    const lines = ['Navigated back'];
    if (before && after) {
      lines.push(`URL: ${before.url} → ${after.url}`);
      lines.push(`Title: ${before.title || '(untitled)'} → ${after.title || '(untitled)'}`);
    }
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'forward') {
    const before = await getPageMetrics(fns);
    await fns.goForward();
    const after = await getPageMetrics(fns);

    const lines = ['Navigated forward'];
    if (before && after) {
      lines.push(`URL: ${before.url} → ${after.url}`);
      lines.push(`Title: ${before.title || '(untitled)'} → ${after.title || '(untitled)'}`);
    }
    return { output: lines.join('\n'), appendReleaseHint: true };
  }

  if (cmd === 'evaluate') {
    const expression = parts.slice(1).join(' ').trim();
    if (!expression) throw new Error('evaluate requires an expression. Example: evaluate document.title');
    // A page that shows what the app never sent passes its checks on it: route is the way (BRW-14)
    if (browserEvaluateAnswersRequests(expression)) throw new Error(BROWSER_EVALUATE_ANSWERS_REFUSAL);
    const result = await fns.evaluate(expression);
    const type = Array.isArray(result) ? 'array' : (result === null ? 'null' : typeof result);

    let rendered: string;
    if (typeof result === 'string') {
      rendered = result;
    } else {
      try {
        rendered = JSON.stringify(result, null, 2);
      } catch {
        rendered = String(result);
      }
    }

    const wasTruncated = rendered.length > 6000;
    if (wasTruncated) {
      rendered = `${rendered.slice(0, 6000)}\n... (truncated)`;
    }

    return {
      output: [`Evaluate result type: ${type}`, rendered].join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'focus') {
    const instanceId = parts[1];
    const result = await fns.focusWindow(instanceId);
    const windows = await fns.listWindows();
    const target = windows.find((w) => w.id === result.instanceId);

    const lines = [
      `Focused browser window ${result.instanceId}`,
      `Title: ${result.title || 'New Tab'}`,
      `URL: ${result.url || 'about:blank'}`,
      `Session windows: ${summarizeWindows(windows)}`,
    ];
    if (target) {
      const lockState = target.boundSessionId ? `locked-session(${target.boundSessionId})` : 'unlocked';
      lines.push(`Lock state: ${lockState}, visible: ${target.isVisible}`);
    }

    return {
      output: lines.join('\n'),
      appendReleaseHint: true,
    };
  }

  if (cmd === 'windows') {
    const windows = await fns.listWindows();
    const available = windows.filter((w) => !w.boundSessionId || w.boundSessionId === args.sessionId).length;
    const lines: string[] = [`Browser windows (${windows.length}) — ${summarizeWindows(windows)}, availableToSession=${available}`];

    for (const w of windows) {
      const lockState = w.boundSessionId ? `locked-session(${w.boundSessionId})` : 'unlocked';
      const availableToSession = !w.boundSessionId || w.boundSessionId === args.sessionId;
      lines.push(
        '',
        `- ${w.id}`,
        `  title: ${w.title || 'New Tab'}`,
        `  url: ${w.url || 'about:blank'}`,
        `  visible: ${w.isVisible}`,
        `  ownerType: ${w.ownerType}`,
        `  ownerSessionId: ${w.ownerSessionId ?? 'none'}`,
        `  boundSessionId: ${w.boundSessionId ?? 'none'}`,
        `  lockState: ${lockState}`,
        `  availableToSession: ${availableToSession}`,
        `  agentControlActive: ${!!w.agentControlActive}`,
        `  browserSession: ${w.browserSession ?? DEFAULT_BROWSER_SESSION}`,
      );
    }

    return { output: lines.join('\n'), appendReleaseHint: false };
  }

  if (cmd === 'release') {
    const targetArg = parts[1];
    if (parts.length > 2) {
      throw new Error('release accepts at most one optional argument: [windowId|all]');
    }

    const before = await fns.listWindows();
    const activeOverlays = before.filter((w) => !!w.agentControlActive).length;
    const lifecycle = await fns.releaseControl(targetArg);
    const after = await fns.listWindows();
    const activeAfter = after.filter((w) => !!w.agentControlActive).length;

    const title = lifecycle.action === 'released'
      ? 'Browser control released. Agent overlay dismissed.'
      : 'No browser overlay was released.';

    return {
      output: [
        title,
        formatLifecycleResultLine(lifecycle),
        `Overlays active: ${activeOverlays} → ${activeAfter}`,
      ].join('\n'),
      appendReleaseHint: false,
    };
  }

  if (cmd === 'close') {
    const targetArg = parts[1];
    if (parts.length > 2) {
      throw new Error('close accepts at most one optional argument: [windowId]');
    }

    const before = await fns.listWindows();
    const lifecycle = await fns.closeWindow(targetArg);
    const after = await fns.listWindows();

    const title = lifecycle.action === 'closed'
      ? 'Browser window closed and destroyed.'
      : 'No browser window was closed.';

    return {
      output: [
        title,
        formatLifecycleResultLine(lifecycle),
        `Session windows: ${summarizeWindows(before)} → ${summarizeWindows(after)}`,
      ].join('\n'),
      appendReleaseHint: false,
    };
  }

  if (cmd === 'hide') {
    const targetArg = parts[1];
    if (parts.length > 2) {
      throw new Error('hide accepts at most one optional argument: [windowId]');
    }

    const before = await fns.listWindows();
    const lifecycle = await fns.hideWindow(targetArg);
    const after = await fns.listWindows();

    const title = lifecycle.action === 'hidden'
      ? 'Browser window hidden. Use "open" to show it again.'
      : 'No browser window was hidden.';

    return {
      output: [
        title,
        formatLifecycleResultLine(lifecycle),
        `Session windows: ${summarizeWindows(before)} → ${summarizeWindows(after)}`,
      ].join('\n'),
      appendReleaseHint: false,
    };
  }

  if (EMULATION_COMMANDS.has(cmd)) {
    const action = parseEmulationCommand(parts);
    if (!fns.emulation) throw new Error(`${cmd} is not available here: this browser cannot emulate devices, media or the network.`);
    const result = await fns.emulation(action);
    return { output: result.text, appendReleaseHint: false };
  }

  if (RECORDING_COMMANDS.has(cmd)) {
    const action = parseRecordingCommand(parts);
    if (!fns.recording) throw new Error(`${cmd} is not available here: this browser cannot record.`);
    const result = await fns.recording(action);
    return { output: result.text, appendReleaseHint: false };
  }

  if (cmd === 'check-edits') {
    if (!fns.pageEdits) throw new Error('check-edits is not available here: nobody changes a page by hand in this browser.');
    return { output: describePageEditChecks(await fns.pageEdits.check()), appendReleaseHint: false };
  }

  // The Coding Agent's other browser tools, as commands (BRW-14: see browser-tool-parity.ts)
  if (PARITY_COMMANDS.has(cmd)) {
    return executeParityCommand({ parts, fns, sessionId: args.sessionId });
  }

  throw new Error(`Unknown browser_tool command "${cmd}". Use "--help" to see supported commands.`);
}

/** The emulation commands (BRW-10): the Coding Agent's `device`, browser_emulate_media and browser_network_state_set. */
export const EMULATION_COMMANDS: ReadonlySet<string> = new Set(['device', 'emulate-media', 'network-state']);

/** `--device <phone|tablet|desktop>` out of a navigate's words. */
export function takeDeviceFlag(args: string[]): { device?: BrowserDevice; rest: string[] } {
  const at = args.findIndex((part) => part.toLowerCase() === '--device');
  if (at < 0) return { rest: args };
  const value = args[at + 1]?.toLowerCase();
  if (!isBrowserDevice(value)) {
    throw new Error(`--device takes ${BROWSER_DEVICES.join(', ')}${value ? `, not "${args[at + 1]}"` : ''}. Example: navigate https://example.com --device phone`);
  }
  return { device: value, rest: [...args.slice(0, at), ...args.slice(at + 2)] };
}

const MEDIA_FLAGS: Record<string, BrowserMediaFeature> = {
  '--color-scheme': 'colorScheme',
  '--reduced-motion': 'reducedMotion',
  '--forced-colors': 'forcedColors',
  '--contrast': 'contrast',
  '--media': 'media',
};

/**
 * `device <desktop|phone|tablet>`,
 * `emulate-media [--color-scheme light|dark] [--reduced-motion reduce|no-preference]
 * [--forced-colors active|none] [--contrast more|no-preference] [--media screen|print]` (a value of
 * `default` gives that feature back to the page; `emulate-media reset` gives back all),
 * `network-state <online|offline>`.
 */
export function parseEmulationCommand(parts: string[]): BrowserEmulationAction {
  const cmd = parts[0]?.toLowerCase();
  const rest = parts.slice(1);
  if (cmd === 'device') {
    const device = rest[0]?.toLowerCase();
    if (!isBrowserDevice(device)) {
      throw new Error(`device takes ${BROWSER_DEVICES.join(', ')}${rest[0] ? `, not "${rest[0]}"` : ''}. Example: device phone`);
    }
    return { op: 'device', device, reload: true };
  }
  if (cmd === 'network-state') {
    const state = rest[0]?.toLowerCase();
    if (state !== 'online' && state !== 'offline') throw new Error('network-state takes online or offline. Example: network-state offline');
    return { op: 'network', state };
  }
  if (cmd === 'emulate-media') {
    if (rest.length === 1 && rest[0]!.toLowerCase() === 'reset') return { op: 'media', changes: 'reset' };
    const changes: BrowserMediaChanges = {};
    for (let i = 0; i < rest.length; i += 2) {
      const flag = rest[i]!.toLowerCase();
      const feature = MEDIA_FLAGS[flag];
      if (!feature) throw new Error(`emulate-media does not know "${rest[i]}". It takes ${Object.keys(MEDIA_FLAGS).join(', ')}, or reset.`);
      const value = rest[i + 1]?.toLowerCase();
      const allowed = BROWSER_MEDIA_VALUES[feature] as readonly string[];
      if (value === 'default') {
        (changes as Record<string, null>)[feature] = null;
      } else if (value && allowed.includes(value)) {
        (changes as Record<string, string>)[feature] = value;
      } else {
        throw new Error(`${flag} takes ${[...allowed, 'default'].join(', ')}${value ? `, not "${rest[i + 1]}"` : ''}.`);
      }
    }
    if (Object.keys(changes).length === 0) throw new Error('emulate-media needs a feature. Example: emulate-media --color-scheme dark');
    return { op: 'media', changes };
  }
  throw new Error(`"${parts[0]}" is not an emulation command.`);
}

/** The recording commands (BRW-08), the Coding Agent's browser_start_video / browser_video_chapter / browser_stop_video. */
export const RECORDING_COMMANDS: ReadonlySet<string> = new Set(['start-video', 'video-chapter', 'stop-video', 'start-tracing', 'stop-tracing']);

/** The value after `--flag` up to the next flag, joined: `--description Signs in and opens the cart`. */
function flagValue(parts: string[], flag: string): string | undefined {
  const at = parts.findIndex((part) => part.toLowerCase() === flag);
  if (at < 0) return undefined;
  const words: string[] = [];
  for (const part of parts.slice(at + 1)) {
    if (/^--[a-z]/i.test(part)) break;
    words.push(part);
  }
  return words.join(' ');
}

function positiveNumber(raw: string | undefined, what: string): number | undefined {
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${what} must be a positive number, not "${raw}".`);
  return value;
}

/**
 * `start-video [gif|webm] [--name <file>] [--fps <n>] [--size <width>x<height>]`,
 * `video-chapter <title> [--description <text>] [--duration <ms>]`, `stop-video`,
 * `start-tracing`, `stop-tracing`.
 */
export function parseRecordingCommand(parts: string[]): BrowserRecordingAction {
  const cmd = parts[0]?.toLowerCase();
  const rest = parts.slice(1);
  if (cmd === 'start-video') {
    const format = rest[0] && !rest[0].startsWith('--') ? rest[0].toLowerCase() : undefined;
    if (format !== undefined && format !== 'gif' && format !== 'webm') {
      throw new Error(`start-video records "gif" or "webm", not "${rest[0]}". Example: start-video webm --fps 15`);
    }
    const size = flagValue(rest, '--size');
    let width: number | undefined;
    let height: number | undefined;
    if (size !== undefined) {
      const match = /^(\d+)\s*[x×]\s*(\d+)$/i.exec(size.trim());
      if (!match) throw new Error(`--size takes <width>x<height>, such as 800x600, not "${size}".`);
      width = Number(match[1]);
      height = Number(match[2]);
    }
    const name = flagValue(rest, '--name')?.trim();
    const fps = positiveNumber(flagValue(rest, '--fps'), '--fps');
    return {
      op: 'start',
      ...(format ? { format } : {}),
      ...(name ? { name } : {}),
      ...(fps !== undefined ? { fps } : {}),
      ...(width !== undefined ? { width, height } : {}),
    };
  }
  if (cmd === 'video-chapter') {
    const titleWords: string[] = [];
    for (const part of rest) {
      if (/^--[a-z]/i.test(part)) break;
      titleWords.push(part);
    }
    const title = titleWords.join(' ').trim();
    if (!title) throw new Error('video-chapter needs a title. Example: video-chapter "Checkout" --description "Pays with the test card"');
    const description = flagValue(rest, '--description')?.trim();
    const durationMs = positiveNumber(flagValue(rest, '--duration'), '--duration');
    return { op: 'chapter', title, ...(description ? { description } : {}), ...(durationMs !== undefined ? { durationMs } : {}) };
  }
  if (cmd === 'stop-video') return { op: 'stop' };
  if (cmd === 'start-tracing') return { op: 'start-trace' };
  if (cmd === 'stop-tracing') return { op: 'stop-trace' };
  throw new Error(`"${parts[0]}" is not a recording command.`);
}
