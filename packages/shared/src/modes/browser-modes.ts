/**
 * The browser per mode, as in the Coding Agent (`src/shared/browserCalls.ts`,
 * `src/shared/browserTools.ts`, `src/core/auto-approval/browser.ts`):
 *
 * - No browser in the modes that neither test nor build UI (`BROWSERLESS_MODES`), even when they
 *   have the `mcp` group.
 * - The mouse at a point of the page (`click-at`, `drag`, `mouse-*`; the agent's `vision` tools)
 *   only in the modes that test an app (`BROWSER_TESTING_MODES`): elsewhere an x/y click is an
 *   approval nobody can judge without the screenshot it was read from.
 * - Request mocking (`route`, `route-list`, `unroute`, `network-state`; the agent's `network`
 *   tools) only in those modes, and never in a project thread, whose report must show the app as
 *   it is.
 * - Browser steps in a testing mode run without asking. Elsewhere, at the Ask level, a step that
 *   acts on the page asks first and one that only reads it runs (the agent's "read-only"
 *   auto-approval on, the acting categories off). Running JavaScript in the page (`evaluate`)
 *   asks at the Ask level in every mode. Execute never asks, as the agent's Autonomous.
 *
 * This app's browser is one tool, `browser_tool`, whose commands are the agent's browser tools;
 * the command names below are this app's names for them. Pure: no Node, no browser.
 */

/** Built-in modes that test an app (Coding Agent `BROWSER_TESTING_MODES`, and the agent that tries a cloud run's change out). */
export const BROWSER_TESTING_MODES: ReadonlySet<string> = new Set(['tester', 'testgen', 'api-tester', 'try-out']);

/** Built-in modes that get no browser (Coding Agent `BROWSERLESS_MODES`, verbatim). */
export const BROWSERLESS_MODES: ReadonlySet<string> = new Set([
  'plan',
  'spec',
  'chat',
  'spec-bootstrap',
  'spec-sync',
  'merge-resolver',
  'docs-extractor',
  'issue-writer',
]);

/** `browser_tool` commands that move the mouse to a point (the agent's `BROWSER_VISION_TOOLS`). */
export const BROWSER_VISION_COMMANDS: ReadonlySet<string> = new Set([
  'click-at',
  'drag',
  'mouse-move',
  'mouse-click',
  'mouse-down',
  'mouse-up',
  'mouse-wheel',
]);

/** `browser_tool` commands that answer the page's requests or take it offline (the agent's `BROWSER_MOCK_TOOLS`). */
export const BROWSER_MOCK_COMMANDS: ReadonlySet<string> = new Set(['route', 'route-list', 'unroute', 'network-state']);

/**
 * `browser_tool` commands that only read the page or keep a record of it: the agent's tools with
 * Playwright's `readOnlyHint` (snapshot, find, wait, screenshots, console and network, the verify
 * tools, locators, tracing and video, the accessibility check, the check of changes by hand, the route list), plus this app's
 * own listings (help, windows, downloads, the clipboard read).
 */
export const BROWSER_READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  '--help', '-h', 'help',
  'snapshot', 'find', 'wait',
  'screenshot', 'screenshot-region',
  'console', 'network', 'network-request',
  'verify-element', 'verify-text', 'verify-list', 'verify-value', 'generate-locator',
  'start-tracing', 'stop-tracing', 'start-video', 'stop-video', 'video-chapter',
  'check-accessibility', 'check-edits', 'route-list',
  'windows', 'downloads', 'get-clipboard',
]);

/** Browser app tools other than `browser_tool` that only read (the agent's `browser_request_takeover` is read-only). */
const READ_ONLY_BROWSER_APP_TOOLS: ReadonlySet<string> = new Set(['browser_request_takeover']);

/** Whether a mode gets the browser at all, its `allowedMcpServers` aside (Coding Agent `modeAllowsBrowserTools`). */
export function modeAllowsBrowser(slug: string): boolean {
  return !BROWSERLESS_MODES.has(slug);
}

