/**
 * What a chat is told whose engine has no record of it any more: the record was thrown away (Claude Code does so after 30 days), it is broken, or
 * it stayed on another computer. The app still has every word that was said, so the chat goes on from these: the first message, which says what
 * the work is, and the latest ones, as many as fit. What the agent did with its tools is not among them.
 */

import type { RecoveryMessage } from './types.ts';

/** The latest messages are told at length, and the ones before them shorter. */
const LATEST = 6;
const MOST_OF_LATEST = 8_000;
const MOST_OF_EARLIER = 2_000;
/** For a model whose window nobody knows. */
const ROOM_UNKNOWN = 24_000;
const MOST_ROOM = 60_000;

/** So many characters may be told again: a seventh of what the model can read, at some four characters a token. */
export const roomForRecovery = (contextWindow: number | undefined): number =>
  contextWindow ? Math.min(MOST_ROOM, Math.floor((contextWindow * 4) / 7)) : ROOM_UNKNOWN;

function told({ type, content }: RecoveryMessage, most: number): string {
  const text = content.replaceAll('</conversation_recovery', '<\\/conversation_recovery');
  const left = text.length - most;
  // `toWellFormed`: an emoji that is cut in half is no text, and providers refuse it
  return `[${type === 'user' ? 'User' : 'Assistant'}]: ${left > 0 ? `${text.slice(0, most).toWellFormed()} … [${left} more characters not shown]` : text}`;
}

/** In at most `room` characters, with a line for what is left out. `standing` is what holds for the work, told word for word. */
export function recoveryContextOf(messages: readonly RecoveryMessage[], room: number, standing?: string | null): string | null {
  const said = messages.filter(({ content }) => content.trim());
  if (said.length === 0) return null;
  const isFirstTold = !!standing?.includes(said[0]!.content);
  const first = isFirstTold ? null : told(said[0]!, Math.min(MOST_OF_LATEST, Math.floor(room / 3)));
  let left = room - (standing?.length ?? 0) - (first?.length ?? 0);
  const latest: string[] = [];
  let at = said.length - 1;
  for (; at > 0; at--) {
    const next = told(said[at]!, latest.length < LATEST ? MOST_OF_LATEST : MOST_OF_EARLIER);
    // The last message is always told, however little room there is
    const fits = next.length + 2 <= left ? next : latest.length === 0 ? told(said[at]!, Math.max(500, left - 50)) : null;
    if (fits === null) break;
    latest.unshift(fits);
    left -= fits.length + 2;
  }
  const between = at > 0 ? `[${at} ${at === 1 ? 'message' : 'messages'} in between ${at === 1 ? 'is' : 'are'} not shown here. If you need something from them, ask for it.]` : null;
  return `<conversation_recovery>
Your own record of this conversation is no longer there. This is what was said in it, without the tools that you used and what they answered. Time may have passed: look at the files as they are now before you rely on something from back then.

${[standing, first, between, ...latest].filter(Boolean).join('\n\n')}

Please continue the conversation naturally from where we left off.
</conversation_recovery>

`;
}
