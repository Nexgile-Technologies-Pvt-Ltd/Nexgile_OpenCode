/**
 * Computer use: shared types and constants (pure, safe to import from the renderer).
 *
 * The agent operates desktop apps through screen capture and input control. The
 * desktop app hosts the platform code ({@link ComputerUseHost}); the session layer
 * adds the policy (on/off switch, mode, per-app permission, blocklist) in
 * {@link ../controller.ts}.
 */

/**
 * How the agent uses the apps the user allows.
 * - `background`: the agent works with one app window at a time (window screenshots,
 *   window-relative coordinates). It waits while the user is typing or moving the mouse,
 *   and gives the pointer and the focused window back after each action. Seeing the
 *   whole screen needs the user's permission once per session.
 * - `full`: "Full control". The agent sees the entire screen and its input goes to
 *   screen coordinates; nothing is given back between actions.
 */
export type ComputerUseMode = 'background' | 'full';

export interface ComputerUseSettings {
  /** Master switch. Off by default: the `computer_use` tool is only offered while on. */
  enabled: boolean;
  mode: ComputerUseMode;
  /** Apps the user chose "Always allow" for (display names, matched case-insensitively). */
  allowedApps: string[];
  /** Apps the agent may never control or see (requests are denied without asking). */
  blockedApps: string[];
}

/**
 * Off-limits by default: password managers and other credential stores, banking,
 * trading and cryptocurrency apps. Users can remove entries in Settings.
 */
export const DEFAULT_COMPUTER_USE_BLOCKED_APPS: readonly string[] = [
  '1Password',
  'Bitwarden',
  'Dashlane',
  'KeePassXC',
  'Keychain Access',
  'LastPass',
  'Passwords',
  'Coinbase',
  'Binance',
  'Exodus',
  'Ledger Live',
  'Trezor Suite',
  'Electrum',
  'MetaMask',
  'Robinhood',
  'Interactive Brokers',
  'Trader Workstation',
  'thinkorswim',
  'MetaTrader',
];

export const DEFAULT_COMPUTER_USE_SETTINGS: ComputerUseSettings = {
  enabled: false,
  mode: 'background',
  allowedApps: [],
  blockedApps: [...DEFAULT_COMPUTER_USE_BLOCKED_APPS],
};

/** The pseudo-app the per-session "see the entire screen" permission is asked for. */
export const ENTIRE_SCREEN_APP = 'Entire screen';

/** Permission request `type` used for computer-use prompts. */
export const COMPUTER_USE_PERMISSION_TYPE = 'computer_use' as const;

/** Prefix of computer-use permission request ids (routes the user's answer to the controller). */
export const COMPUTER_USE_PERMISSION_ID_PREFIX = 'cu-perm-';

// ---------------------------------------------------------------------------
// Host (desktop platform layer)
// ---------------------------------------------------------------------------

export interface ComputerUseRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A top-level window of another app. */
export interface ComputerUseWindow {
  /** Native id as a string (X11 window id, CGWindowID, HWND). */
  id: string;
  /** App display name (Linux WM_CLASS class, macOS process name, Windows process name). */
  app: string;
  title: string;
  pid?: number;
  /** Bounds in screen coordinates (logical pixels): the window's content, what its screenshot shows. */
  bounds: ComputerUseRect;
  /**
   * The whole window with the window manager's frame (title bar, borders) when that is larger
   * than `bounds` (Linux window managers draw it outside the app's window). Hit tests and
   * blacking out use it.
   */
  frame?: ComputerUseRect;
  focused?: boolean;
  /** A window of this app (Nexgile Code). Only {@link ComputerUseHost.activeWindow} returns these. */
  own?: boolean;
  /**
   * The app's product name when the platform knows one that differs from `app` (Windows: the
   * program's version info, e.g. "MetaTrader 5" for terminal64). The blocklist matches it too.
   */
  product?: string;
  /** Minimized: listed so it can be named, but it has no usable bounds and takes no input. */
  minimized?: boolean;
  /** Takes no input right now (Windows: a modal dialog of the app is open, see `ownerId`). */
  disabled?: boolean;
  /** The window this one belongs to (a dialog's main window). */
  ownerId?: string;
  /**
   * A menu, pop-up, taskbar or other surface that is not an app window. Only
   * {@link ComputerUseHost.stackedWindows} returns these: they are never targets, but what they
   * cover is checked and they are blacked out with their app.
   */
  popup?: boolean;
  /**
   * A pop-up that may be partly or fully transparent (Windows: a layered window). Blacking out never
   * treats it as covering what is behind it, so a blocked window under it stays black.
   */
  seeThrough?: boolean;
}

