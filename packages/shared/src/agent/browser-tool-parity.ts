/**
 * Browser tool surface parity (BRW-14): every tool of the Nexgile Coding Agent's browser
 * (`src/shared/browserTools.ts`, 48 tools, Playwright's names) and how OpenCode reaches it. OpenCode
 * offers one CLI-style tool, `browser_tool`, plus `browser_request_takeover` and
 * `browser_handle_dialog`; every capability is a command of `browser_tool` unless the row says
 * otherwise. Commands marked ➕ are OpenCode's own and stay (clipboard, downloads,
 * screenshot-region, windows, release, hide, focus).
 *
 * | Coding Agent tool              | OpenCode                                                        |
 * |--------------------------------|-----------------------------------------------------------------|
 * | browser_navigate               | `navigate <url>` (`open` opens the browser first)               |
 * | browser_navigate_back          | `back` (and `forward`)                                          |
 * | browser_snapshot               | `snapshot`                                                      |
 * | browser_click                  | `click <ref>`                                                   |
 * | browser_type                   | `fill <ref> <text>`; `type <text>` into the focused field       |
 * | browser_fill_form              | `fill-form <ref>=<value> …` or `["fill-form", "<json fields>"]` |
 * | browser_select_option          | `select <ref> <value>`                                          |
 * | browser_hover                  | `hover <ref>`                                                   |
 * | browser_drag                   | `drag <x1> <y1> <x2> <y2>` (from a screenshot or snapshot)      |
 * | browser_drop                   | `drop <ref> --path <file> --data <mime>=<value>`                |
 * | browser_press_key              | `key <key> [modifiers]`                                         |
 * | browser_file_upload            | `upload <ref> <path…>`; a file chooser card: `pick` (BRW-11)    |
 * | browser_handle_dialog          | tool `browser_handle_dialog` (BRW-11)                           |
 * | browser_tabs                   | `tabs [list/select <n>/close <n>]`; a new page is a `session`   |
 * | browser_wait_for               | `wait <text/selector/url/network-idle> …`                       |
 * | browser_take_screenshot        | `screenshot [--full] [--scale css|device] [--name <n>]` (➕ region, `--annotated`) |
 * | browser_console_messages       | `console [limit] [level]`                                       |
 * | browser_network_requests       | `network [limit] [status]` (numbered)                           |
 * | browser_network_request        | `network-request <n> [part]`                                    |
 * | browser_evaluate               | `evaluate <expression>`                                         |
 * | browser_find                   | `find <query>`                                                  |
 * | browser_resize                 | `window-resize <width> <height>`                                |
 * | browser_emulate_media          | `emulate-media …` (BRW-10; ➕ `device <phone/tablet/desktop>`)   |
 * | browser_close                  | `close` (➕ `release`, `hide`)                                  |
 * | browser_verify_element_visible | `verify-element <role> <name>`                                  |
 * | browser_verify_text_visible    | `verify-text <text>`                                            |
 * | browser_verify_list_visible    | `verify-list <ref> <item> [item…]`                              |
 * | browser_verify_value           | `verify-value <ref> <type> <value>`                             |
 * | browser_generate_locator       | `generate-locator <ref>`                                        |
 * | browser_start_tracing          | `start-tracing` (BRW-08)                                        |
 * | browser_stop_tracing           | `stop-tracing` (BRW-08)                                         |
 * | browser_request_takeover       | tool `browser_request_takeover` (BRW-03)                        |
 * | browser_check_accessibility    | `check-accessibility [selector]` (axe-core, offline)            |
 * | browser_start_video            | `start-video [gif/webm]` (BRW-08)                               |
 * | browser_stop_video             | `stop-video` (BRW-08)                                           |
 * | browser_video_chapter          | `video-chapter <title>` (BRW-08)                                |
 * | browser_start_recording        | tool `browser_request_takeover` with `record: true` (BRW-09; ➕ Record workflow) |
 * | browser_stop_recording         | the user's Done ends it; the result names the saved e2e test    |
 * | browser_mouse_move_xy          | `mouse-move <x> <y>`                                            |
 * | browser_mouse_click_xy         | `mouse-click <x> <y> [button] [--count n] [--delay ms]`         |
 * |                                | (➕ `click-at <x> <y>`, a person-like click)                    |
 * | browser_mouse_drag_xy          | `drag <x1> <y1> <x2> <y2>`                                      |
 * | browser_mouse_down             | `mouse-down [button]`                                           |
 * | browser_mouse_up               | `mouse-up [button]`                                             |
 * | browser_mouse_wheel            | `mouse-wheel <deltaX> <deltaY>` (➕ `scroll <direction>`)       |
 * | browser_route                  | `route <pattern> --status <n> --body <text> --content-type <t>` |
 * | browser_route_list             | `route-list`                                                    |
 * | browser_unroute                | `unroute [pattern]`                                             |
 * | browser_network_state_set      | `network-state <online/offline>` (BRW-10's emulation command)   |
 *
 * The coordinates of the mouse commands are CSS pixels from the top left of the viewport, as in a
 * screenshot of the viewport. A route only answers requests the site rules allowed, never changes
 * or forwards one; the session bar then shows "Mocked", and every result ends with what is mocked.
 */

