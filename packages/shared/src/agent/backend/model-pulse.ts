import type { AgentEvent } from '@nexgile/core/types';

/** What the model sends while nothing of it reaches the chat: a thought, or the words of a tool call. */
export type HiddenWork = 'thinking' | 'writing';

/** After this long of hidden work the chat hears of it, and again each time as long: a chat opened later hears it too. */
export const HIDDEN_WORK_TOLD_EVERY_MS = 20_000;

/**
 * Tells the chat that the model is at work although nothing of it can be shown. A tool call reaches the chat when its
 * last word is there: for a long file or a whiteboard that takes minutes, in which the chat said "No reply from the
 * model yet. You can wait, or stop and choose another model" about a model that was writing.
 */
export class ModelPulse {
  private work: HiddenWork | undefined;
  private since = 0;
  private told = false;

  /** A piece of hidden work came. */
  piece(work: HiddenWork, now = Date.now()): AgentEvent | undefined {
    if (this.work !== work) {
      this.work = work;
      this.since = now;
    }
    if (now - this.since < HIDDEN_WORK_TOLD_EVERY_MS) return undefined;
    this.since = now;
    this.told = true;
    return { type: 'status', message: work, statusType: 'model_at_work' };
  }

  /** The hidden work is over: words for the chat, or the end of the message. */
  end(): AgentEvent | undefined {
    const told = this.told;
    this.reset();
    return told ? { type: 'status', message: '', statusType: 'model_at_work' } : undefined;
  }

  reset(): void {
    this.work = undefined;
    this.told = false;
  }
}
