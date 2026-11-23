import { AUTO_MODE_MAX_CONSECUTIVE_DENIALS, AUTO_MODE_MAX_TOTAL_DENIALS, type AutoModePause } from './types.ts';

/** Auto mode's state for one task, as kept with it (`AutoModeController.persisted`). */
export interface AutoModeTaskState {
  /** Blocks in a row. */
  consecutive: number;
  /** Blocks in the task, since the task-wide limit last paused it. */
  total: number;
  /** Which limit paused auto mode; absent while it reviews. */
  paused?: AutoModePause;
}

/**
 * Auto mode's state for one task: the block counters and the pause.
 *
 * The pure state of the Nexgile Coding Agent's `AutoModeController`. The
 * source's controller also ran the check in flight (`review`, `abortPending`,
 * `unlessSettled`) and captured the facts the reviewer is shown (the
 * repository's remotes, the repositories the person gave the task, a delegated
 * task's root request); those stay with the caller.
 *
 * One per task, so each delegated child keeps its own counters.
 *
 * Escalation (fixed, not configurable):
 * - a block adds one to `consecutive` and to `total`; an allow resets
 *   `consecutive`; no verdict changes neither;
 * - at 3 in a row or 20 in the task, auto mode pauses, and every ask it would
 *   have reviewed waits for the person instead;
 * - when the person approves an action that waited for them, auto mode resumes
 *   and `consecutive` resets. `total` resets only when it was the limit that
 *   paused it, so 20 blocks always end in a pause however they interleave.
 *
 * The counters and the pause outlive the controller: `persisted` is kept with
 * the task, and a rebuilt one — after Stop and Resume, a reload, a delegated
 * child handing back — starts from it. A pause is the task's, not the
 * object's.
 */
export class AutoModeController {
  private consecutive = 0;
  private total = 0;
  private pausedBy: AutoModePause | undefined;
  /** Something worth keeping happened, or was restored: the state is persisted from then on. */
  private kept: boolean;

  constructor(restored?: AutoModeTaskState) {
    const count = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;

    this.kept = restored !== undefined;
    this.consecutive = count(restored?.consecutive);
    this.total = count(restored?.total);
    this.pausedBy = restored?.paused ? { ...restored.paused } : undefined;
  }

  /**
   * What a rebuilt task starts from, or `undefined` for a task auto mode has
   * never decided anything in: then nothing needs keeping.
   */
  get persisted(): AutoModeTaskState | undefined {
    if (!this.kept) {
      return undefined;
    }

    return {
      consecutive: this.consecutive,
      total: this.total,
      ...(this.pausedBy ? { paused: { ...this.pausedBy } } : {}),
    };
  }

  /** Which limit paused auto mode, or `undefined` while it reviews. */
  get pause(): AutoModePause | undefined {
    return this.pausedBy;
  }

  /** Whether auto mode is paused: every ask it would review waits for the person. */
  get paused(): boolean {
    return this.pausedBy !== undefined;
  }

  /** The counters, for tests and the log. */
  get counts(): { consecutive: number; total: number } {
    return { consecutive: this.consecutive, total: this.total };
  }

  /** An allow: the run of blocks is over. */
  recordAllow(): void {
    this.kept = true;
    this.consecutive = 0;
  }

  /** A block. Returns the pause it caused, when it reached a limit. */
  recordBlock(): AutoModePause | undefined {
    this.kept = true;
    this.consecutive++;
    this.total++;

    // The task-wide limit is named first when both are reached at once, so
    // resuming from it resets both counters.
    if (this.total >= AUTO_MODE_MAX_TOTAL_DENIALS) {
      this.pausedBy = { limit: 'total', blocks: this.total };
    } else if (this.consecutive >= AUTO_MODE_MAX_CONSECUTIVE_DENIALS) {
      this.pausedBy = { limit: 'consecutive', blocks: this.consecutive };
    } else {
      return undefined;
    }

    return this.pausedBy;
  }

  /**
   * The person approved an action that waited for them. Resumes a pause.
   * Returns whether auto mode was paused.
   */
  recordPersonApproval(): boolean {
    const wasPaused = this.pausedBy;

    this.kept = true;
    this.consecutive = 0;

    if (wasPaused?.limit === 'total') {
      this.total = 0;
    }

    this.pausedBy = undefined;

    return wasPaused !== undefined;
  }

  /** `recordPersonApproval`, by the name a caller resuming a pause looks for. */
  resume(): boolean {
    return this.recordPersonApproval();
  }
}