import {
  BROWSER_FIELD_TYPES,
  BROWSER_NETWORK_REQUEST_PARTS,
  browserLocatorFor,
  verifyElementValue,
  verifyListItems,
  type BrowserElementFacts,
  type BrowserFieldType,
  type BrowserMouseButton,
  type BrowserNetworkRequestPart,
  type BrowserPageToolRequest,
} from '@nexgile/protocol/browser-page-tools';
import type { BrowserPaneFns } from './browser-tools.ts';

/** One row of the table above, for tests and the help text. */
export interface BrowserToolParityRow {
  /** The Coding Agent's tool. */
  reference: string;
  /** The browser_tool command that reaches it, or the tool, or the issue that brings it. */
  opencode: string;
  /** `command`: a browser_tool command; `tool`: a tool of its own; `issue`: another parity issue brings it. */
  kind: 'command' | 'tool' | 'issue';
}

export const BROWSER_TOOL_PARITY: readonly BrowserToolParityRow[] = [
  { reference: 'browser_navigate', opencode: 'navigate', kind: 'command' },
  { reference: 'browser_navigate_back', opencode: 'back', kind: 'command' },
  { reference: 'browser_snapshot', opencode: 'snapshot', kind: 'command' },
  { reference: 'browser_click', opencode: 'click', kind: 'command' },
  { reference: 'browser_type', opencode: 'fill', kind: 'command' },
  { reference: 'browser_fill_form', opencode: 'fill-form', kind: 'command' },
  { reference: 'browser_select_option', opencode: 'select', kind: 'command' },
  { reference: 'browser_hover', opencode: 'hover', kind: 'command' },
  { reference: 'browser_drag', opencode: 'drag', kind: 'command' },
  { reference: 'browser_drop', opencode: 'drop', kind: 'command' },
  { reference: 'browser_press_key', opencode: 'key', kind: 'command' },
  { reference: 'browser_file_upload', opencode: 'upload', kind: 'command' },
  { reference: 'browser_handle_dialog', opencode: 'browser_handle_dialog', kind: 'tool' },
  { reference: 'browser_tabs', opencode: 'tabs', kind: 'command' },
  { reference: 'browser_wait_for', opencode: 'wait', kind: 'command' },
  { reference: 'browser_take_screenshot', opencode: 'screenshot', kind: 'command' },
  { reference: 'browser_console_messages', opencode: 'console', kind: 'command' },
  { reference: 'browser_network_requests', opencode: 'network', kind: 'command' },
  { reference: 'browser_network_request', opencode: 'network-request', kind: 'command' },
  { reference: 'browser_evaluate', opencode: 'evaluate', kind: 'command' },
  { reference: 'browser_find', opencode: 'find', kind: 'command' },
  { reference: 'browser_resize', opencode: 'window-resize', kind: 'command' },
  { reference: 'browser_emulate_media', opencode: 'emulate-media', kind: 'command' },
  { reference: 'browser_close', opencode: 'close', kind: 'command' },
  { reference: 'browser_verify_element_visible', opencode: 'verify-element', kind: 'command' },
  { reference: 'browser_verify_text_visible', opencode: 'verify-text', kind: 'command' },
  { reference: 'browser_verify_list_visible', opencode: 'verify-list', kind: 'command' },
  { reference: 'browser_verify_value', opencode: 'verify-value', kind: 'command' },
  { reference: 'browser_generate_locator', opencode: 'generate-locator', kind: 'command' },
  { reference: 'browser_start_tracing', opencode: 'start-tracing', kind: 'command' },
  { reference: 'browser_stop_tracing', opencode: 'stop-tracing', kind: 'command' },
  { reference: 'browser_request_takeover', opencode: 'browser_request_takeover', kind: 'tool' },
  { reference: 'browser_check_accessibility', opencode: 'check-accessibility', kind: 'command' },
  { reference: 'browser_start_video', opencode: 'start-video', kind: 'command' },
  { reference: 'browser_stop_video', opencode: 'stop-video', kind: 'command' },
  { reference: 'browser_video_chapter', opencode: 'video-chapter', kind: 'command' },
  { reference: 'browser_start_recording', opencode: 'browser_request_takeover', kind: 'tool' },
  { reference: 'browser_stop_recording', opencode: 'browser_request_takeover', kind: 'tool' },
  { reference: 'browser_mouse_move_xy', opencode: 'mouse-move', kind: 'command' },
  { reference: 'browser_mouse_click_xy', opencode: 'mouse-click', kind: 'command' },
  { reference: 'browser_mouse_drag_xy', opencode: 'drag', kind: 'command' },
  { reference: 'browser_mouse_down', opencode: 'mouse-down', kind: 'command' },
  { reference: 'browser_mouse_up', opencode: 'mouse-up', kind: 'command' },
  { reference: 'browser_mouse_wheel', opencode: 'mouse-wheel', kind: 'command' },
  { reference: 'browser_route', opencode: 'route', kind: 'command' },
  { reference: 'browser_route_list', opencode: 'route-list', kind: 'command' },
  { reference: 'browser_unroute', opencode: 'unroute', kind: 'command' },
  { reference: 'browser_network_state_set', opencode: 'network-state', kind: 'command' },
];

