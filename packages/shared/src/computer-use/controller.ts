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
  imagePointToScreen,
  screenPointToImage,
  screenshotSize,
  windowsAt,
  type ScreenshotSize,
} from './screen-geometry.ts';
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
  /**
   * Called before every action that looks at or controls the computer (not `list_apps` or
   * `cursor_position`). Throws when another session is using the computer right now.
   */
  claim?: () => void;
}

const POINTER_ACTIONS = new Set(['click', 'double_click', 'right_click', 'move', 'drag', 'scroll']);
const INPUT_ACTIONS = new Set([...POINTER_ACTIONS, 'type', 'key']);

function describeBounds(w: ComputerUseWindow): string {
  return `${w.bounds.width}x${w.bounds.height} at (${w.bounds.x},${w.bounds.y})`;
}

function blockedMessage(app: string): string {
  return `"${app}" is on the computer use blocklist (Settings > App > Computer use), so it cannot be used. Do not try to work around this; tell the user.`;
}

const OWN_APP_NAME = 'Nexgile Code';

function sameApp(a: ComputerUseWindow, b: ComputerUseWindow): boolean {
  return a.id === b.id || (!!a.app && normalizeAppName(a.app) === normalizeAppName(b.app));
}

function ownWindowMessage(where: string): string {
  return `${where} is a Nexgile Code window. The agent never sees or uses the Nexgile Code app itself; nothing was done. Do not try to work around this.`;
}