/** Whether a mode may move the mouse to a point (Coding Agent `modeAllowsBrowserVisionTools`). */
export function modeAllowsBrowserVision(slug: string): boolean {
  return BROWSER_TESTING_MODES.has(slug);
}

/** Whether a mode may mock requests (Coding Agent `modeAllowsBrowserMockTools`): never in a thread, nor where a change is tried out as it is. */
export function modeAllowsBrowserMocks(slug: string, isThread = false): boolean {
  return BROWSER_TESTING_MODES.has(slug) && slug !== 'try-out' && !isThread;
}

/**
 * Why a `browser_tool` call is refused in this mode, or undefined when it may run: a command the
 * mode is not offered (the agent leaves those tools out of the mode's tool list).
 */
export function browserCommandRefusal(
  mode: { slug: string; name: string },
  commands: readonly string[],
  isThread = false,
): string | undefined {
  const vision = commands.find(command => BROWSER_VISION_COMMANDS.has(command));
  if (vision && !modeAllowsBrowserVision(mode.slug)) {
    return `The browser command "${vision}" (the mouse at a point of the page) is not allowed in ${mode.name} mode: it is for the modes that test an app (Tester, Test Gen, API Tester). Use a snapshot ref instead (click, hover, fill), which names the element.`;
  }
  const mock = commands.find(command => BROWSER_MOCK_COMMANDS.has(command));
  if (mock && !modeAllowsBrowserMocks(mode.slug, isThread)) {
    return isThread && BROWSER_TESTING_MODES.has(mode.slug)
      ? `The browser command "${mock}" (request mocking) is not allowed in a project thread: its report must show the app as it is.`
      : `The browser command "${mock}" (request mocking) is not allowed in ${mode.name} mode: it is for the modes that test an app (Tester, Test Gen, API Tester), where a mock cannot hide a real failure of a change.`;
  }
  return undefined;
}

/** The remember key of a browser step's prompt ("Always Allow" for this session). */
export const BROWSER_ACT_REMEMBER_KEY = 'browser:act';
/** The remember key of running JavaScript in the page. */
export const BROWSER_EVALUATE_REMEMBER_KEY = 'browser:evaluate';

export interface BrowserAskPrompt {
  promptType: 'mcp_mutation';
  description: string;
  command: string;
  remember: { kind: 'command'; key: string };
}

/**
 * The Ask-level prompt a browser call needs in this mode, or null when it runs (Coding Agent
 * `browserApproval` with only "read-only" auto-approval on): `evaluate` always asks; in a testing
 * mode nothing else does; elsewhere a call that acts on the page asks.
 */
export function browserAskPrompt(
  modeSlug: string,
  toolName: string,
  commands: readonly string[],
  commandText: string,
  isWhitelisted: (key: string) => boolean,
): BrowserAskPrompt | null {
  const bare = toolName.startsWith('mcp__session__') ? toolName.slice('mcp__session__'.length) : toolName;
  if (!bare.startsWith('browser_')) return null;
  const shown = commandText.length > 200 ? `${commandText.slice(0, 199)}…` : commandText;
  if (bare === 'browser_tool' && commands.includes('evaluate')) {
    if (isWhitelisted(BROWSER_EVALUATE_REMEMBER_KEY)) return null;
    return { promptType: 'mcp_mutation', description: `Browser: run JavaScript in the page: ${shown}`, command: shown, remember: { kind: 'command', key: BROWSER_EVALUATE_REMEMBER_KEY } };
  }
  if (BROWSER_TESTING_MODES.has(modeSlug)) return null;
  const readsOnly = bare === 'browser_tool'
    ? commands.length > 0 && commands.every(command => BROWSER_READ_ONLY_COMMANDS.has(command))
    : READ_ONLY_BROWSER_APP_TOOLS.has(bare);
  if (readsOnly || isWhitelisted(BROWSER_ACT_REMEMBER_KEY)) return null;
  const what = bare === 'browser_tool' ? shown : bare === 'browser_handle_dialog' ? 'answer the page\'s dialog' : bare;
  return { promptType: 'mcp_mutation', description: `Browser: ${what}`, command: what, remember: { kind: 'command', key: BROWSER_ACT_REMEMBER_KEY } };
}