/** The browser_tool commands this module answers. */
export const PARITY_COMMANDS: ReadonlySet<string> = new Set([
  'hover',
  'mouse-move',
  'mouse-click',
  'mouse-down',
  'mouse-up',
  'mouse-wheel',
  'drop',
  'fill-form',
  'tabs',
  'network-request',
  'route',
  'route-list',
  'unroute',
  'check-accessibility',
  'verify-element',
  'verify-text',
  'verify-list',
  'verify-value',
  'generate-locator',
]);

/** The help lines for these commands, as `--help` lists them. */
export const PARITY_HELP_LINES: readonly string[] = [
  '  hover <ref>                                    move the mouse over an element',
  '  mouse-move <x> <y>                             move the mouse (CSS pixels of the viewport)',
  '  mouse-click <x> <y> [left|right|middle] [--count n] [--delay ms]',
  '  mouse-down [left|right|middle]                 press a button where the mouse is',
  '  mouse-up [left|right|middle]                   release it',
  '  mouse-wheel <deltaX> <deltaY>                  wheel where the mouse is (positive deltaY scrolls down)',
  '  drop <ref> [--path <file>]... [--data <mime>=<value>]...   drop files or data on an element',
  '  fill-form <ref>=<value> [<ref>=<value>...]      fill several fields (checkbox/radio: true|false)',
  '  tabs [list|select <n>|close <n>]               the browser pages of this chat',
  '  network-request <n> [request-headers|request-body|response-headers|response-body]',
  '  route <pattern> [--status <n>] [--body <text>] [--content-type <type>]   answer matching requests yourself',
  '  route-list                                     list the routes and whether the network is offline',
  '  unroute [pattern]                              remove a route (all without a pattern)',
  '  check-accessibility [selector]                 axe-core WCAG 2.2 A/AA check, worst rules first',
  '  verify-element <role> <accessible name>',
  '  verify-text <text>',
  '  verify-list <ref> <item> [item...]',
  '  verify-value <ref> <textbox|checkbox|radio|combobox|slider> <value>',
  '  generate-locator <ref>                         a Playwright locator for an element',
];

