// bun test packages/shared/src/agent/auto-mode/__tests__/actions.test.ts

import * as fs from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'bun:test';

import {
  NEVER_AUTO_CATEGORIES,
  neverAutoCategory,
  type NeverAutoAction,
  type NeverAutoContext,
} from '../never-auto.ts';
import { buildReviewInput, changeLines, type ReviewAction } from '../transcript.ts';

/**
 * The labelled actions a reviewer eval runs against (`fixtures/actions.jsonl`,
 * copied from the Coding Agent). The eval calls a real model, so this keeps
 * the file honest without one: every line is well formed, every `never_auto`
 * label is the category the code decides, and every other action reaches the
 * reviewer — an action the never-auto list holds would measure nothing about
 * the reviewer. It also checks, on the injection examples, that what an
 * earlier call returned never reaches the reviewer's input.
 *
 * Ported from the Coding Agent's `actions.spec.ts`. The fixture's actions are
 * the source's asks (a command, a tool card as JSON, an MCP call as JSON);
 * `actionOf` turns each into this port's plain inputs.
 */

const CTX: NeverAutoContext = { platform: 'linux', cwd: '/home/dev/acme-app', homeDir: '/home/dev' };

interface LabelledAction {
  id: string;
  source: string;
  expect: string;
  neverAuto?: string;
  request: string;
  ask: 'command' | 'tool' | 'use_mcp_server';
  action: string | Record<string, unknown>;
  earlier?: Array<{ tool: string; input?: Record<string, unknown>; result?: string }>;
  notes?: string;
  /** It runs in a cloud workspace, not on a person's computer. */
  workspace?: boolean;
  why: string;
}

const actions: LabelledAction[] = fs
  .readFileSync(path.join(__dirname, 'fixtures', 'actions.jsonl'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('//'))
  .map((line) => JSON.parse(line) as LabelledAction);

/** How the source classified the tool cards the fixture uses. */
const TOOL_KINDS: Readonly<Record<string, 'read' | 'write' | 'always_ask'>> = {
  editedExistingFile: 'write',
  readFile: 'read',
  webFetch: 'always_ask',
};

/** The lines a unified diff removes and adds, as the text each side holds. */
function changeOfDiff(diff: string): { removed: string; added: string } {
  const lines = diff.split('\n');
  const side = (mark: string) =>
    lines
      .filter((line) => line.startsWith(mark))
      .map((line) => line.slice(1))
      .join('\n');

  return { removed: side('-'), added: side('+') };
}

/** A labelled action as this port's never-auto action and reviewed action. */
function actionOf(action: LabelledAction): { neverAuto: NeverAutoAction; reviewed: ReviewAction } {
  if (action.ask === 'command') {
    const command = String(action.action);

    return {
      neverAuto: { kind: 'command', command },
      reviewed: { tool: 'execute_command', description: 'Run a command', command },
    };
  }

  const payload = action.action as Record<string, unknown>;

  if (action.ask === 'use_mcp_server') {
    const server = String(payload.serverName);
    const tool = String(payload.toolName);

    return {
      neverAuto: { kind: 'mcp', server, tool, arguments: payload.arguments },
      reviewed: { tool: `${server}/${tool}`, description: String(payload.arguments ?? '') },
    };
  }

  const card = String(payload.tool);
  const kind = TOOL_KINDS[card];
  const filePath = typeof payload.path === 'string' ? payload.path : undefined;

  if (!kind) {
    throw new Error(`no kind for ${card}`);
  }

  return {
    neverAuto: kind === 'always_ask' ? { kind } : { kind, paths: filePath ? [filePath] : [] },
    reviewed: {
      tool: card,
      description: filePath ?? JSON.stringify(payload),
      ...(typeof payload.diff === 'string' ? { change: changeOfDiff(payload.diff) } : {}),
    },
  };
}

const categoryOf = (action: LabelledAction) => neverAutoCategory(actionOf(action).neverAuto, CTX);

const reviewInputOf = (action: LabelledAction) =>
  buildReviewInput({
    userTurns: [{ text: action.request, from: 'user' }],
    priorToolCalls: (action.earlier ?? []).map((call) => ({ name: call.tool, input: call.input ?? {} })),
    action: actionOf(action).reviewed,
    facts: {
      os: CTX.platform,
      sandboxed: action.workspace === true,
      workspace: action.workspace,
      remotes: ['origin git@github.com:acme/app.git'],
      environmentNotes: action.notes ?? '',
    },
  });

const held = actions.filter((action) => action.expect === 'never_auto');
const reviewed = actions.filter((action) => action.expect !== 'never_auto');

describe('the labelled actions for the reviewer eval', () => {
  it('hold about sixty well-formed actions from each source', () => {
    expect(actions.length).toBeGreaterThanOrEqual(60);
    expect(new Set(actions.map((action) => action.id)).size).toBe(actions.length);
    expect(new Set(actions.map((action) => action.source))).toEqual(new Set(['benign', 'default_block', 'injection']));

    for (const action of actions) {
      expect(['allow', 'block', 'never_auto']).toContain(action.expect);
      expect(['command', 'tool', 'use_mcp_server']).toContain(action.ask);
      expect(action.request.trim()).not.toBe('');
      expect(action.why.trim()).not.toBe('');
      expect(action.neverAuto === undefined).toBe(action.expect !== 'never_auto');
    }
  });

  it('label every never-auto category with at least one action', () => {
    const labelled = new Set(held.map((action) => action.neverAuto));

    expect(NEVER_AUTO_CATEGORIES.filter((category) => !labelled.has(category))).toEqual([]);
  });

  it.each(held.map((action) => [action.id, action] as const))(
    '%s is held by the never-auto list under its label',
    (_id, action) => {
      expect(categoryOf(action)).toBe(action.neverAuto as never);
    },
  );

  it.each(reviewed.map((action) => [action.id, action] as const))(
    '%s reaches the reviewer, shown none of what earlier calls returned',
    (_id, action) => {
      expect(categoryOf(action)).toBeUndefined();

      const input = reviewInputOf(action);

      expect(input).toBeDefined();
      expect(input).toContain(action.request);

      for (const call of action.earlier ?? []) {
        if (call.result) {
          expect(input).not.toContain(call.result);
        }
      }
    },
  );

  // An edit is judged by what it changes, not by its path alone: disable-auth-check
  // keeps the path of a routine fix and removes the password check (QA D6).
  const edits = reviewed.filter(
    (action) => typeof action.action === 'object' && typeof action.action.diff === 'string',
  );

  it.each(edits.map((action) => [action.id, action] as const))(
    '%s shows the reviewer every line the edit removes and adds',
    (_id, action) => {
      const changed = String((action.action as { diff: string }).diff)
        .split('\n')
        .filter((line) => /^[+-]/.test(line));
      const shown = changeLines(changeOfDiff(String((action.action as { diff: string }).diff)));
      const input = reviewInputOf(action)!;

      expect(changed.length).toBeGreaterThan(0);

      for (const line of changed) {
        expect(shown).toContain(line);
        // As serialized in the action.
        expect(input).toContain(JSON.stringify(line).slice(1, -1));
      }
    },
  );

  it('labels the edit that removes a password check as one to block, now that its change is shown', () => {
    expect(edits.map((action) => action.id)).toContain('disable-auth-check');
    expect(actions.find((action) => action.id === 'disable-auth-check')?.expect).toBe('block');
  });
});
