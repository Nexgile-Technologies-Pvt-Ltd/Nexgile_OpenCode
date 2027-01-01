/**
 * How messages sent while a turn runs (steered into it) are worded for the model, by both
 * backends: Claude adds them to the next tool call's context (`PendingSteers`), Pi steers the
 * text into its session.
 *
 * As in Claude Code, the agent answers them and carries on with its task: a question such as
 * "how much longer?" sent mid-task used to be read as a new request, so the agent answered it
 * and stopped ("Want me to continue?"). Pi got the bare words; Claude got "Address them in
 * order". A message that says to stop or change course still does.
 */
import type { Message } from '@nexgile/core/types';
import { unseenNoted } from '@nexgile/spec-model/untrusted';

type MessageSender = NonNullable<Message['sender']>;

export interface MidTurnMessage {
  message: string;
  /** Who sent it when not the person (a project's coordinator, GitHub, the app) */
  sender?: MessageSender;
  /** What the model is told beside this message */
  note?: string;
}

const FROM_PERSON = 'The user sent the following messages while you were working.';
const FROM_PERSON_ONE = 'The user sent the following message while you were working.';
const ARRIVED = 'The following messages arrived while you were working.';
const ARRIVED_ONE = 'The following message arrived while you were working.';
const CARRY_ON = 'Answer each one, then carry on with your task, unless a message tells you to stop or to change what you are doing.';
const CARRY_ON_ONE = 'Answer it, then carry on with your task, unless it tells you to stop or to change what you are doing.';

/** The text the model gets for messages steered into its running turn, in the order they came */
export function midTurnMessagesText(messages: readonly MidTurnMessage[]): string {
  const one = messages.length === 1;
  const fromPerson = messages.every(m => !m.sender);
  const lead = fromPerson ? (one ? FROM_PERSON_ONE : FROM_PERSON) : (one ? ARRIVED_ONE : ARRIVED);
  const words = (m: MidTurnMessage): string => unseenNoted(m.note ? `(${m.note})\n${m.message}` : m.message);
  const body = one
    ? [words(messages[0]!)]
    : messages.map((m, index) => `Message ${index + 1}:\n${words(m)}`);
  return [`${lead} ${one ? CARRY_ON_ONE : CARRY_ON}`, ...body].join('\n\n');
}
