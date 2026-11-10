/**
 * `/btw <question>` side questions (MSH-09, MSH-19).
 *
 * The answer is built from a copy of the main conversation, as text: it starts after the last
 * compaction (the summary the conversation continues from), user and assistant text, tool calls
 * and tool results are given as text, images are replaced by a placeholder, and nothing else
 * (reasoning, errors, status rows, sub-agent internals) is forwarded. The model call has no
 * tools and writes nothing to the session.
 *
 * Pure: safe to import anywhere.
 */

import type { Message } from '@nexgile/core/types';

export const BTW_IMAGE_PLACEHOLDER = '[Image omitted from this text-only side question]';

/** Marker in the side-question system prompt (tests and logs recognise side calls by it). */
export const BTW_SYSTEM_PROMPT_MARKER = 'You are answering a side question';

export const BTW_SYSTEM_PROMPT = [
  `${BTW_SYSTEM_PROMPT_MARKER} ("/btw") about an ongoing conversation between a user and a coding agent.`,
  'The conversation so far is given as a transcript. Answer the question from it, briefly and directly.',
  'You cannot use tools, run commands, read files or change anything, and your answer is not added to the conversation:',
  'do not offer to do work. When the transcript does not hold the answer, say so.',
].join(' ');

/** Most characters of one tool input or result in the transcript. */
const TOOL_TEXT_MAX = 4_000;
/** Most characters of the whole transcript (the oldest part is dropped first). */
export const BTW_TRANSCRIPT_MAX = 400_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;
}

function isImageAttachment(attachment: { type?: string; mimeType?: string }): boolean {
  return attachment.type === 'image' || (attachment.mimeType ?? '').startsWith('image/');
}

/** Index of the first message after the last compaction (0 when the chat was never compacted). */
export function btwContextStart(messages: readonly Message[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    if (message.statusType === 'compaction_complete') return i + 1;
  }
  return 0;
}

/**
 * The main conversation as text for a side question. `messages` is a snapshot (it is not changed).
 */
export function buildBtwTranscript(messages: readonly Message[]): string {
  const lines: string[] = [];
  for (const message of messages.slice(btwContextStart(messages))) {
    if (message.hidden || message.isPending || message.isQueued) continue;
    // Sub-agent internals stay out (their parent's tool result carries what they reported)
    if (message.parentToolUseId) continue;
    if (message.role === 'user') {
      const images = (message.attachments ?? []).filter(isImageAttachment).map(() => BTW_IMAGE_PLACEHOLDER);
      const files = (message.attachments ?? []).filter(a => !isImageAttachment(a)).map(a => `[Attached file: ${a.name}]`);
      lines.push(['User:', message.content, ...images, ...files].filter(Boolean).join('\n'));
    } else if (message.role === 'assistant' || message.role === 'plan') {
      if (message.content.trim()) lines.push(`Assistant: ${message.content}`);
    } else if (message.role === 'tool') {
      let input = '';
      try { input = message.toolInput ? JSON.stringify(message.toolInput) : ''; } catch { input = ''; }
      const result = message.toolResult ?? '';
      lines.push([
        `Tool call ${message.toolName ?? 'tool'}${input ? `: ${clip(input, TOOL_TEXT_MAX)}` : ''}`,
        result ? `Tool result${message.isError ? ' (error)' : ''}: ${clip(result, TOOL_TEXT_MAX)}` : '',
      ].filter(Boolean).join('\n'));
    }
    // error, status, info, warning and auth rows are app UI, not conversation
  }
  let transcript = lines.join('\n\n');
  if (transcript.length > BTW_TRANSCRIPT_MAX) {
    transcript = `[Earlier conversation omitted]\n\n${transcript.slice(transcript.length - BTW_TRANSCRIPT_MAX)}`;
  }
  return transcript;
}

/** The side question's prompt: the transcript, earlier side exchanges, then the question. */
export function buildBtwPrompt(transcript: string, question: string, earlier: ReadonlyArray<{ question: string; answer: string }> = []): string {
  const parts = [`<conversation>\n${transcript || '(The conversation has no messages yet.)'}\n</conversation>`];
  if (earlier.length > 0) {
    parts.push(`<earlier_side_questions>\n${earlier.map(e => `Q: ${e.question}\nA: ${e.answer}`).join('\n\n')}\n</earlier_side_questions>`);
  }
  parts.push(`Side question: ${question}`);
  return parts.join('\n\n');
}