export interface ComputerUseCapture {
  png: Buffer;
  /** Image size in pixels. */
  width: number;
  height: number;
  /** What the image shows, in screen coordinates. */
  bounds: ComputerUseRect;
  /** Windows that were blacked out of the image (see {@link ComputerUseCaptureOptions.hide}). */
  hidden?: ComputerUseWindow[];
}

/** Top-level windows in stacking order. */
export interface ComputerUseStack {
  /** Front to back when `ordered`; this app's own windows included (`own: true`). */
  windows: ComputerUseWindow[];
  /** False when the platform could not tell which window is in front of which. */
  ordered: boolean;
}

export interface ComputerUseCaptureOptions {
  /** Windows to black out of the image: this app's own, blocked apps, apps the user denied. */
  hide?: (window: ComputerUseWindow) => boolean;
  /** Size of the returned image (the screenshot is scaled to it); default: the logical size. */
  size?: { width: number; height: number };
}

/** How much of a `typeText` call arrived; `interruptedBy` names the window that took the focus. */
export interface ComputerUseTypeResult {
  typed: number;
  interruptedBy?: string;
}

export type ComputerUseMouseButton = 'left' | 'right' | 'middle';
export type ComputerUseScrollDirection = 'up' | 'down' | 'left' | 'right';

/**
 * Platform layer implemented by the desktop app (Electron main). Coordinates are
 * screen coordinates in logical pixels. Windows of the app itself are never listed.
 */