function scaledNote(size: ScreenshotSize, width: number, height: number): string {
  return size.scale < 1 ? `, scaled down from ${Math.round(width)}x${Math.round(height)}` : '';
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

    if (request.action !== 'list_apps' && request.action !== 'cursor_position') this.options.claim?.();

    switch (request.action) {
      case 'list_apps':
        return this.listApps(settings);
      case 'cursor_position':
        return this.cursorPosition();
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

  /** Windows a screenshot must not show: this app's own, blocked apps and apps the user denied. */
  private hidePredicate(settings: ComputerUseSettings): (window: ComputerUseWindow) => boolean {
    return (window) => {
      if (window.own) return true;
      const access = decideAppAccess(window.app, settings, this.grants);
      return access === 'blocked' || access === 'denied';
    };
  }

  private hiddenNote(capture: ComputerUseCapture): string {
    if (!capture.hidden || capture.hidden.length === 0) return '';
    const names = [...new Set(capture.hidden.map(w => (w.own ? OWN_APP_NAME : w.app)))];
    return ` Blacked out in this image: ${names.join(', ')} (Nexgile Code itself, blocked apps and apps the user denied are never shown). Do not try to see or use them.`;
  }

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  private async cursorPosition(): Promise<ComputerUseResult> {
    const host = this.options.host;
    const pos = await host.pointerPosition();
    const screen = await host.screenBounds();
    const image = screenshotSize(screen.width, screen.height);
    if (image.scale === 1 && screen.x === 0 && screen.y === 0) {
      return { text: `Pointer at screen (${pos.x},${pos.y}).` };
    }
    const p = screenPointToImage(pos, screen, image);
    return { text: `Pointer at (${p.x},${p.y}) in whole-screen screenshot coordinates (${image.width}x${image.height}); screen (${pos.x},${pos.y}).` };
  }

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
    const host = this.options.host;
    const hide = this.hidePredicate(settings);
    const target = await this.findWindow(request);
    if (target) {
      await this.ensureAccess(target.app, settings, 'take a screenshot', target.title);
      const size = screenshotSize(target.bounds.width, target.bounds.height);
      const capture = await host.captureWindow(target, { hide, size: { width: size.width, height: size.height } });
      return this.captureResult(capture,
        `Screenshot of ${target.app} window ${target.id} "${target.title}" (${capture.width}x${capture.height}${scaledNote(size, target.bounds.width, target.bounds.height)}). `
        + `For actions on ${target.app}, pass app "${target.app}" and x/y in this image (0,0 is its top-left corner).`
        + this.hiddenNote(capture));
    }

    // The whole screen shows every app at once, so it needs the user's OK once per session (both modes).
    await this.ensureAccess(ENTIRE_SCREEN_APP, settings, 'see the entire screen');
    const screen = await host.screenBounds();
    const size = screenshotSize(screen.width, screen.height);
    const capture = await host.captureScreen({ hide, size: { width: size.width, height: size.height } });
    return this.captureResult(capture,
      `Screenshot of the entire screen (${capture.width}x${capture.height}${scaledNote(size, screen.width, screen.height)}). `
      + (settings.mode === 'full'
        ? 'Without `app`, x/y are coordinates in this image.'
        : 'In background-window mode, act on one app at a time: pass `app` and coordinates in a screenshot of that app\'s window.')
      + this.hiddenNote(capture));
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

  /**
   * The agent's pointer action at screen point `point` must land in the window it means: the
   * target app's window, or (Full control without `app`) a window of an app the user allows.
   * Never in Nexgile Code itself or a blocked or denied app.
   */
  private async checkPoint(
    point: { x: number; y: number },
    shown: { x: number; y: number },
    target: ComputerUseWindow | null,
    settings: ComputerUseSettings,
    action: string,
  ): Promise<void> {
    const stack = await this.options.host.stackedWindows();
    const under = windowsAt(stack.windows, point.x, point.y);
    const where = target ? `(${shown.x},${shown.y}) in the ${target.app} window` : `Point (${shown.x},${shown.y}) in the screenshot`;

    const refuse = (window: ComputerUseWindow): void => {
      if (window.own) throw new Error(ownWindowMessage(`${where} is covered by a window that`));
      const access = decideAppAccess(window.app, settings, this.grants);
      if (access === 'blocked') {
        throw new Error(`${where} is covered by a window of ${window.app}, which is on the computer use blocklist, so nothing was done. Do not try to work around this; tell the user.`);
      }
      if (access === 'denied') {
        throw new Error(`${where} is covered by a window of ${window.app}, which the user denied for this session, so nothing was done.`);
      }
    };

    if (stack.ordered) {
      const top = under[0];
      if (!top) return; // The desktop, or a part of the target no other window covers.
      if (target && sameApp(top, target)) return;
      if (top.own) {
        throw new Error(ownWindowMessage(target ? `${where} is covered by a window that` : `${where} is in a window that`));
      }
      refuse(top);
      if (target) {
        throw new Error(`${where} is covered by a window of ${top.app} ("${top.title}"), so nothing was done. Take a new screenshot; if the window is still in the way, ask the user to move it.`);
      }
      await this.ensureAccess(top.app, settings, action, top.title);
      return;
    }

    // The platform cannot tell which window is in front.
    if (target) return; // The target was just brought to the front.
    for (const window of under) {
      if (window.own) throw new Error(ownWindowMessage(`${where} may be in a window that`) + ' Pass `app` to say which app to act on.');
      refuse(window);
    }
    for (const window of under) await this.ensureAccess(window.app, settings, action, window.title);
  }

  /** After bringing `target` forward, typing must go to it, not to whatever kept the focus. */
  private async checkKeyboardFocus(target: ComputerUseWindow): Promise<void> {
    const active = await this.options.host.activeWindow().catch(() => null);
    if (!active || sameApp(active, target)) return; // Unknown focus (some Linux setups) or the target.
    if (active.own) {
      throw new Error(`Could not bring ${target.app} to the front: Nexgile Code still has the keyboard focus, so nothing was typed. Try again, or ask the user to click the ${target.app} window.`);
    }
    throw new Error(`Could not bring ${target.app} to the front: ${active.app} has the keyboard focus, so nothing was typed. Try again, or ask the user to click the ${target.app} window.`);
  }

  private async input(request: ComputerUseRequest, settings: ComputerUseSettings): Promise<ComputerUseResult> {
    const host = this.options.host;
    const target = await this.findWindow(request);
    const background = settings.mode === 'background';
    const action = request.action;
    const pointer = POINTER_ACTIONS.has(action);

    if (!target && background) {
      throw new Error('In background-window mode every action names its app: pass `app` (see "list_apps") and coordinates relative to that app\'s window screenshot.');
    }
    if (target) await this.ensureAccess(target.app, settings, action, target.title);

    // Coordinates are in the screenshot the agent took: of the target window, or of the whole screen.
    const area = target ? target.bounds : await host.screenBounds();
    const image = screenshotSize(area.width, area.height);
    const toScreen = (xName: 'x' | 'to_x', yName: 'y' | 'to_y'): { x: number; y: number } => {
      const x = requireNumber(request[xName], xName);
      const y = requireNumber(request[yName], yName);
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) {
        throw new Error(target
          ? `(${x},${y}) is outside the ${target.app} window screenshot (${image.width}x${image.height}). Use coordinates from a screenshot of that window.`
          : `(${x},${y}) is outside the screen screenshot (${image.width}x${image.height}). Use coordinates from a whole-screen screenshot.`);
      }
      return imagePointToScreen({ x, y }, area, image);
    };

    // Validate before touching anything.
    let from: { x: number; y: number } | undefined;
    let to: { x: number; y: number } | undefined;
    if (pointer) {
      from = toScreen('x', 'y');
      if (action === 'drag') to = toScreen('to_x', 'to_y');
    }
    if (action === 'type' && (typeof request.text !== 'string' || request.text.length === 0)) {
      throw new Error('"type" needs `text`.');
    }
    if (action === 'key' && (typeof request.keys !== 'string' || !request.keys.trim())) {
      throw new Error('"key" needs `keys`, e.g. "Return" or "ctrl+s".');
    }

    // Full control without `app`: keys go to the focused window, which must be an allowed app.
    let keyboardApp: ComputerUseWindow | null = null;
    if (!target && !pointer) {
      keyboardApp = await host.activeWindow();
      if (!keyboardApp) throw new Error('No window has the keyboard focus. Pass `app` to say which app to type into.');
      if (keyboardApp.own) throw new Error('The Nexgile Code window has the keyboard focus. Pass `app` to say which app to act on.');
      await this.ensureAccess(keyboardApp.app, settings, action, keyboardApp.title);
    }

    let previousActive: ComputerUseWindow | null = null;
    let previousPointer: { x: number; y: number } | null = null;
    if (background) {
      await this.waitForUserIdle();
      previousActive = await host.activeWindow().catch(() => null);
      previousPointer = await host.pointerPosition().catch(() => null);
    }

    try {
      if (target && !target.focused) await host.focusWindow(target.id);
      if (pointer) {
        await this.checkPoint(from!, { x: request.x!, y: request.y! }, target, settings, action);
        if (to) await this.checkPoint(to, { x: request.to_x!, y: request.to_y! }, target, settings, action);
      } else if (target) {
        await this.checkKeyboardFocus(target);
      }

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
        if (previousPointer && pointer) {
          await host.mouseMove(previousPointer.x, previousPointer.y).catch(() => {});
        }
      }
    }

    const appName = target?.app ?? keyboardApp?.app;
    const where = appName ? ` in ${appName}` : '';
    let what: string;
    if (action === 'type') {
      const text = request.text!;
      what = `Typed ${text.length} characters${where}.`;
      const breaks = /\r?\n/.test(text);
      const tabs = text.includes('\t');
      if (breaks || tabs) {
        const parts = [breaks ? 'each line break as the Return key' : '', tabs ? 'each tab as the Tab key' : ''].filter(Boolean).join(' and ');
        what += ` The text was typed as keys, ${parts}, which can submit a form or move to another field; check that all of the text arrived.`;
      }
    } else if (action === 'key') {
      what = `Pressed ${request.keys!.trim()}${where}.`;
    } else if (action === 'drag') {
      what = `Dragged from (${request.x},${request.y}) to (${request.to_x},${request.to_y})${where}.`;
    } else {
      what = `${action.replace('_', ' ')} at (${request.x},${request.y})${where}.`;
    }
    return { text: `${what[0]!.toUpperCase()}${what.slice(1)} Take a screenshot to check the result.` };
  }
}
