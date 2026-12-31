/**
 * Browser Tools (`browser_tool`)
 *
 * Session-scoped tooling that enables the agent to interact with built-in
 * in-app browser windows via a single CLI-like command wrapper.
 * Commands delegate to BrowserPaneFns callbacks wired by Electron's
 * SessionManager to BrowserPaneManager.
 *
 * The session → browser instance mapping is handled by the callback provider
 * (getOrCreateForSession pattern), so commands don't need instance IDs.
 */

import { tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { executeBrowserDialogAnswer, executeBrowserTakeoverRequest, executeBrowserToolCommand } from './browser-tool-runtime.ts';
import { BROWSER_SESSION_ARG_DESCRIPTION, TOOL_DESCRIPTIONS } from '@nexgile/session-tools-core';
import type { BrowserSecurityChallenge } from '@nexgile/protocol/dto';
import { BROWSER_SESSION_NAME_PATTERN, type BrowserSessionEndReason } from '@nexgile/protocol/browser-sessions';
import type { BrowserTakeoverAction, BrowserTakeoverStatus } from '@nexgile/protocol/browser-takeover';
import type { BrowserStepAction } from '@nexgile/protocol/browser-steps';
import type { BrowserPageCardAction, BrowserPageCardStatus } from '@nexgile/protocol/browser-page-cards';
import type { BrowserRecordingAction, BrowserRecordingResult } from '@nexgile/protocol/browser-recording';
import type { BrowserEmulationAction, BrowserEmulationResult } from '@nexgile/protocol/browser-devices';
import { browserScreenshotResult, type BrowserModelVision } from './browser-screenshot-result.ts';
import type { BrowserPageToolRequest, BrowserPageToolResult } from '@nexgile/protocol/browser-page-tools';
import type { PageEditCheck } from '@nexgile/protocol/page-edits';

// Tool result type - matches MCP CallToolResult content blocks
type ToolResult = {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  >;
  isError?: boolean;
};

function errorResponse(message: string): ToolResult {
  return {
    content: [{ type: 'text', text: `Error: ${message}` }],
    isError: true,
  };
}

function successResponse(text: string): ToolResult {
  return {
    content: [{ type: 'text', text }],
  };
}

const BROWSER_RELEASE_HINT = '\n\nWhen you are done using the browser, call browser_tool with command "close" to close the window entirely, or "release" to dismiss the overlay and let the user continue browsing.';

// ============================================================================
// Browser Pane Function Interface
// ============================================================================

/**
 * Abstraction over BrowserPaneManager for use in session-scoped tools.
 * The Electron session manager creates this by binding to a specific session's
 * browser instance via getOrCreateForSession(sessionId).
 */
export interface BrowserScreenshotArgs {
  mode?: 'raw' | 'agent'
  refs?: string[]
  includeLastAction?: boolean
  includeMetadata?: boolean
  /** Annotate screenshot with @eN labels on all interactive elements */
  annotate?: boolean
  format?: 'png' | 'jpeg'
  jpegQuality?: number
  /** The whole scrollable page, in parts of at most 2000 px a side (BRW-14) */
  fullPage?: boolean
  /** 'css' (default): CSS pixels; 'device': the device's own pixels */
  scale?: 'css' | 'device'
  /** Keep the picture as a file named `<time>-<name>` with the browser's step files */
  name?: string
}

/** How a click reached the element: trusted mouse input, or DOM events (`note` says why). */
export interface BrowserClickResult {
  via: 'mouse' | 'script'
  note?: string
  /** A popup the click opened, or a sign-in window refused because another browser window has one open. */
  popup?: string
}

export interface BrowserScreenshotPart {
  imageBuffer: Buffer
  imageFormat: 'png' | 'jpeg'
  /** The part of the page it shows, in CSS pixels from the top left of the document */
  area: { x: number; y: number; width: number; height: number }
}

export interface BrowserScreenshotResult {
  imageBuffer: Buffer
  imageFormat: 'png' | 'jpeg'
  metadata?: Record<string, unknown>
  /** A full-page screenshot: every part in order, the first being `imageBuffer` (BRW-14) */
  parts?: BrowserScreenshotPart[]
  /** A full-page screenshot: the page's size, and how many parts the whole page needs */
  pageSize?: { width: number; height: number }
  totalParts?: number
  /** The files a named screenshot was kept as */
  savedPaths?: string[]
}

export interface BrowserConsoleArgs {
  level?: 'all' | 'log' | 'info' | 'warn' | 'error'
  limit?: number
}

export interface BrowserScreenshotRegionArgs {
  x?: number
  y?: number
  width?: number
  height?: number
  ref?: string
  selector?: string
  padding?: number
  format?: 'png' | 'jpeg'
  jpegQuality?: number
}

export interface BrowserWindowResizeArgs {
  width: number
  height: number
}

export interface BrowserNetworkArgs {
  limit?: number
  status?: 'all' | 'failed' | '2xx' | '3xx' | '4xx' | '5xx'
  method?: string
  resourceType?: string
}

export interface BrowserWaitArgs {
  kind: 'selector' | 'text' | 'url' | 'network-idle'
  value?: string
  timeoutMs?: number
  pollMs?: number
  idleMs?: number
}

export interface BrowserKeyArgs {
  key: string
  modifiers?: Array<'shift' | 'control' | 'alt' | 'meta'>
}

export interface BrowserDownloadsArgs {
  action?: 'list' | 'wait'
  limit?: number
  timeoutMs?: number
}

export interface BrowserLifecycleActionResult {
  action: 'closed' | 'hidden' | 'released' | 'noop'
  requestedInstanceId?: string
  resolvedInstanceId?: string
  affectedIds: string[]
  reason?: string
}

/** What `fill` and `type` answer: the test account whose value was typed, when the text was its name (BRW-12). */
export interface BrowserTypeResult {
  account?: string
  /** `fill` only: the value was longer than the field takes, and only this many characters were typed. */
  maxLength?: number
}

export interface BrowserPaneFns {
  openPanel: (options?: { background?: boolean }) => Promise<{ instanceId: string }>;
  /** `notes`: what the agent should know about the page it opens (BRW-12: test accounts, a restored sign-in). */
  navigate: (url: string) => Promise<{ url: string; title: string; notes?: string[] }>;
  snapshot: () => Promise<{ url: string; title: string; nodes: Array<{ ref: string; role: string; name: string; value?: string; description?: string; focused?: boolean; checked?: boolean; disabled?: boolean }> }>;
  click: (ref: string, options?: { waitFor?: 'none' | 'navigation' | 'network-idle'; timeoutMs?: number }) => Promise<BrowserClickResult | void>;
  clickAt: (x: number, y: number) => Promise<void>;
  drag: (x1: number, y1: number, x2: number, y2: number) => Promise<void>;
  fill: (ref: string, value: string) => Promise<BrowserTypeResult | void>;
  type: (text: string) => Promise<BrowserTypeResult | void>;
  select: (ref: string, value: string) => Promise<void>;
  setClipboard: (text: string) => Promise<void>;
  getClipboard: () => Promise<string>;
  screenshot: (args?: BrowserScreenshotArgs) => Promise<BrowserScreenshotResult>;
  screenshotRegion: (args: BrowserScreenshotRegionArgs) => Promise<BrowserScreenshotResult>;
  getConsoleLogs: (args?: BrowserConsoleArgs) => Promise<Array<{ timestamp: number; level: 'log' | 'info' | 'warn' | 'error'; message: string }>>;
  windowResize: (args: BrowserWindowResizeArgs) => Promise<{ width: number; height: number }>;
  getNetworkLogs: (args?: BrowserNetworkArgs) => Promise<Array<{ timestamp: number; method: string; url: string; status: number; resourceType: string; ok: boolean; index?: number; answeredBy?: 'mock' | 'offline' }>>;
  waitFor: (args: BrowserWaitArgs) => Promise<{ ok: true; kind: string; elapsedMs: number; detail: string }>;
  sendKey: (args: BrowserKeyArgs) => Promise<void>;
  getDownloads: (args?: BrowserDownloadsArgs) => Promise<Array<{ id: string; timestamp: number; url: string; filename: string; state: string; bytesReceived: number; totalBytes: number; mimeType: string; savePath?: string }>>;
  upload: (ref: string, filePaths: string[]) => Promise<void>;
  scroll: (direction: 'up' | 'down' | 'left' | 'right', amount?: number) => Promise<void>;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  evaluate: (expression: string) => Promise<unknown>;
  focusWindow: (instanceId?: string) => Promise<{ instanceId: string; title: string; url: string }>;
  releaseControl: (instanceId?: string) => Promise<BrowserLifecycleActionResult>;
  closeWindow: (instanceId?: string) => Promise<BrowserLifecycleActionResult>;
  hideWindow: (instanceId?: string) => Promise<BrowserLifecycleActionResult>;
  listWindows: () => Promise<Array<{
    id: string;
    title: string;
    url: string;
    isVisible: boolean;
    ownerType: 'session' | 'manual';
    ownerSessionId: string | null;
    boundSessionId: string | null;
    agentControlActive?: boolean;
    /** Which of the agent's browser sessions the window is (BRW-02); missing means "main". */
    browserSession?: string;
  }>>;
  detectChallenge: () => Promise<BrowserSecurityChallenge>;
  /**
   * The same functions for another of the task's browser sessions (BRW-02): `name` gets a browser
   * with cookies, storage and tabs of its own. Missing where the browser has a single session (the
   * user's Chrome through the extension).
   */
  forSession?: (name: string) => BrowserPaneFns;
  /**
   * Why this browser session ended since the last call on it, if it did (the user closed it in the
   * Browser panel, or the browser went away). `consume: false` only looks.
   */
  takeSessionEnd?: (options?: { consume?: boolean }) => Promise<{ reason: BrowserSessionEndReason; detail?: string } | null>;
  /**
   * Whether the user has this browser session (BRW-03: Take over, a takeover the agent asked for,
   * a security check), and how the last takeover ended; or ask the user to take over. Missing
   * where the user cannot take over (the user's Chrome through the extension).
   */
  takeover?: (action: BrowserTakeoverAction) => Promise<BrowserTakeoverStatus>;
  /**
   * The "Page health since the last step" line of this browser session (BRW-06): console errors,
   * uncaught page errors, failed and blocked requests and poor page speed since the last line,
   * which starts the count again. Null without a browser; missing where nothing counts them.
   */
  takePageHealth?: () => Promise<string | null>;
  /**
   * Tell this browser session's step rail (BRW-05) that a command starts or how it ended. The
   * start answers the step's id (null without a browser yet); missing where no panel lists steps.
   */
  recordStep?: (action: BrowserStepAction) => Promise<{ id: string } | null>;
  /**
   * The page's open card (BRW-11): a dialog the page waits on, a print request, a file chooser or a
   * field picker the Browser panel shows; or the agent's answer to it (`browser_handle_dialog`,
   * `upload <path…>`, `pick <value>`). Missing where pages have no cards (the user's Chrome).
   */
  pageCards?: (action: BrowserPageCardAction) => Promise<BrowserPageCardStatus>;
  /** GIF/WebM recording, chapters and tracing (BRW-08). */
  recording?: (action: BrowserRecordingAction) => Promise<BrowserRecordingResult>;
  /** Phone/tablet/desktop device, CSS media features and offline (BRW-10). */
  emulation?: (action: BrowserEmulationAction) => Promise<BrowserEmulationResult>;
  /**
   * The text with every test-account value typed by name (BRW-12) replaced by `[NAME]`. Missing
   * where nothing is typed by name.
   */
  redactSecrets?: (text: string) => Promise<string>;
  /**
   * The page tools (BRW-14): the mouse at a point, hover, drop, an element's facts, one network
   * request in full, request mocking and the accessibility check. Missing where the browser has no
   * such tools (the user's Chrome through the extension).
   */
  pageTool?: (request: BrowserPageToolRequest) => Promise<BrowserPageToolResult>;
  /**
   * Changes by hand (SHW-5, `check-edits`): how many of a person's are on the page and not in the code, and whether the page of the code has the ones
   * that they sent to the chat last (null: none were sent). Missing where nobody changes a page by hand.
   */
  pageEdits?: { onPage(): Promise<number>; check(): Promise<PageEditCheck[] | null> };
}

// ============================================================================
// Tool Factory Options
// ============================================================================

export interface BrowserToolsOptions {
  sessionId: string;
  /**
   * Lazy resolver for browser pane functions.
   * Called at execution time to get the current callback from the session registry.
   */
  getBrowserPaneFns: () => BrowserPaneFns | undefined;
  /** Whether the session's model sees images (BRW-15). Missing: it does. */
  getModelVision?: () => BrowserModelVision | undefined;
  /** The session's folder, where a screenshot a text-only model took is saved for the person. */
  sessionPath?: string;
  /** A screenshot was kept from a model that cannot see images. */
  onTextOnly?: (model: string) => void;
}

// ============================================================================
// Tool Descriptions
// ============================================================================

const BROWSER_TOOL_DESCRIPTION = `Run browser actions using a CLI-like command (string or array input).

All browser interactions use this single tool with strict validation and actionable feedback.
String mode supports batching with semicolons: \`fill @e1 value; fill @e2 value; click @e3\`
Batch stops after navigation commands (click, navigate, back, forward) since page state may change.

Array mode bypasses string parsing and preserves raw arguments exactly (recommended for semicolons, tabs, and newlines):
- \`["evaluate", "var x = 1; var y = 2; x + y"]\`
- \`["paste", "Name\\tAge\\nAlice\\t30"]\`

Examples:
- \`--help\`
- \`open\`
- \`navigate https://example.com\`
- \`snapshot\`
- \`find login button\` — search elements by keyword
- \`click @e12\`
- \`click-at 350 200\` — click at pixel coordinates (for canvas elements)
- \`drag 100 200 300 400\` — drag from (100,200) to (300,400)
- \`fill @e5 user@example.com\`
- \`type Hello World\` — type into currently focused element (no ref needed)
- \`select @e3 optionValue\`
- \`select @e75 CNAME --assert-text Target --timeout 3000\`
- \`set-clipboard Name\\tAge\\nAlice\\t30\` — write text to clipboard
- \`get-clipboard\` — read clipboard text content
- \`paste Name\\tAge\\nAlice\\t30\` — set clipboard and trigger Ctrl/Cmd+V
- \`upload @e3 /path/to/file.pdf\` — attach local file(s) to a file input
- \`upload /path/to/file.pdf\` — answer the page's open file chooser (\`upload --cancel\` cancels it)
- \`pick 2026-11-10\` — answer the open field picker (select, date, time, colour…; \`pick --cancel\`)
- \`scroll down 800\`
- \`evaluate document.title\`
- \`console 50 error\`
- \`screenshot\` — raw screenshot
- \`screenshot --annotated\` — screenshot with @eN labels overlaid on interactive elements
- \`screenshot-region 100 200 640 480\`
- \`screenshot-region --ref @e12 --padding 8\`
- \`screenshot-region --selector div[data-testid="chart"]\`
- \`window-resize 1440 900\`
- \`network 50 failed\`
- \`wait network-idle 8000\`
- \`key Enter\`
- \`key k meta\`
- \`downloads wait 15000\`
- \`focus [windowId]\` — focus existing browser window (no new window)
- \`windows\` — list current browser windows and ownership state
- \`release [windowId|all]\` — dismiss the agent control overlay when done
- \`close [windowId]\` — close and destroy the browser window
- \`hide [windowId]\` — hide the window while preserving state
- \`navigate http://localhost:3000 --device phone\` — open the page as a phone (Pixel 7: 412×839, touch, Android user agent); \`tablet\` is a Galaxy Tab S9 (640×1024), \`desktop\` the panel's size
- \`device tablet\` — make the session another device and reload; cookies, storage and sign-ins are kept
- \`emulate-media --color-scheme dark --reduced-motion reduce\` — emulate CSS media features (\`--forced-colors\`, \`--contrast\`, \`--media print\`); \`default\` undoes one, \`emulate-media reset\` all
- \`network-state offline\` — every request fails until \`network-state online\`
- \`route **/api/items --status 500\` — answer matching requests yourself (an error or empty state); the session shows "Mocked" until \`unroute\`
- \`check-accessibility main\` — axe-core WCAG 2.2 A/AA check of the page or a part, worst rules first
- \`verify-element button "Sign in"\`, \`verify-text Welcome back\`, \`verify-value @e4 checkbox true\`, \`verify-list @e9 Apples Pears\`
- \`generate-locator @e12\` — a Playwright locator for the element
- \`fill-form @e1=alice @e2=secret @e3=true\` — several fields at once
- \`hover @e7\`, \`mouse-click 412 388 right\`, \`mouse-down\` / \`mouse-up\`, \`mouse-wheel 0 400\`
- \`drop @e3 --path /path/to/photo.png\` — drop a file on a drop zone
- \`network-request 12\` — one request of \`network\` in full (headers and bodies)
- \`start-video [gif|webm] [--name <file>] [--fps <n>] [--size <w>x<h>]\` — record the page; a GIF draws each step's caption under the picture
- \`video-chapter "Checkout" --description "Pays with the test card"\` — a chapter card in the recording
- \`stop-video\` — save the recording (its path is in the result)
- \`start-tracing\` / \`stop-tracing\` — keep every step with a picture, the requests (HAR) and the console; stop writes an index.html viewer`;

// ============================================================================
// Tool Factories
// ============================================================================

export function createBrowserTools(options: BrowserToolsOptions) {
  function getBrowserFns(): BrowserPaneFns {
    const fns = options.getBrowserPaneFns();
    if (!fns) {
      throw new Error('Browser window controls are not available. This tool requires the desktop app.');
    }
    return fns;
  }

  return [
    // Single CLI-like tool for all browser actions
    tool(
      'browser_tool',
      BROWSER_TOOL_DESCRIPTION,
      {
        command: z.union([
          z.string(),
          z.array(z.string()),
        ]).describe('Browser command as a string (e.g., "click @e1") or array (e.g., ["evaluate", "var x = 1; x + 2"]). Array mode preserves semicolons and whitespace in arguments.'),
        session: z.string().regex(BROWSER_SESSION_NAME_PATTERN).optional().describe(BROWSER_SESSION_ARG_DESCRIPTION),
      },
      async (args) => {
        try {
          const result = await executeBrowserToolCommand({
            command: args.command,
            fns: getBrowserFns(),
            sessionId: options.sessionId,
            browserSession: args.session,
            pageUrlWithImage: options.getModelVision?.()?.checksScreens === true,
          });

          const text = result.appendReleaseHint
            ? result.output + BROWSER_RELEASE_HINT
            : result.output;

          if (result.image) {
            // A model that cannot see images gets the saved file's name instead of the picture (BRW-15)
            const vision = options.getModelVision?.();
            const shot = browserScreenshotResult({ text, image: result.image, vision, sessionPath: options.sessionPath, pageUrl: result.pageUrl, ...(result.moreImages ? { moreImages: result.moreImages } : {}) });
            if (shot.textOnly && vision) options.onTextOnly?.(vision.model);
            return {
              content: [
                { type: 'text' as const, text: shot.text },
                ...(shot.image ? [{ type: 'image' as const, data: shot.image.data, mimeType: shot.image.mimeType }] : []),
                ...(shot.moreImages ?? []).map(image => ({ type: 'image' as const, data: image.data, mimeType: image.mimeType })),
              ],
            };
          }

          return successResponse(text);
        } catch (error) {
          return errorResponse(error instanceof Error ? error.message : String(error));
        }
      },
    ),

    // Ask the user to take over the browser (BRW-03)
    tool(
      'browser_request_takeover',
      TOOL_DESCRIPTIONS.browser_request_takeover,
      {
        reason: z.string().describe('What you need the user to do in the browser and how they will know it is done, in one or two plain sentences. Shown to them as written.'),
        timeoutMinutes: z.number().optional().describe('How long to wait for them, in minutes: 1 to 30. Default 10.'),
        record: z.boolean().optional().describe("Record what the user does in the page as a journey test (Record test): they get the page with your reason, and when they press Done their steps are saved as a Playwright test in the chat's e2e folder (passwords never recorded; the test reads E2E_ variables). The result names the file and gives its code. Skip drops it."),
        name: z.string().optional().describe("With record: the journey's name; its file is e2e/<name>.spec.ts. Default: named after the page it starts on."),
        session: z.string().regex(BROWSER_SESSION_NAME_PATTERN).optional().describe(BROWSER_SESSION_ARG_DESCRIPTION),
      },
      async (args) => {
        try {
          const result = await executeBrowserTakeoverRequest({
            reason: args.reason,
            timeoutMinutes: args.timeoutMinutes,
            record: args.record,
            name: args.name,
            browserSession: args.session,
            fns: getBrowserFns(),
          });
          return successResponse(result.output);
        } catch (error) {
          return errorResponse(error instanceof Error ? error.message : String(error));
        }
      },
    ),

    // Answer the page's dialog (BRW-11)
    tool(
      'browser_handle_dialog',
      TOOL_DESCRIPTIONS.browser_handle_dialog,
      {
        accept: z.boolean().describe('Whether to accept the dialog: OK for an alert, confirm or prompt; Leave for "Leave this page?"; save as PDF for a print request. false is Cancel, Stay, or closing the print request.'),
        promptText: z.string().optional().describe('The answer typed into a prompt dialog (only with accept true).'),
        session: z.string().regex(BROWSER_SESSION_NAME_PATTERN).optional().describe(BROWSER_SESSION_ARG_DESCRIPTION),
      },
      async (args) => {
        try {
          const result = await executeBrowserDialogAnswer({
            accept: args.accept,
            promptText: args.promptText,
            browserSession: args.session,
            fns: getBrowserFns(),
          });
          return successResponse(result.output);
        } catch (error) {
          return errorResponse(error instanceof Error ? error.message : String(error));
        }
      },
    ),
  ];
}
