import type { SyncHookJSONOutput } from '@anthropic-ai/claude-agent-sdk';
import type { SdkAutomationCallback } from '../../../automations/types.ts';
import type { AgentEvent } from '@nexgile/core/types';
import type { PendingSteer } from '../types.ts';
import { midTurnMessagesText } from '../../core/mid-turn-messages.ts';

/** A tool of a sub-agent: what the person writes is for the agent of the chat, and would end in a conversation that nobody continues. */
const isOfSubAgent = (input: object): boolean => !!(input as { agent_id?: string }).agent_id;

/** Turn-scoped FIFO. Only an emitting hook may consume accepted messages. */
export class PendingSteers {
  private pending: PendingSteer[] = [];
  private generation = 0;
  private active = false;
  private turn = 0;

  begin(): number {
    this.active = true;
    ++this.generation;
    return ++this.turn;
  }

  pause(): void {
    this.active = false;
    ++this.generation; // Invalidate hooks suspended in permission/source awaits.
  }

  /** Whether enqueue() would accept a steer now (a turn is running). */
  isAccepting(): boolean {
    return this.active;
  }

  enqueue(message: PendingSteer): boolean {
    if (!this.active) return false;
    this.pending.push(message);
    return true;
  }

  drain(): PendingSteer[] {
    return this.pending.splice(0);
  }

  wrapHook(hook: SdkAutomationCallback): SdkAutomationCallback {
    return async (...args) => {
      const generation = this.generation;
      const result = await hook(...args);
      if (!this.active || generation !== this.generation || args[0].hook_event_name !== 'PreToolUse' || isOfSubAgent(args[0])
        || ('async' in result && result.async)) return result;
      const output = result as SyncHookJSONOutput;
      if (output.continue === false || output.decision === 'block'
        || (output.hookSpecificOutput?.hookEventName === 'PreToolUse'
          && output.hookSpecificOutput.permissionDecision === 'deny')) return result;

      // No await after draining: arrivals during the hook await join this batch;
      // arrivals after return belong to a later tool boundary.
      const batch = this.drain();
      if (!batch.length) return result;
      const existing = output.hookSpecificOutput?.hookEventName === 'PreToolUse'
        ? output.hookSpecificOutput : undefined;
      return {
        ...output,
        continue: result.continue,
        hookSpecificOutput: {
          ...existing,
          hookEventName: 'PreToolUse' as const,
          // Answer them and carry on, as Claude Code does (`midTurnMessagesText`)
          additionalContext: [existing?.additionalContext, midTurnMessagesText(batch)].filter(Boolean).join('\n\n'),
        },
      };
    };
  }

  /**
   * `PostToolBatch`: the tools of a step are done and the model is asked next. What arrived meanwhile goes with their results, as with our
   * own engine. Without it the words waited for one more step, which the model had chosen without them, and a turn without one never heard them.
   */
  readonly afterTools: SdkAutomationCallback = async (input) => {
    const batch = this.active && !isOfSubAgent(input) ? this.drain() : [];
    if (!batch.length) return { continue: true };
    return { continue: true, hookSpecificOutput: { hookEventName: 'PostToolBatch' as const, additionalContext: midTurnMessagesText(batch) } };
  };

  /** Consumers may return at complete; recover BEFORE publishing that event. */
  async *runTurn(events: AsyncGenerator<AgentEvent>): AsyncGenerator<AgentEvent> {
    // A handoff may outlive its consumer. Never inject leftover accepted input
    // into an unrelated turn; transfer it through the recovery contract first.
    this.pause();
    for (const steer of this.drain()) yield { type: 'steer_undelivered', ...steer };
    const turn = this.begin();
    let complete: Extract<AgentEvent, { type: 'complete' }> | undefined;
    try {
      for await (const event of events) {
        if (event.type === 'complete') complete = event;
        else yield event;
      }
    } finally {
      if (turn === this.turn) {
        this.pause();
        for (const steer of this.drain()) yield { type: 'steer_undelivered', ...steer };
      }
    }
    if (complete) yield complete;
  }
}
