/**
 * `computer_use` session tool: runs a request through the session's {@link ComputerUseFns}
 * and turns the result into tool output. Screenshots are saved in the session folder and
 * referenced with an `image-preview` block, so the transcript shows them, and (Claude
 * backend) also go to the model as an image block.
 */

import { saveBinaryResponse } from '../utils/binary-detection.ts';
import {
  COMPUTER_USE_ACTIONS,
  COMPUTER_USE_SCREENSHOT_TITLE,
  COMPUTER_USE_READ_ONLY_ACTIONS,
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
  if (typeof action !== 'string' || !(COMPUTER_USE_ACTIONS as readonly string[]).includes(action)) {
    throw new Error(`"action" must be one of: ${COMPUTER_USE_ACTIONS.join(', ')}.`);
  }
  const str = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : undefined);
  const num = (key: string) => (typeof input[key] === 'number' ? (input[key] as number) : undefined);
  const direction = str('direction');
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
  };
}

export interface ComputerUseToolOutput {
  text: string;
  isError: boolean;
  image?: { data: string; mimeType: string };
}

export async function runComputerUseTool(options: {
  input: Record<string, unknown>;
  fns: ComputerUseFns | undefined;
  /** Session folder; screenshots are saved under its `downloads/`. */
  sessionPath: string;
}): Promise<ComputerUseToolOutput> {
  if (!options.fns) {
    return { text: 'Computer use is not available. It needs the Nexgile Code desktop app.', isError: true };
  }
  try {
    const request = parseComputerUseRequest(options.input);
    const result = await options.fns.execute(request);
    if (!result.image) return { text: result.text, isError: false };

    let text = result.text;
    const saved = saveBinaryResponse(options.sessionPath, 'computer-use-screenshot.png', Buffer.from(result.image.data, 'base64'), result.image.mimeType);
    if (saved.type === 'file_download') {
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
