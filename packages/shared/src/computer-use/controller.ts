/**
 * Computer use controller: one per session. Applies the user's settings (on/off, mode,
 * blocklist, saved "Always allow" apps), asks the user before the agent uses an app for the
 * first time, and turns a tool request into calls on the desktop {@link ComputerUseHost}.
 */

import {
  appListIncludes,
  createSessionAppGrants,
  decideAppAccess,
  normalizeAppName,
  resolveTargetWindow,
  type SessionAppGrants,
} from './app-policy.ts';
import {
  ENTIRE_SCREEN_APP,
  type ComputerUseCapture,
  type ComputerUseHost,
  type ComputerUsePermissionAnswer,
  type ComputerUseRequest,
  type ComputerUseResult,
  type ComputerUseSettings,
  type ComputerUseWindow,
} from './types.ts';

export interface ComputerUsePermissionPrompt {
  /** App the agent wants to use, or {@link ENTIRE_SCREEN_APP}. */
  app: string;
  /** What the agent is about to do, for the prompt. */
  action: string;
  windowTitle?: string;
}

export interface ComputerUseControllerOptions {
  host: ComputerUseHost;
  getSettings: () => ComputerUseSettings;
  /** Show the per-app prompt and wait for the user's answer. */
  requestPermission: (prompt: ComputerUsePermissionPrompt) => Promise<ComputerUsePermissionAnswer>;
  /** "Always allow": save the app in the settings. */
  rememberAllowedApp: (app: string) => void;
  /** Seconds without keyboard/mouse use before a background action runs (default 1). */
  idleThresholdSeconds?: number;
  /** How long a background action waits for the user to pause (default 15 s). */
  maxIdleWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const POINTER_ACTIONS = new Set(['click', 'double_click', 'right_click', 'move', 'drag', 'scroll']);
const INPUT_ACTIONS = new Set([...POINTER_ACTIONS, 'type', 'key']);

function describeBounds(w: ComputerUseWindow): string {
  return `${w.bounds.width}x${w.bounds.height} at (${w.bounds.x},${w.bounds.y})`;
}

function blockedMessage(app: string): string {
  return `"${app}" is on the computer use blocklist (Settings > App > Computer use), so it cannot be used. Do not try to work around this; tell the user.`;
}

function requireNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`"${name}" is required for this action (a number).`);
  }
  return Math.round(value);
}