export interface ParityCommandResult {
  output: string;
  appendReleaseHint: boolean;
}

const MOUSE_BUTTONS: readonly BrowserMouseButton[] = ['left', 'right', 'middle'];

function requirePageTool(fns: BrowserPaneFns, cmd: string): NonNullable<BrowserPaneFns['pageTool']> {
  if (!fns.pageTool) throw new Error(`${cmd} is not available in this browser.`);
  return fns.pageTool;
}

function numberArg(raw: string | undefined, what: string, usage: string): number {
  const value = Number(raw);
  if (raw === undefined || raw === '' || !Number.isFinite(value)) throw new Error(`${what} must be a number. Usage: ${usage}`);
  return value;
}

function refArg(raw: string | undefined, usage: string): string {
  if (!raw) throw new Error(`Missing element ref. Usage: ${usage}`);
  return raw.startsWith('@') ? raw : `@${raw}`;
}

function buttonArg(raw: string | undefined): BrowserMouseButton | undefined {
  if (raw === undefined || raw.startsWith('--')) return undefined;
  const button = raw.toLowerCase() as BrowserMouseButton;
  if (!MOUSE_BUTTONS.includes(button)) throw new Error(`The mouse button is left, right or middle, not "${raw}".`);
  return button;
}

/** Every value after each `--flag` (one word each): `--path a --path b`. */
export function repeatedFlag(parts: readonly string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < parts.length; index++) {
    if (parts[index]!.toLowerCase() === flag && parts[index + 1] !== undefined) values.push(parts[++index]!);
  }
  return values;
}

/** The value after `--flag`, its words joined up to the next flag. */
function flagWords(parts: readonly string[], flag: string): string | undefined {
  const at = parts.findIndex(part => part.toLowerCase() === flag);
  if (at < 0) return undefined;
  const words: string[] = [];
  for (const part of parts.slice(at + 1)) {
    if (/^--[a-z]/i.test(part)) break;
    words.push(part);
  }
  return words.join(' ');
}

