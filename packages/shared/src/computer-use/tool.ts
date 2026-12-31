/**
 * `computer_use` session tool: runs a request through the session's {@link ComputerUseFns}
 * and turns the result into tool output. Screenshots are saved in the session folder and
 * referenced with an `image-preview` block, so the transcript shows them, and (Claude
 * backend) also go to the model as an image block.
 */

import { join } from 'node:path';
import { saveBinaryResponse } from '../utils/binary-detection.ts';
import {
  COMPUTER_USE_ACTIONS,
  COMPUTER_USE_FILM_ACTIONS,
  COMPUTER_USE_SCREENSHOT_TITLE,
  COMPUTER_USE_READ_ONLY_ACTIONS,
  COMPUTER_USE_TARGET_CHARS,
  screenFilmBlock,
  type ComputerUseAction,
  type ComputerUseFns,
  type ComputerUseRequest,
} from './types.ts';

/** True when the input asks for an action that only looks (screenshot, list, pointer). */
export function isReadOnlyComputerUseInput(input: unknown): boolean {
  const action = (input as { action?: unknown } | null)?.action;
  return typeof action === 'string' && COMPUTER_USE_READ_ONLY_ACTIONS.has(action as ComputerUseAction);
}

/** Validate and narrow raw tool input. */
export function parseComputerUseRequest(input: Record<string, unknown>): ComputerUseRequest {
  const action = input.action;
  const known: readonly string[] = [...COMPUTER_USE_ACTIONS, ...COMPUTER_USE_FILM_ACTIONS];
  if (typeof action !== 'string' || !known.includes(action)) {
    throw new Error(`"action" must be one of: ${COMPUTER_USE_ACTIONS.join(', ')}.`);
  }
  const str = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : undefined);
  const num = (key: string) => (typeof input[key] === 'number' ? (input[key] as number) : undefined);
  const direction = str('direction');
  const target = str('target')?.replace(/\s+/g, ' ').trim();
  return {
    action: action as ComputerUseAction,
    app: str('app')?.trim() || undefined,
    window: str('window')?.trim() || undefined,
    x: num('x'),
    y: num('y'),
    to_x: num('to_x'),
    to_y: num('to_y'),
    direction: direction === 'up' || direction === 'down' || direction === 'left' || direction === 'right' ? direction : undefined,
    amount: num('amount'),
    text: str('text'),
    keys: str('keys'),
    target: target ? [...target].slice(0, COMPUTER_USE_TARGET_CHARS).join('') : undefined,
  };
}

/** Whether the session's model can do computer use (it has to see the screenshots). */
export interface ComputerUseModelSupport {
  supported: boolean;
  model: string;
  /** Why not: the model does not take images, or its profile has "Supports Computer Use" off. */
  reason?: 'no-images' | 'profile-off';
}

/** The refusal a model gets when it cannot do computer use. */
export function computerUseUnsupportedMessage(support: ComputerUseModelSupport): string {
  const model = support.model ? `The current model (${support.model})` : 'The current model';
  if (support.reason === 'profile-off') {
    return `Computer use is turned off for this model: its profile has "Supports Computer Use" unchecked (Settings > AI > the profile's model settings). Nothing was done. Tell the user; do not retry.`;
  }
  return `${model} cannot see images, so it cannot use the computer (it would be working blind). Nothing was done. Tell the user to switch to a model that accepts images, or to mark this model as accepting images if it does. Do not retry.`;
}

export interface ComputerUseToolOutput {
  text: string;
  isError: boolean;
  image?: { data: string; mimeType: string };
}

let screenshotSequence = 0;

/** `computer-use-screenshot-<time>-<n>.png`: unique within a session folder. */
export function screenshotFileName(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').replace(/\..*$/, '');
  screenshotSequence = (screenshotSequence + 1) % 1_000_000;
  return `computer-use-screenshot-${stamp}-${now.getMilliseconds().toString().padStart(3, '0')}${screenshotSequence.toString().padStart(6, '0')}.png`;
}

export async function runComputerUseTool(options: {
  input: Record<string, unknown>;
  fns: ComputerUseFns | undefined;
  /** Session folder; screenshots are saved under its `downloads/`. */
  sessionPath: string;
  /** The session model's support (see {@link ComputerUseModelSupport}); unknown = supported. */
  getModelSupport?: () => ComputerUseModelSupport | undefined;
}): Promise<ComputerUseToolOutput> {
  if (!options.fns) {
    return { text: 'Computer use is not available. It needs the Nexgile Code desktop app.', isError: true };
  }
  let support: ComputerUseModelSupport | undefined;
  try {
    support = options.getModelSupport?.();
  } catch {
    support = undefined;
  }
  if (support && !support.supported) {
    return { text: computerUseUnsupportedMessage(support), isError: true };
  }
  try {
    const request = parseComputerUseRequest(options.input);
    const result = await options.fns.execute(request);
    if (result.film) return { text: `${result.text}\n\n${screenFilmBlock(result.film, join)}`, isError: false };
    if (!result.image) return { text: result.text, isError: false };

    let text = result.text;
    // A name of its own per screenshot: the saver tries only 100 numbered variants of one name.
    const saved = saveBinaryResponse(options.sessionPath, screenshotFileName(), Buffer.from(result.image.data, 'base64'), result.image.mimeType);
    if (saved.type !== 'file_download') {
      text += `\n\n(This screenshot could not be saved for the transcript: ${saved.error})`;
    } else {
      text += [
        '',
        '',
        '```image-preview',
        JSON.stringify({ src: saved.path, title: COMPUTER_USE_SCREENSHOT_TITLE }, null, 2),
        '```',
      ].join('\n');
    }
    return { text, isError: false, image: { data: result.image.data, mimeType: result.image.mimeType } };
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}
