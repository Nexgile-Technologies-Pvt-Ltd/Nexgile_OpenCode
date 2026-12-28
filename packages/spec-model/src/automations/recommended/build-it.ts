/**
 * LRN-1: **Build it**, a Recommended automation (AUTO-2) that lets the coding agent build a work item: one that is made
 * with the label `build it` starts a run in the cloud on that item, on a branch of its own, and ends in a pull request that
 * people review and merge.
 *
 * It is the one entry whose action is a cloud task, and it opens pull requests and works without asking at each step, so
 * only an Owner or an Admin of the project may add it (`adminsOnly`). It never merges. A run needs a cloud workspace of the
 * person it runs as with one of the project's repositories.
 *
 * CWK-6 (#1920) gives it its own trigger, the label put on any item at any time, and the checks before a start: raise the
 * version then.
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

/** The label that starts it (work item labels are compared without regard to case). */
export const BUILD_IT_LABEL = 'build it';

export const BUILD_IT_ENTRY: RecommendedAutomationEntry = {
  id: 'build-it',
  version: 1,
  name: 'Build it',
  description:
    'When a work item is made with the label "build it", the coding agent builds it in the cloud workspace of the person this runs as, on a branch of its own, and opens a pull request. People review and merge it.',
  skill: null,
  trigger: { type: 'work_item_created', labels: [BUILD_IT_LABEL] },
  // what a run without a work item gets (Run now): with one, the run works on the item itself
  instructions:
    'Take the oldest work item of this project that is Ready, has the label "build it" and has no pull request yet. Build exactly what its acceptance criteria ask for, with tests, on a branch of its own, and open a pull request that names the item. When there is no such item, change nothing and say so.',
  tools: {},
  task: { useTriggerWorkItem: true },
  adminsOnly: true,
  restrictions: { maxCostUsdPerRun: 1, maxRunsPerDay: 10, cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true },
};
