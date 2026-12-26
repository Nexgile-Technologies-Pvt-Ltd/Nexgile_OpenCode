/**
 * Next-message suggestions: after a reply the empty message box shows a grey guess at what the
 * person will type next, as Claude Code does (Settings → Input → Suggest next message).
 *
 * Claude chats get the guess from the Claude engine itself (`promptSuggestions`); other
 * connections ask the chat's utility model once after the reply with the prompt built here.
 * Both pass through `cleanPromptSuggestion` before the message box shows them.
 */

import { sliceAtWord } from './title-generator.ts';

/** Longest guess the message box shows (characters). */
export const PROMPT_SUGGESTION_MAX_CHARS = 120;
/** Most words a guess may have; longer answers are the model explaining, not a next message. */
const PROMPT_SUGGESTION_MAX_WORDS = 20;
/** How much of the last reply the prompt carries: its start and, mostly, its end (questions sit there). */
const REPLY_HEAD_CHARS = 500;
const REPLY_TAIL_CHARS = 1500;
/** How much of each earlier message of the person the prompt carries. */
const USER_MESSAGE_CHARS = 400;
/** How many of the person's latest messages the prompt carries. */
export const PROMPT_SUGGESTION_USER_MESSAGES = 3;

/** The reply cut to its start and end, so the closing question or offer is always there. */
function replyExcerpt(reply: string): string {
  const text = reply.trim();
  if (text.length <= REPLY_HEAD_CHARS + REPLY_TAIL_CHARS) return text;
  return `${sliceAtWord(text, REPLY_HEAD_CHARS)}\n…\n${text.slice(-REPLY_TAIL_CHARS)}`;
}

/**
 * The prompt that asks a model for the person's most likely next message.
 *
 * @param recentUserMessages - The person's latest messages, oldest first
 * @param lastAssistantResponse - The reply that just finished
 */
export function buildPromptSuggestionPrompt(recentUserMessages: string[], lastAssistantResponse: string): string {
  const userContext = recentUserMessages
    .slice(-PROMPT_SUGGESTION_USER_MESSAGES)
    .map(msg => `- ${sliceAtWord(msg.trim().replace(/\s+/g, ' '), USER_MESSAGE_CHARS)}`)
    .join('\n');

  return [
    'Predict the next message the user will type in this chat with an AI assistant.',
    'Write it exactly as the user would type it: their voice, their style, short (2-12 words).',
    'If the assistant asked a question or offered to do something, the user\'s likely answer (for example "yes, go ahead").',
    'If the work is done, the natural next step the user would ask for.',
    'Never write a message that deletes, overwrites, sends or publishes something, unless the assistant just offered that.',
    'Never write what the assistant would say ("Let me…", "Here is…"), and never explain.',
    'If there is no clear next message, reply with NONE.',
    'Reply in the same language as the user\'s messages, with ONLY the message: no quotes, no markdown.',
    '',
    'The user\'s latest messages (oldest first):',
    userContext,
    '',
    'The assistant\'s reply:',
    replyExcerpt(lastAssistantResponse),
    '',
    'The user\'s next message:',
  ].join('\n');
}

/** Labels a model may put before its answer. */
const LABEL_PREFIX = /^(?:suggestion|suggested (?:message|prompt|reply)|next (?:message|prompt)|user|the user's next message|reply|answer)\s*[:：-]\s*/i;
/** Openings that are the assistant talking, not the person. */
const ASSISTANT_VOICE = /^(?:let me\b|here(?:'s| is| are)\b|sure[,!.]? here\b)/i;

/**
 * Clean a guess for the message box, or null when it is not one to show.
 *
 * Takes the first non-empty line, drops a label ("Suggestion:"), surrounding quotes and
 * markdown emphasis, and refuses NONE, assistant-voice openings and over-long answers.
 */
export function cleanPromptSuggestion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const firstLine = raw.split(/\r?\n/).map(line => line.trim()).find(line => line.length > 0);
  if (!firstLine) return null;

  let text = firstLine;
  let previous = '';
  while (text !== previous) {
    previous = text;
    text = text
      .replace(LABEL_PREFIX, '')
      .replace(/^[-*>•]\s+/, '')
      .replace(/^(\*\*|__)(.*)\1$/, '$2')
      .replace(/^(["'“”‘’`])(.*)(["'“”‘’`])$/, '$2')
      .trim();
  }
  text = text.replace(/\s+/g, ' ');

  if (!text) return null;
  if (/^none\b[.!]?$/i.test(text) || /^n\/a$/i.test(text)) return null;
  if (ASSISTANT_VOICE.test(text)) return null;
  if (text.length > PROMPT_SUGGESTION_MAX_CHARS) return null;
  if (text.split(' ').length > PROMPT_SUGGESTION_MAX_WORDS) return null;
  return text;
}
