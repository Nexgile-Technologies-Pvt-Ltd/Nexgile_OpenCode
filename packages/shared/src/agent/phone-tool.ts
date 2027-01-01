/**
 * `phone_tool` (MCH-8): how an agent uses the phones of its cloud workspace. The words are those of `browser_tool` where they mean the same. The runner has the
 * phones and answers (`apps/cloud-runner/src/phone/tool.ts`); this is what both sides know of it. Nobody offers it on the desktop.
 */
import type { ComputerUseFilm } from '../computer-use/types.ts';

export interface PhoneToolCall {
  /** One line with one command or several, parted by `;`, or the words of one command. */
  command: string | string[];
  /** `phone-1` or `phone-2`; the chat's own one when it is left out. */
  phone?: string;
}

/** What the runner needs to know of the chat. */
export interface PhoneToolChat {
  /** False once the turn was stopped: a wait ends. */
  goOn(): boolean;
  /** The file that the agent names, where it really is; null: the agent may not read it, or it is not there. */
  fileOf(path: string): string | null;
  /** Where a film of this chat goes. */
  filmFolder: string;
}

export interface PhoneToolAnswer {
  text: string;
  isError?: true;
  picture?: { data: string; mimeType: 'image/jpeg' };
  film?: ComputerUseFilm;
}

export interface PhoneToolHost {
  run(sessionId: string, call: PhoneToolCall, chat: PhoneToolChat): Promise<PhoneToolAnswer>;
  /** The chat's turn is over. */
  release(sessionId: string): void;
  /** Somebody wrote to the chat: `from`, or undefined for a message that nobody typed. */
  messageFrom(sessionId: string, from: string | undefined): void;
}

let isOffered = false;

/** Whether agents of this host get the tool: while a phone can start here, or could once the licence is accepted. */
export function setPhoneToolOffered(offered: boolean): void {
  if (isOffered === offered) return;
  isOffered = offered;
  // Not at the top: the tools import this file
  void import('./session-scoped-tools.ts').then(tools => tools.invalidateAllSessionToolsCaches()).catch(() => {});
}

export const isPhoneToolOffered = (): boolean => isOffered;
