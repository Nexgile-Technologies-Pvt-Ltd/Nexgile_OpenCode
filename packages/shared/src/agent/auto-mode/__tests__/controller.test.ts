// bun test packages/shared/src/agent/auto-mode/__tests__/controller.test.ts

import { describe, expect, it } from 'bun:test';

import { AutoModeController, type AutoModeTaskState } from '../controller.ts';
import { AUTO_MODE_MAX_CONSECUTIVE_DENIALS, AUTO_MODE_MAX_TOTAL_DENIALS } from '../types.ts';

/**
 * Ported from the Coding Agent's `AutoModeController.spec.ts`: escalation and
 * what is kept with the task. Its cases for the check in flight (`review`,
 * `abortPending`, `unlessSettled`) and the captured facts (remotes, given
 * repositories, the root request) cover code that is not ported.
 */
describe('AutoModeController', () => {
  describe('escalation', () => {
    it('pauses after three blocks in a row (AC-12)', () => {
      const controller = new AutoModeController();

      expect(controller.recordBlock()).toBeUndefined();
      expect(controller.recordBlock()).toBeUndefined();
      expect(controller.recordBlock()).toEqual({
        limit: 'consecutive',
        blocks: AUTO_MODE_MAX_CONSECUTIVE_DENIALS,
      });
      expect(controller.pause).toEqual({ limit: 'consecutive', blocks: 3 });
      expect(controller.paused).toBe(true);
    });

    it('lets an allow end a run of blocks', () => {
      const controller = new AutoModeController();

      controller.recordBlock();
      controller.recordBlock();
      controller.recordAllow();
      controller.recordBlock();
      controller.recordBlock();

      expect(controller.pause).toBeUndefined();
      expect(controller.paused).toBe(false);
      expect(controller.counts).toEqual({ consecutive: 2, total: 4 });
    });

    it('pauses after twenty blocks in the task however they interleave, and resets the total only then (AC-13)', () => {
      const controller = new AutoModeController();

      for (let i = 0; i < AUTO_MODE_MAX_TOTAL_DENIALS - 1; i++) {
        controller.recordBlock();

        if (i % 2 === 1) {
          controller.recordAllow();
        }
      }

      expect(controller.pause).toBeUndefined();
      expect(controller.counts.total).toBe(AUTO_MODE_MAX_TOTAL_DENIALS - 1);

      expect(controller.recordBlock()).toEqual({ limit: 'total', blocks: AUTO_MODE_MAX_TOTAL_DENIALS });

      expect(controller.recordPersonApproval()).toBe(true);
      expect(controller.pause).toBeUndefined();
      expect(controller.counts).toEqual({ consecutive: 0, total: 0 });
    });

    it("keeps the task's total when the person resumes a run-of-three pause", () => {
      const controller = new AutoModeController();

      controller.recordBlock();
      controller.recordBlock();
      controller.recordBlock();

      expect(controller.recordPersonApproval()).toBe(true);
      expect(controller.pause).toBeUndefined();
      expect(controller.counts).toEqual({ consecutive: 0, total: 3 });
    });

    it('names the task-wide limit when both are reached at once', () => {
      const controller = new AutoModeController();

      for (let i = 0; i < AUTO_MODE_MAX_TOTAL_DENIALS - 3; i++) {
        controller.recordBlock();
        controller.recordAllow();
      }

      controller.recordBlock();
      controller.recordBlock();

      // The 20th block in the task is also the 3rd in a row.
      expect(controller.recordBlock()).toEqual({ limit: 'total', blocks: AUTO_MODE_MAX_TOTAL_DENIALS });
      expect(controller.counts.consecutive).toBe(AUTO_MODE_MAX_CONSECUTIVE_DENIALS);

      // So resuming from it starts both counts over.
      controller.recordPersonApproval();
      expect(controller.counts).toEqual({ consecutive: 0, total: 0 });
    });

    it("says whether a person's approval resumed anything", () => {
      const controller = new AutoModeController();

      controller.recordBlock();

      expect(controller.recordPersonApproval()).toBe(false);
      expect(controller.counts).toEqual({ consecutive: 0, total: 1 });
    });

    it('resumes under its other name too', () => {
      const controller = new AutoModeController();

      controller.recordBlock();
      controller.recordBlock();
      controller.recordBlock();

      expect(controller.resume()).toBe(true);
      expect(controller.paused).toBe(false);
      expect(controller.resume()).toBe(false);
    });
  });

  describe('kept with the task (findings 7 and 9)', () => {
    it('has nothing to keep for a task auto mode never ran in', () => {
      expect(new AutoModeController().persisted).toBeUndefined();
    });

    it('keeps the counters and the pause, and a controller rebuilt from them carries on exactly', () => {
      const before = new AutoModeController();

      before.recordAllow();
      for (let block = 0; block < AUTO_MODE_MAX_CONSECUTIVE_DENIALS; block++) {
        before.recordBlock();
      }

      const kept = before.persisted;

      expect(kept).toEqual({ consecutive: 3, total: 3, paused: { limit: 'consecutive', blocks: 3 } });

      const after = new AutoModeController(kept);

      expect(after.pause).toEqual({ limit: 'consecutive', blocks: 3 });
      expect(after.counts).toEqual({ consecutive: 3, total: 3 });
      expect(after.persisted).toEqual(kept);

      // Only a person lifts it, as before the rebuild.
      expect(after.recordPersonApproval()).toBe(true);
      expect(after.persisted).toEqual({ consecutive: 0, total: 3 });
    });

    it('survives a round trip through JSON, as it is saved', () => {
      const before = new AutoModeController();

      before.recordBlock();
      before.recordBlock();

      const saved = JSON.parse(JSON.stringify(before.persisted)) as AutoModeTaskState;
      const after = new AutoModeController(saved);

      expect(after.counts).toEqual({ consecutive: 2, total: 2 });
      expect(after.recordBlock()).toEqual({ limit: 'consecutive', blocks: 3 });
    });

    it("keeps an allow's reset too: the state is the task's once a check has decided", () => {
      const controller = new AutoModeController();

      controller.recordAllow();

      expect(controller.persisted).toEqual({ consecutive: 0, total: 0 });
    });

    it('reads a damaged saved state as safely as it can', () => {
      const controller = new AutoModeController({
        consecutive: -4,
        total: Number.NaN,
        remotes: ['https://github.com/acme/repo.git', 7],
      } as never);

      expect(controller.counts).toEqual({ consecutive: 0, total: 0 });
      expect(controller.pause).toBeUndefined();
      expect(controller.persisted).toEqual({ consecutive: 0, total: 0 });
    });
  });
});