export interface ComputerUseHost {
  /**
   * Short platform note when computer use cannot work here (missing tool, permission), else null.
   * `prompt: false` only checks (macOS otherwise opens the Accessibility prompt).
   */
  unavailableReason(options?: { prompt?: boolean }): Promise<string | null>;
  listWindows(): Promise<ComputerUseWindow[]>;
  /** Every visible top-level window, this app's own included, front to back when known. */
  stackedWindows(): Promise<ComputerUseStack>;
  /** The focused window, which may be one of this app's own windows (`own: true`). */
  activeWindow(): Promise<ComputerUseWindow | null>;
  focusWindow(windowId: string): Promise<void>;
  /** Bounds of the screen whole-screen screenshots show (the primary display), logical pixels. */
  screenBounds(): Promise<ComputerUseRect>;
  captureScreen(options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture>;
  /** The window's own pixels; the image always covers exactly `window.bounds` (off-screen parts black). */
  captureWindow(window: ComputerUseWindow, options?: ComputerUseCaptureOptions): Promise<ComputerUseCapture>;
  pointerPosition(): Promise<{ x: number; y: number }>;
  mouseMove(x: number, y: number, options?: { indicate?: boolean }): Promise<void>;
  click(x: number, y: number, options?: { button?: ComputerUseMouseButton; count?: number }): Promise<void>;
  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void>;
  scroll(x: number, y: number, direction: ComputerUseScrollDirection, amount: number): Promise<void>;
  /**
   * Type `text`. With `windowId`, the platform may stop as soon as another window takes the
   * keyboard focus and say how much was typed (see {@link ComputerUseTypeResult}).
   */
  typeText(text: string, options?: { windowId?: string }): Promise<ComputerUseTypeResult | void>;
  /** Key combination such as `Return`, `ctrl+a`, `cmd+shift+t`. */
  pressKey(combo: string): Promise<void>;
  /** Bounds of every display, logical pixels (default: {@link screenBounds} only). */
  displayBounds?(): Promise<ComputerUseRect[]>;
  /** Seconds since the user last used the keyboard or mouse. */
  userIdleSeconds(): number;

  // --- A cloud workspace's own screen (MCH-7, `apps/cloud-runner/src/screen/computer-use-host.ts`) ---

  /** Whose screen it is: the person's computer (default), or a cloud workspace's own, with only the programs that run there. */
  readonly place?: ComputerUsePlace;
  /**
   * Gets the screen for the next action of `sessionId`'s agent: waits while a person or another chat has it, until `goOn`
   * says that the turn was stopped. `changedHands`: a person had it since this agent's last action.
   */
  claim?(sessionId: string, goOn: () => boolean): Promise<{ changedHands: boolean }>;
  /** The chat's turn is over: it needs the screen no more, and its film ends without being kept. */
  release?(sessionId: string): void;
  /** The chat got a message (`from`: the member who wrote it): the screen they took from its agent is the agent's again. */
  messageFrom?(sessionId: string, from: string | undefined): void;
  /** What the agent did, for the film. */
  acted?(sessionId: string, step: ComputerUseStep): void;
  /** Films the screen from now on, for `sessionId`. */
  startFilm?(sessionId: string): Promise<void>;
  /** Ends the film and writes it to `folder`; null without a film. With `about`, the pictures are those of its marks and not of each step. */
  finishFilm?(sessionId: string, folder: string, about?: ComputerUseFilmAbout): Promise<ComputerUseFilm | null>;
}

export type ComputerUsePlace = 'computer' | 'workspace';

/** One thing the agent did on the screen, in words that hold nothing of what was typed. */
export interface ComputerUseStep {
  did: FilmDeed;
  /** What it was done to, as the agent names it ("New sale"), the keys that were pressed, or the program that opened. */
  what?: string;
  app?: string;
  /** When it began (ms). */
  at: number;
}

/** `open`: a program opened a window. Looking (a screenshot) is none. */
export const COMPUTER_USE_DEEDS = ['open', 'click', 'double_click', 'right_click', 'point', 'drag', 'scroll', 'type', 'press'] as const;
export type ComputerUseDeed = typeof COMPUTER_USE_DEEDS[number];
/** What a phone has and a computer has not (MCH-8); `language` and `place` name which one. */
export const PHONE_DEEDS = ['hold', 'back', 'home', 'recents', 'turn', 'offline', 'online', 'dark', 'light', 'language', 'place'] as const;
export type FilmDeed = ComputerUseDeed | typeof PHONE_DEEDS[number];
const FILM_DEEDS: ReadonlySet<unknown> = new Set([...COMPUTER_USE_DEEDS, ...PHONE_DEEDS]);

/** Stretches of time (ms) that a film is about, such as the lines that were tried, and the name of its files. */
export interface ComputerUseFilmAbout {
  name: string;
  marks: ReadonlyArray<{ from: number; until: number }>;
}

/** A film of the screen with a picture for each step; `video` and `picture` are files of `folder`. */
export interface ComputerUseFilm {
  folder: string;
  width: number;
  height: number;
  /** Absent when no film could be made: the pictures stay. */
  video?: { file: string; seconds: number; bytes: number };
  steps: Array<Pick<ComputerUseStep, 'did' | 'what' | 'app'> & { second?: number; picture?: string }>;
  /** For each mark that was asked for, in their order: where to jump to in the film, and a picture of its end. */
  marks?: Array<{ second?: number; picture: string }>;
}

// ---------------------------------------------------------------------------
// Tool request / result
// ---------------------------------------------------------------------------

export const COMPUTER_USE_ACTIONS = [
  'list_apps',
  'screenshot',
  'click',
  'double_click',
  'right_click',
  'move',
  'drag',
  'scroll',
  'type',
  'key',
  'focus',
  'cursor_position',
] as const;

/** The film's own actions: only a cloud workspace's screen has them (`ComputerUseHost.startFilm`). */
export const COMPUTER_USE_FILM_ACTIONS = ['start_film', 'stop_film'] as const;

export type ComputerUseAction = typeof COMPUTER_USE_ACTIONS[number] | typeof COMPUTER_USE_FILM_ACTIONS[number];

/** Actions that only look (allowed in Explore mode). */
export const COMPUTER_USE_READ_ONLY_ACTIONS: ReadonlySet<ComputerUseAction> = new Set([
  'list_apps',
  'screenshot',
  'cursor_position',
]);

export interface ComputerUseRequest {
  action: ComputerUseAction;
  /** Target app (name as listed by `list_apps`). */
  app?: string;
  /** Target window id when the app has several windows. */
  window?: string;
  x?: number;
  y?: number;
  to_x?: number;
  to_y?: number;
  direction?: ComputerUseScrollDirection;
  amount?: number;
  text?: string;
  keys?: string;
  /** What the action is done to, in the program's own words: a button's or a field's name. For the film's steps. */
  target?: string;
}

export interface ComputerUseResult {
  text: string;
  film?: ComputerUseFilm;
  image?: { data: string; mimeType: 'image/png'; width: number; height: number };
}

/**
 * The answer to a per-app prompt. `dismissed`: nobody answered (the turn was stopped, the session
 * went away or the prompt timed out), which is not the user saying no, so it is not remembered.
 */
export type ComputerUsePermissionAnswer = 'once' | 'always' | 'deny' | 'dismissed';

/** The most of `ComputerUseRequest.target` that is kept. */
export const COMPUTER_USE_TARGET_CHARS = 80;

/** Session-bound entry point the `computer_use` tool calls (registered per session). */
export interface ComputerUseFns {
  execute(request: ComputerUseRequest): Promise<ComputerUseResult>;
}

// ---------------------------------------------------------------------------
// Transcript helpers (pure)
// ---------------------------------------------------------------------------

export const COMPUTER_USE_TOOL_NAME = 'computer_use';

/** Title of the transcript's screenshot previews (also the thumbnail's alt text). */
export const COMPUTER_USE_SCREENSHOT_TITLE = 'Computer use screenshot';

/** True for `computer_use` with or without a namespace (`mcp__session__computer_use`). */
export function isComputerUseToolName(toolName: string): boolean {
  return /(?:^|__)computer_use$/.test(toolName.trim());
}

/** True for `phone_tool` (MCH-8): its answers hold screenshots and films in the same way. */
export function isPhoneToolName(toolName: string): boolean {
  return /(?:^|__)phone_tool$/.test(toolName.trim());
}

/** Saved screenshot path from a `computer_use` result (for the transcript thumbnail). */
export function extractComputerUseScreenshotPath(resultText: string | undefined): string | null {
  if (!resultText) return null;
  const match = resultText.match(/```image-preview\s*\n([\s\S]*?)\n```/);
  if (!match) return null;
  try {
    const spec = JSON.parse(match[1]!) as { src?: unknown };
    return typeof spec.src === 'string' ? spec.src : null;
  } catch {
    return null;
  }
}

/** The film a `computer_use` result ends with (`stop_film`), for its card in the chat. */
export interface ScreenFilmBlock {
  /** Absolute paths. */
  video?: string;
  seconds?: number;
  /** It was made on a phone. */
  isPhone?: boolean;
  steps: Array<{ did: FilmDeed; what?: string; app?: string; second?: number; picture?: string }>;
}

const FILM_BLOCK = /```screen-film\s*\n([\s\S]*?)\n```/;

export function screenFilmBlock(film: ComputerUseFilm, join: (folder: string, file: string) => string): string {
  const block: ScreenFilmBlock = {
    ...(film.video ? { video: join(film.folder, film.video.file), seconds: Math.round(film.video.seconds) } : {}),
    steps: film.steps.map(({ picture, ...step }) => ({ ...step, ...(picture ? { picture: join(film.folder, picture) } : {}) })),
  };
  // Fewer backticks than a fence: a step's name cannot end the block
  return ['```screen-film', JSON.stringify(block).replace(/`/g, '\\u0060'), '```'].join('\n');
}

/** The film of a `computer_use` result, or null. Reads only what {@link screenFilmBlock} writes. */
export function extractScreenFilm(resultText: string | undefined): ScreenFilmBlock | null {
  const match = resultText?.match(FILM_BLOCK);
  if (!match) return null;
  try {
    const read = JSON.parse(match[1]!) as Partial<ScreenFilmBlock> | null;
    if (!read || !Array.isArray(read.steps)) return null;
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
    const steps = read.steps.flatMap((step) => {
      if (!step || !FILM_DEEDS.has(step.did)) return [];
      const [what, app, second, picture] = [text(step.what), text(step.app), number(step.second), text(step.picture)];
      return [{ did: step.did, ...(what ? { what } : {}), ...(app ? { app } : {}), ...(second !== undefined ? { second } : {}), ...(picture ? { picture } : {}) }];
    });
    const [video, seconds] = [text(read.video), number(read.seconds)];
    if (!video && !steps.some(step => step.picture)) return null;
    return { ...(video ? { video, ...(seconds !== undefined ? { seconds } : {}) } : {}), steps };
  } catch {
    return null;
  }
}