/** The page tool request a command asks for, or null for the commands answered here (fill-form, verify…). */
export function parsePageToolCommand(parts: readonly string[]): BrowserPageToolRequest | null {
  const cmd = parts[0]?.toLowerCase() ?? '';
  const rest = parts.slice(1);
  switch (cmd) {
    case 'hover':
      return { op: 'hover', ref: refArg(rest[0], 'hover <ref>') };
    case 'mouse-move':
      return { op: 'mouse-move', x: numberArg(rest[0], 'x', 'mouse-move <x> <y>'), y: numberArg(rest[1], 'y', 'mouse-move <x> <y>') };
    case 'mouse-click': {
      const usage = 'mouse-click <x> <y> [left|right|middle] [--count n] [--delay ms]';
      const count = flagWords(rest, '--count');
      const delay = flagWords(rest, '--delay');
      return {
        op: 'mouse-click',
        x: numberArg(rest[0], 'x', usage),
        y: numberArg(rest[1], 'y', usage),
        ...(buttonArg(rest[2]) ? { button: buttonArg(rest[2]) } : {}),
        ...(count !== undefined ? { clickCount: numberArg(count, '--count', usage) } : {}),
        ...(delay !== undefined ? { delayMs: numberArg(delay, '--delay', usage) } : {}),
      };
    }
    case 'mouse-down':
    case 'mouse-up': {
      const button = buttonArg(rest[0]);
      return { op: cmd, ...(button ? { button } : {}) };
    }
    case 'mouse-wheel': {
      const usage = 'mouse-wheel <deltaX> <deltaY>';
      return { op: 'mouse-wheel', deltaX: numberArg(rest[0], 'deltaX', usage), deltaY: numberArg(rest[1], 'deltaY', usage) };
    }
    case 'drop': {
      const usage = 'drop <ref> [--path <file>]... [--data <mime>=<value>]...';
      const ref = refArg(rest[0], usage);
      const paths = repeatedFlag(rest, '--path');
      const data: Record<string, string> = {};
      for (const item of repeatedFlag(rest, '--data')) {
        const at = item.indexOf('=');
        if (at <= 0) throw new Error(`--data takes <mime type>=<value>, such as text/plain=hello, not "${item}".`);
        data[item.slice(0, at)] = item.slice(at + 1);
      }
      return { op: 'drop', ref, ...(paths.length > 0 ? { paths } : {}), ...(Object.keys(data).length > 0 ? { data } : {}) };
    }
    case 'network-request': {
      const usage = `network-request <n> [${BROWSER_NETWORK_REQUEST_PARTS.join('|')}]`;
      const index = numberArg(rest[0]?.replace(/^#/, ''), 'The request number', usage);
      const part = rest[1]?.toLowerCase();
      if (part !== undefined && !BROWSER_NETWORK_REQUEST_PARTS.includes(part as BrowserNetworkRequestPart)) {
        throw new Error(`The part is one of ${BROWSER_NETWORK_REQUEST_PARTS.join(', ')}, not "${rest[1]}".`);
      }
      return { op: 'network-request', index, ...(part ? { part: part as BrowserNetworkRequestPart } : {}) };
    }
    case 'route': {
      const pattern = rest[0] && !rest[0].startsWith('--') ? rest[0] : '';
      const status = flagWords(rest, '--status');
      const body = flagWords(rest, '--body');
      const contentType = flagWords(rest, '--content-type');
      const headers = [...repeatedFlag(rest, '--header'), ...repeatedFlag(rest, '--remove-header')];
      return {
        op: 'route',
        pattern,
        ...(status !== undefined ? { status: Number(status) } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(contentType ? { contentType } : {}),
        ...(headers.length > 0 ? { headers } : {}),
      };
    }
    case 'route-list':
      return { op: 'route-list' };
    case 'unroute':
      return { op: 'unroute', ...(rest[0] ? { pattern: rest[0] } : {}) };
    case 'check-accessibility': {
      const selector = rest.join(' ').trim();
      return { op: 'accessibility', ...(selector ? { selector } : {}) };
    }
    default:
      return null;
  }
}

/** One field of `fill-form`. */
export interface BrowserFormField {
  target: string;
  value: string;
  type?: BrowserFieldType;
  name?: string;
}

/**
 * `fill-form`'s fields: `<ref>=<value>` pairs, or (array mode) one JSON array of
 * `{ target, name, type, value }` as the Coding Agent's browser_fill_form takes them.
 */
export function parseFormFields(rest: readonly string[]): BrowserFormField[] {
  const usage = 'fill-form @e1=alice @e2=green @e3=true, or ["fill-form", "[{\\"target\\":\\"@e1\\",\\"type\\":\\"textbox\\",\\"value\\":\\"alice\\"}]"]';
  const joined = rest.join(' ').trim();
  if (!joined) throw new Error(`fill-form needs fields. Usage: ${usage}`);
  if (joined.startsWith('[')) {
    let raw: unknown;
    try {
      raw = JSON.parse(joined);
    } catch (error) {
      throw new Error(`fill-form's fields are not valid JSON (${error instanceof Error ? error.message : String(error)}). Usage: ${usage}`);
    }
    if (!Array.isArray(raw) || raw.length === 0) throw new Error(`fill-form needs a non-empty array of fields. Usage: ${usage}`);
    return raw.map((field, index) => {
      const item = field as Record<string, unknown>;
      if (!item || typeof item.target !== 'string' || item.value === undefined) {
        throw new Error(`Field ${index + 1} needs a "target" (an element ref) and a "value".`);
      }
      const type = typeof item.type === 'string' ? item.type.toLowerCase() : undefined;
      if (type !== undefined && !BROWSER_FIELD_TYPES.includes(type as BrowserFieldType)) {
        throw new Error(`Field ${index + 1}: the type is one of ${BROWSER_FIELD_TYPES.join(', ')}, not "${item.type}".`);
      }
      return {
        target: item.target.startsWith('@') ? item.target : `@${item.target}`,
        value: String(item.value),
        ...(type ? { type: type as BrowserFieldType } : {}),
        ...(typeof item.name === 'string' ? { name: item.name } : {}),
      };
    });
  }
  return rest.map((pair) => {
    const at = pair.indexOf('=');
    if (at <= 0) throw new Error(`fill-form takes <ref>=<value> pairs, not "${pair}". Usage: ${usage}`);
    const target = pair.slice(0, at);
    return { target: target.startsWith('@') ? target : `@${target}`, value: pair.slice(at + 1) };
  });
}

/** The field type a snapshot role stands for. */
function fieldTypeOfRole(role: string | undefined): BrowserFieldType {
  const r = (role ?? '').toLowerCase();
  if (r === 'checkbox' || r === 'switch' || r === 'menuitemcheckbox') return 'checkbox';
  if (r === 'radio' || r === 'menuitemradio') return 'radio';
  if (r === 'combobox' || r === 'listbox') return 'combobox';
  if (r === 'slider' || r === 'spinbutton') return 'slider';
  return 'textbox';
}

async function inspect(fns: BrowserPaneFns, ref: string, cmd: string): Promise<BrowserElementFacts> {
  const result = await requirePageTool(fns, cmd)({ op: 'inspect', ref });
  if (!result.element) throw new Error(`Could not read ${ref}. Run snapshot to get current element refs.`);
  return result.element;
}

/** Text visible on the page: rendered text only (`innerText`), whitespace flattened. */
const VISIBLE_TEXT_EXPRESSION = `(() => String((document.body && document.body.innerText) || '').replace(/\\s+/g, ' ').trim())()`;

/**
 * Runs one of the commands above. `sessionId` is the chat's (for `tabs`). Verify commands fail
 * (throw) when the page does not show what they check, as Playwright's do.
 */
export async function executeParityCommand(args: { parts: readonly string[]; fns: BrowserPaneFns; sessionId: string }): Promise<ParityCommandResult> {
  const { parts, fns, sessionId } = args;
  const cmd = parts[0]?.toLowerCase() ?? '';
  const rest = parts.slice(1);

  const request = parsePageToolCommand(parts);
  if (request) {
    const result = await requirePageTool(fns, cmd)(request);
    return { output: result.text, appendReleaseHint: request.op !== 'route-list' };
  }

  switch (cmd) {
    case 'fill-form': {
      const fields = parseFormFields(rest);
      const snapshot = await fns.snapshot();
      const done: string[] = [];
      for (const field of fields) {
        const node = snapshot.nodes.find(candidate => candidate.ref === field.target);
        const type = field.type ?? fieldTypeOfRole(node?.role);
        const label = field.name ?? (node?.name ? `"${node.name}"` : field.target);
        if (type === 'checkbox' || type === 'radio') {
          const want = field.value.trim().toLowerCase();
          if (want !== 'true' && want !== 'false') throw new Error(`For ${label} (a ${type}), the value is "true" or "false", not "${field.value}". Filled so far: ${done.join(', ') || 'none'}.`);
          const checked = node?.checked ?? (await inspect(fns, field.target, cmd)).checked === true;
          if (checked !== (want === 'true')) await fns.click(field.target);
          done.push(`${label} ${want === 'true' ? 'checked' : 'unchecked'}`);
        } else if (type === 'combobox') {
          await fns.select(field.target, field.value);
          done.push(`${label} set`);
        } else {
          await fns.fill(field.target, field.value);
          done.push(`${label} filled`);
        }
      }
      return { output: `Filled ${fields.length} ${fields.length === 1 ? 'field' : 'fields'}: ${done.join(', ')}.`, appendReleaseHint: true };
    }
    case 'tabs': {
      const action = (rest[0] ?? 'list').toLowerCase();
      const windows = (await fns.listWindows()).filter(w => w.boundSessionId === sessionId || w.ownerSessionId === sessionId);
      const pick = (raw: string | undefined) => {
        const index = Number(raw);
        const target = Number.isInteger(index) ? windows[index] : undefined;
        if (!target) throw new Error(`No tab ${raw ?? ''} in this chat. Run tabs to list them (numbered from 0).`);
        return target;
      };
      if (action === 'list') {
        if (windows.length === 0) return { output: 'This chat has no browser pages yet. Open one with navigate.', appendReleaseHint: false };
        return {
          output: [
            'Browser pages of this chat (each browser session is one page with its own cookies; pass "session" to use another):',
            ...windows.map((w, index) => `- ${index}: ${w.title || '(untitled)'} — ${w.url} (session "${w.browserSession ?? 'main'}")`),
          ].join('\n'),
          appendReleaseHint: false,
        };
      }
      if (action === 'select') {
        const target = pick(rest[1]);
        const focused = await fns.focusWindow(target.id);
        return { output: `Showing tab ${rest[1]}: ${focused.title || '(untitled)'} — ${focused.url}. Calls on session "${target.browserSession ?? 'main'}" act on it.`, appendReleaseHint: true };
      }
      if (action === 'close') {
        const target = rest[1] === undefined ? undefined : pick(rest[1]);
        const result = await fns.closeWindow(target?.id);
        return { output: result.action === 'closed' ? `Closed ${result.affectedIds.join(', ')}.` : `Nothing closed: ${result.reason ?? 'no page'}.`, appendReleaseHint: false };
      }
      if (action === 'new') {
        throw new Error('Each browser session here is one page: open another with a new "session" name (for example session "checkout") and navigate it. Nothing was opened.');
      }
      throw new Error(`tabs takes list, select <n> or close <n>, not "${rest[0]}".`);
    }
    case 'verify-element': {
      const role = rest[0]?.toLowerCase();
      const name = rest.slice(1).join(' ').trim();
      if (!role || !name) throw new Error('Usage: verify-element <role> <accessible name>, as the snapshot shows them: - button "Sign in"');
      const snapshot = await fns.snapshot();
      const flatName = name.replace(/\s+/g, ' ').toLowerCase();
      const match = snapshot.nodes.find(node => node.role.toLowerCase() === role && node.name.replace(/\s+/g, ' ').trim().toLowerCase() === flatName);
      if (!match) {
        const sameRole = snapshot.nodes.filter(node => node.role.toLowerCase() === role).slice(0, 8).map(node => `"${node.name}"`);
        throw new Error(`No ${role} named "${name}" is visible on the page.${sameRole.length > 0 ? ` Visible ${role}s: ${sameRole.join(', ')}.` : ''}`);
      }
      return { output: `Done: the ${role} "${match.name}" is visible (${match.ref}).`, appendReleaseHint: true };
    }
    case 'verify-text': {
      const text = rest.join(' ').replace(/\s+/g, ' ').trim();
      if (!text) throw new Error('Usage: verify-text <text>');
      const visible = String((await fns.evaluate(VISIBLE_TEXT_EXPRESSION)) ?? '');
      if (!visible.toLowerCase().includes(text.toLowerCase())) throw new Error(`The text "${text}" is not visible on the page.`);
      return { output: `Done: "${text}" is visible on the page.`, appendReleaseHint: true };
    }
    case 'verify-list': {
      const ref = refArg(rest[0], 'verify-list <ref> <item> [item...]');
      const items = rest.slice(1).filter(item => item.trim() !== '');
      if (items.length === 0) throw new Error('Usage: verify-list <ref> <item> [item...] (quote an item with spaces)');
      const verdict = verifyListItems(await inspect(fns, ref, cmd), items);
      if (!verdict.ok) throw new Error(verdict.message);
      return { output: verdict.message, appendReleaseHint: true };
    }
    case 'verify-value': {
      const usage = `verify-value <ref> <${BROWSER_FIELD_TYPES.join('|')}> <value>`;
      const ref = refArg(rest[0], usage);
      const type = rest[1]?.toLowerCase() as BrowserFieldType | undefined;
      if (!type || !BROWSER_FIELD_TYPES.includes(type)) throw new Error(`Usage: ${usage}`);
      const expected = rest.slice(2).join(' ');
      const verdict = verifyElementValue(type, await inspect(fns, ref, cmd), expected);
      if (!verdict.ok) throw new Error(verdict.message);
      return { output: verdict.message, appendReleaseHint: true };
    }
    case 'generate-locator': {
      const ref = refArg(rest[0], 'generate-locator <ref>');
      const facts = await inspect(fns, ref, cmd);
      return { output: `page.${browserLocatorFor(facts)}`, appendReleaseHint: true };
    }
    default:
      throw new Error(`Unknown command "${cmd}".`);
  }
}