export class ComputerUseController {
  private readonly grants: SessionAppGrants = createSessionAppGrants();
  private readonly pendingPrompts = new Map<string, Promise<void>>();
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ComputerUseControllerOptions) {
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  async execute(request: ComputerUseRequest): Promise<ComputerUseResult> {
    const settings = this.options.getSettings();
    if (!settings.enabled) {
      throw new Error('Computer use is turned off. The user can turn it on in Settings > App > Computer use.');
    }
    const unavailable = await this.options.host.unavailableReason();
    if (unavailable) throw new Error(unavailable);

    switch (request.action) {
      case 'list_apps':
        return this.listApps(settings);
      case 'cursor_position': {
        const pos = await this.options.host.pointerPosition();
        return { text: `Pointer at screen (${pos.x},${pos.y}).` };
      }
      case 'screenshot':
        return this.screenshot(request, settings);
      case 'focus':
        return this.focus(request, settings);
      default:
        if (INPUT_ACTIONS.has(request.action)) return this.input(request, settings);
        throw new Error(`Unknown action "${String(request.action)}".`);
    }
  }

  // ---------------------------------------------------------------------------
  // Permission
  // ---------------------------------------------------------------------------

  /** Throws unless the agent may use `app` (asks the user the first time). */
  async ensureAccess(app: string, settings: ComputerUseSettings, action: string, windowTitle?: string): Promise<void> {
    const access = decideAppAccess(app, settings, this.grants);
    if (access === 'allowed') return;
    if (access === 'blocked') {
      throw new Error(blockedMessage(app));
    }
    if (access === 'denied') {
      throw new Error(`The user denied access to "${app}" for this session. Do not use this app; ask the user if you need it.`);
    }

    const key = normalizeAppName(app);
    let pending = this.pendingPrompts.get(key);
    if (!pending) {
      pending = this.options.requestPermission({ app, action, windowTitle }).then((answer) => {
        if (answer === 'deny') {
          this.grants.denied.add(key);
          return;
        }
        this.grants.allowed.add(key);
        if (answer === 'always') this.options.rememberAllowedApp(app);
      }).finally(() => this.pendingPrompts.delete(key));
      this.pendingPrompts.set(key, pending);
    }
    await pending;
    if (this.grants.denied.has(key)) {
      throw new Error(`The user denied access to "${app}". Do not use this app; ask the user if you need it.`);
    }
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  private async listApps(settings: ComputerUseSettings): Promise<ComputerUseResult> {
    const windows = await this.options.host.listWindows();
    const byApp = new Map<string, ComputerUseWindow[]>();
    for (const w of windows) {
      const list = byApp.get(w.app) ?? [];
      list.push(w);
      byApp.set(w.app, list);
    }
    const lines: string[] = [];
    for (const [app, appWindows] of byApp) {
      const access = decideAppAccess(app, settings, this.grants);
      if (access === 'blocked') {
        lines.push(`- ${app} [blocked: never use]`);
        continue;
      }
      const status = access === 'allowed' ? 'allowed' : access === 'denied' ? 'denied by the user' : 'asks the user first';
      lines.push(`- ${app} [${status}]`);
      for (const w of appWindows) {
        lines.push(`  - window ${w.id}${w.focused ? ' (focused)' : ''}: "${w.title}" ${describeBounds(w)}`);
      }
    }
    const modeLine = settings.mode === 'full'
      ? 'Mode: Full control. Screenshots without `app` show the entire screen; coordinates without `app` are screen coordinates.'
      : 'Mode: background windows. Name the app in every action; coordinates are relative to that app\'s window screenshot.';
    return {
      text: lines.length > 0
        ? `Open apps:\n${lines.join('\n')}\n\n${modeLine}`
        : `No app windows are open (the Nexgile Code window itself is never listed).\n\n${modeLine}`,
    };
  }

  private async findWindow(request: ComputerUseRequest): Promise<ComputerUseWindow | null> {
    if (!request.app && !request.window) return null;
    // A blocked app is refused by name, whether or not it is open.
    if (request.app && appListIncludes(this.options.getSettings().blockedApps, request.app)) {
      throw new Error(blockedMessage(request.app));
    }
    const windows = await this.options.host.listWindows();
    const target = resolveTargetWindow(windows, request);
    if (!target) {
      throw new Error(`No open window for ${request.app ? `app "${request.app}"` : `window ${request.window}`}. Run the "list_apps" action to see open apps.`);
    }
    return target;
  }

  private captureResult(capture: ComputerUseCapture, text: string): ComputerUseResult {
    return {
      text,
      image: {
        data: capture.png.toString('base64'),
        mimeType: 'image/png',
        width: capture.width,
        height: capture.height,
      },
    };
  }

  private async screenshot(request: ComputerUseRequest, settings: ComputerUseSettings): Promise<ComputerUseResult> {
    const target = await this.findWindow(request);
    if (target) {
      await this.ensureAccess(target.app, settings, 'take a screenshot', target.title);
      const capture = await this.options.host.captureWindow(target);
      return this.captureResult(capture,
        `Screenshot of ${target.app} window ${target.id} "${target.title}" (${capture.width}x${capture.height}). `
        + `For actions on ${target.app}, pass app "${target.app}" and x/y relative to this image (0,0 is its top-left corner).`);
    }

    if (settings.mode === 'background') {
      // Background mode works window by window; the whole screen needs a once-per-session OK.
      await this.ensureAccess(ENTIRE_SCREEN_APP, settings, 'see the entire screen');
    }
    const capture = await this.options.host.captureScreen();
    return this.captureResult(capture,
      `Screenshot of the entire screen (${capture.width}x${capture.height}). `
      + (settings.mode === 'full'
        ? 'Without `app`, x/y are screen coordinates as in this image.'
        : 'In background-window mode, act on one app at a time: pass `app` and coordinates relative to a screenshot of that app\'s window.'));
  }

  private async focus(request: ComputerUseRequest, settings: ComputerUseSettings): Promise<ComputerUseResult> {
    const target = await this.findWindow(request);
    if (!target) throw new Error('"focus" needs `app` (or `window`). Run "list_apps" to see open apps.');
    await this.ensureAccess(target.app, settings, 'bring its window to the front', target.title);
    if (settings.mode === 'background') {
      return { text: `${target.app} is ready. In background-window mode its window comes forward only while an action runs, then the user's window gets focus back.` };
    }
    await this.options.host.focusWindow(target.id);
    return { text: `Focused ${target.app} window ${target.id} "${target.title}".` };
  }

  private async waitForUserIdle(): Promise<void> {
    const threshold = this.options.idleThresholdSeconds ?? 1;
    const maxWait = this.options.maxIdleWaitMs ?? 15_000;
    let waited = 0;
    while (this.options.host.userIdleSeconds() < threshold) {
      if (waited >= maxWait) {
        throw new Error('The user is using the keyboard or mouse right now. Wait a moment and try again.');
      }
      await this.sleep(250);
      waited += 250;
    }
  }

  private async input(request: ComputerUseRequest, settings: ComputerUseSettings): Promise<ComputerUseResult> {
    const host = this.options.host;
    const target = await this.findWindow(request);
    const background = settings.mode === 'background';

    if (!target) {
      if (background) {
        throw new Error('In background-window mode every action names its app: pass `app` (see "list_apps") and coordinates relative to that app\'s window screenshot.');
      }
      // Full control without a named app: input goes to whatever is in front, which must be allowed.
      const active = await host.activeWindow();
      if (active?.own) {
        throw new Error('The Nexgile Code window is in front. Pass `app` to say which app to act on.');
      }
      if (active) await this.ensureAccess(active.app, settings, request.action, active.title);
    } else {
      await this.ensureAccess(target.app, settings, request.action, target.title);
    }

    // Window-relative coordinates → screen coordinates.
    const toScreen = (xName: 'x' | 'to_x', yName: 'y' | 'to_y'): { x: number; y: number } => {
      const x = requireNumber(request[xName], xName);
      const y = requireNumber(request[yName], yName);
      if (!target) return { x, y };
      if (x < 0 || y < 0 || x >= target.bounds.width || y >= target.bounds.height) {
        throw new Error(`(${x},${y}) is outside the ${target.app} window (${target.bounds.width}x${target.bounds.height}). Use coordinates from a screenshot of that window.`);
      }
      return { x: target.bounds.x + x, y: target.bounds.y + y };
    };

    // Validate before touching anything.
    const action = request.action;
    let from: { x: number; y: number } | undefined;
    let to: { x: number; y: number } | undefined;
    if (POINTER_ACTIONS.has(action)) {
      from = toScreen('x', 'y');
      if (action === 'drag') to = toScreen('to_x', 'to_y');
    }
    if (action === 'type' && (typeof request.text !== 'string' || request.text.length === 0)) {
      throw new Error('"type" needs `text`.');
    }
    if (action === 'key' && (typeof request.keys !== 'string' || !request.keys.trim())) {
      throw new Error('"key" needs `keys`, e.g. "Return" or "ctrl+s".');
    }

    let previousActive: ComputerUseWindow | null = null;
    let previousPointer: { x: number; y: number } | null = null;
    if (background) {
      await this.waitForUserIdle();
      previousActive = await host.activeWindow().catch(() => null);
      previousPointer = await host.pointerPosition().catch(() => null);
    }

    if (target && !target.focused) await host.focusWindow(target.id);

    try {
      switch (action) {
        case 'click':
          await host.click(from!.x, from!.y, { button: 'left', count: 1 });
          break;
        case 'double_click':
          await host.click(from!.x, from!.y, { button: 'left', count: 2 });
          break;
        case 'right_click':
          await host.click(from!.x, from!.y, { button: 'right', count: 1 });
          break;
        case 'move':
          await host.mouseMove(from!.x, from!.y);
          break;
        case 'drag':
          await host.drag(from!.x, from!.y, to!.x, to!.y);
          break;
        case 'scroll':
          await host.scroll(from!.x, from!.y, request.direction ?? 'down', Math.max(1, Math.min(50, Math.round(request.amount ?? 3))));
          break;
        case 'type':
          await host.typeText(request.text!);
          break;
        case 'key':
          await host.pressKey(request.keys!.trim());
          break;
      }
    } finally {
      if (background) {
        // Give the user their window and pointer back.
        if (previousActive && previousActive.id !== target?.id) {
          await host.focusWindow(previousActive.id).catch(() => {});
        }
        if (previousPointer && POINTER_ACTIONS.has(action)) {
          await host.mouseMove(previousPointer.x, previousPointer.y).catch(() => {});
        }
      }
    }

    const where = target ? ` in ${target.app}` : '';
    const what = action === 'type'
      ? `Typed ${request.text!.length} characters${where}.`
      : action === 'key'
        ? `Pressed ${request.keys!.trim()}${where}.`
        : action === 'drag'
          ? `Dragged from (${request.x},${request.y}) to (${request.to_x},${request.to_y})${where}.`
          : `${action.replace('_', ' ')} at (${request.x},${request.y})${where}.`;
    return { text: `${what[0]!.toUpperCase()}${what.slice(1)} Take a screenshot to check the result.` };
  }
}
