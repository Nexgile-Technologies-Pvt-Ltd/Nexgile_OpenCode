/**
 * LRN-1: **Build it**, a Recommended automation (AUTO-2) that lets the coding agent build a work item: the label `build it`
 * on an item, put there at any time, starts a run in the cloud on that item, on a branch of its own, and ends in a pull request
 * that people review and merge (CWK-6, #1920; until version 1 only an item that was made with the label started).
 *
 * It is the one entry whose action is a cloud task, and it opens pull requests and works without asking at each step, so
 * only an Owner or an Admin of the project may add it (`adminsOnly`). It never merges. A run needs a cloud workspace of the
 * person it runs as with one of the project's repositories. What an item needs before it starts, who may start it and what
 * it waits for is platform-api's (automations/label-starts/).
 */
import type { RecommendedAutomationEntry } from '../recommended.ts';

/** The label that starts it (`labelWords` of platform-client compares it: `Build It` and `build-it` are the same). */
export const BUILD_IT_LABEL = 'build it';

export const BUILD_IT_ENTRY: RecommendedAutomationEntry = {
  id: 'build-it',
  version: 2,
  name: 'Build it',
  description:
    'When somebody puts the label "build it" on a work item, the coding agent builds it in the cloud workspace of the person this runs as, on a branch of its own, and opens a pull request. People review and merge it. An item that lacks something gets a comment that says what, and nothing starts.',
  skill: null,
  trigger: { type: 'work_item_labeled', labels: [BUILD_IT_LABEL] },
  formerTrigger: { type: 'work_item_created', labels: [BUILD_IT_LABEL] },
  // what a run without a work item gets (Run now): with one, the run works on the item itself
  instructions:
    'Take the oldest work item of this project that is Ready, has the label "build it" and has no pull request yet. Build exactly what its acceptance criteria ask for, with tests, on a branch of its own, and open a pull request that names the item. When there is no such item, change nothing and say so.',
  tools: {},
  task: { useTriggerWorkItem: true },
  adminsOnly: true,
  restrictions: { maxCostUsdPerRun: 5, maxRunsPerDay: 5, maxCostUsdPerDay: 25, maxAtOnce: 2, cloudTaskPermissionMode: 'allow-all', mayOpenPullRequests: true },
};
