import { describe, it, expect } from 'bun:test';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { checkExpression, evaluateCondition, evaluateExpressionValue, interpolateLocals, resolveListValue, toList } from './expressions.ts';
import { aggregateOutputs, extractAnswer } from './aggregate.ts';
import { isWorkflowRunCommand, parseWorkflowRunCommand, resolveWorkflowParams } from './workflow-command.ts';
import { summarizeRunLog, runMatchesQuery } from './run-summary.ts';
import { listWorkflowRecipes, installWorkflowRecipe } from './recipes.ts';
import { validateTaskInput, materializeDeps } from './validate.ts';
import { parseTaskYaml, loadTaskSpec, type RunLogEntry } from './storage.ts';
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources';

const RECIPES_DIR = join(AGENT_RESOURCES_ROOT, 'resources/workflow-recipes');

describe('workflow expressions', () => {
  const ctx = {
    nodeOutputs: { check: { text: '  The build is BROKEN\n' }, count: { text: '3' }, route: { text: 'x', params: { chosen: ['a'] } } },
    params: { mode: 'fast', retries: 2, deploy: true },
  };

  it('evaluates references as values, with functions and boolean constants', () => {
    expect(evaluateCondition('${params.mode} == "fast"', ctx)).toBe(true);
    expect(evaluateCondition('params.mode == "slow"', ctx)).toBe(false);
    expect(evaluateCondition('${params.deploy} == true', ctx)).toBe(true);
    expect(evaluateCondition('contains(${nodes.check.output}, "broken")', ctx)).toBe(true);
    expect(evaluateCondition('${nodes.count.output} > 2 and ${params.retries} < 3', ctx)).toBe(true);
    expect(evaluateCondition('${nodes.check.output} == "The build is BROKEN"', ctx)).toBe(true); // trimmed
    expect(evaluateCondition('matches(output, "^tests: pass$")', { ...ctx, locals: { output: 'TESTS: PASS' } })).toBe(true);
    expect(evaluateCondition('iteration >= 2', { ...ctx, locals: { iteration: 1 } })).toBe(false);
    expect(evaluateExpressionValue('len(${nodes.route.output.chosen})', ctx)).toBe(1);
  });

  it('splices references inside string literals as text, escaping quotes', () => {
    const c = { nodeOutputs: { q: { text: 'say "hi"' } }, params: {} };
    expect(evaluateCondition('"${nodes.q.output}!" == "say \\"hi\\"!"', c)).toBe(true);
  });

  it('treats an unresolved reference as undefined', () => {
    expect(evaluateCondition('exists(${nodes.missing.output})', ctx)).toBe(false);
  });

  it('reports compile errors', () => {
    expect(checkExpression('${params.mode} ==')).toMatch(/.+/);
    expect(checkExpression('')).toBe('Expression is empty');
    expect(checkExpression('contains(output, "x") and ${nodes.a-b.output} > 1')).toBeNull();
  });

  it('turns list values into items', () => {
    expect(toList(['a', ' b ', ''])).toEqual(['a', 'b']);
    expect(toList('["x","y"]')).toEqual(['x', 'y']);
    expect(toList('- one\n- two\n3. three')).toEqual(['one', 'two', 'three']);
    expect(toList('a.ts, b.ts')).toEqual(['a.ts', 'b.ts']);
    expect(resolveListValue('${params.files}', { nodeOutputs: {}, params: { files: ['p', 'q'] } })).toEqual(['p', 'q']);
    expect(resolveListValue('${nodes.l.output}', { nodeOutputs: { l: { text: 'a\nb' } } })).toEqual(['a', 'b']);
  });

  it('fills prompt locals', () => {
    expect(interpolateLocals('Review ${item} (${index}) ${other}', { item: 'a.ts', index: 1 })).toBe('Review a.ts (1) ${other}');
  });
});

describe('aggregate modes', () => {
  const inputs = [
    { label: 'a', text: 'why\nANSWER: Yes' },
    { label: 'b', text: 'ANSWER: no' },
    { label: 'c', text: 'yes' },
  ];
  const never = () => false;

  it('concat joins under headings', () => {
    expect(aggregateOutputs('concat', inputs.slice(0, 2), undefined, never)).toEqual({
      text: '### a\nwhy\nANSWER: Yes\n\n### b\nANSWER: no',
      params: { items: ['why\nANSWER: Yes', 'ANSWER: no'] },
    });
  });

  it('vote and majority count normalized answers; ties go to the first seen', () => {
    expect(extractAnswer('x\nANSWER: 42\n')).toBe('42');
    expect(aggregateOutputs('vote', inputs, undefined, never).text).toBe('Yes');
    expect(aggregateOutputs('majority', inputs, undefined, never).params).toEqual({ winner: 'Yes', votes: { Yes: 2, no: 1 }, total: 3 });
    expect(aggregateOutputs('vote', inputs.slice(0, 2), undefined, never).text).toBe('Yes');
    expect(() => aggregateOutputs('majority', inputs.slice(0, 2), undefined, never)).toThrow(/no answer has more than half/);
  });

  it('filter keeps inputs by expression, default non-empty', () => {
    const keep = (_e: string, locals: Record<string, unknown>) => String(locals.output).includes('no');
    expect(aggregateOutputs('filter', inputs, 'x', keep).params).toEqual({ items: ['ANSWER: no'], dropped: 2 });
    expect(aggregateOutputs('filter', [...inputs, { label: 'd', text: '  ' }], undefined, never).params!.dropped).toBe(1);
  });
});

describe('/workflow-run parsing', () => {
  it('recognizes the command', () => {
    expect(isWorkflowRunCommand('/workflow-run x')).toBe(true);
    expect(isWorkflowRunCommand('  /workflow-run')).toBe(true);
    expect(isWorkflowRunCommand('/workflow-runner x')).toBe(false);
    expect(isWorkflowRunCommand('please /workflow-run x')).toBe(false);
  });

  it('parses the id and quoted, bare and escaped values', () => {
    expect(parseWorkflowRunCommand('/workflow-run review files="a.ts, b.ts" focus=\'security only\' n=3 note="say \\"hi\\""')).toEqual({
      ok: true,
      workflowId: 'review',
      params: { files: 'a.ts, b.ts', focus: 'security only', n: '3', note: 'say "hi"' },
    });
    expect(parseWorkflowRunCommand('/workflow-run plan change="two  spaces"   ')).toEqual({ ok: true, workflowId: 'plan', params: { change: 'two  spaces' } });
    expect(parseWorkflowRunCommand('/workflow-run x empty=""')).toEqual({ ok: true, workflowId: 'x', params: { empty: '' } });
  });

  it('reports malformed commands', () => {
    expect(parseWorkflowRunCommand('/workflow-run')).toMatchObject({ ok: false, error: expect.stringContaining('Name the workflow') });
    expect(parseWorkflowRunCommand('/workflow-run a="b"')).toMatchObject({ ok: false, error: expect.stringContaining('workflow id') });
    expect(parseWorkflowRunCommand('/workflow-run x key')).toMatchObject({ ok: false, error: 'Expected key="value", got "key"' });
    expect(parseWorkflowRunCommand('/workflow-run x a="open')).toMatchObject({ ok: false, error: 'Unterminated double quote' });
    expect(parseWorkflowRunCommand('/workflow-run x 1a=2')).toMatchObject({ ok: false, error: 'Invalid param name "1a"' });
  });

  it('checks and converts params against the declared ones', () => {
    const spec = {
      params: [
        { name: 'files', type: 'text' as const },
        { name: 'n', type: 'number' as const, default: 1 },
        { name: 'dry', type: 'boolean' as const },
        { name: 'env', type: 'enum' as const, enum: ['dev', 'prod'], default: 'dev' },
        { name: 'cfg', type: 'json' as const, default: {} },
      ],
    };
    expect(resolveWorkflowParams(spec, { files: 'a', n: '4', dry: 'yes', cfg: '{"x":1}' })).toEqual({
      params: { files: 'a', n: 4, dry: true, env: 'dev', cfg: { x: 1 } },
      errors: [],
    });
    expect(resolveWorkflowParams(spec, { n: 'many', dry: 'maybe', env: 'qa', cfg: '{', extra: '1' }).errors).toEqual([
      'Unknown param "extra" (this workflow takes: files, n, dry, env, cfg)',
      'Missing required param "files"',
      'Param "n" must be a number, got "many"',
      'Param "dry" must be true or false, got "maybe"',
      'Param "env" must be one of dev, prod, got "qa"',
      'Param "cfg" must be valid JSON',
    ]);
  });
});

describe('control-flow schema + graph validation', () => {
  const base = { id: 't', title: 'T', goal: 'g' };

  it('requires the fields each control-flow kind needs', () => {
    const r = validateTaskInput({
      ...base,
      nodes: [
        { id: 'r', kind: 'route' },
        { id: 'm', kind: 'map', prompt: 'x' },
        { id: 'a', kind: 'aggregate' },
        { id: 'l', kind: 'loop', prompt: 'x' },
        { id: 's', prompt: 'x', routes: [{ when: 'true', to: 'm' }] },
      ],
    });
    expect(r.valid).toBe(false);
    const messages = r.errors.map((e) => e.message).join('\n');
    expect(messages).toContain('route node and needs `routes` or a `default`');
    expect(messages).toContain('map node and needs `for_each`');
    expect(messages).toContain('aggregate node and needs `aggregate:');
    expect(messages).toContain('loop node and needs a `loop: { until, max }` block');
    expect(messages).toContain('`routes` / `default` only apply to route nodes');
  });

  it('checks expressions, route targets and reference params', () => {
    const r = validateTaskInput({
      ...base,
      nodes: [
        { id: 'r', kind: 'route', routes: [{ when: '${params.nope} ==', to: 'ghost' }, { when: 'true', to: 'r' }] },
        { id: 'x', prompt: 'x', when: 'contains(${params.missing}, "a")' },
      ],
    });
    const messages = r.errors.map((e) => e.message).join('\n');
    expect(messages).toContain('Invalid expression');
    expect(messages).toContain('routes to unknown node "ghost"');
    expect(messages).toContain('routes to itself');
    expect(messages).toContain('undeclared task param "missing"');
  });

  it('makes route targets and loop else nodes depend on the node that picks them', () => {
    const r = validateTaskInput({
      ...base,
      nodes: [
        { id: 'r', kind: 'route', routes: [{ when: 'true', to: 'a' }], default: 'b' },
        { id: 'a', prompt: 'a' },
        { id: 'b', prompt: 'b' },
        { id: 'l', prompt: 'l', loop: { until: 'true', max: 2, else: 'c' } },
        { id: 'c', prompt: 'c' },
      ],
    });
    expect(r.valid).toBe(true);
    const edges = materializeDeps(r.spec!);
    expect([...edges.get('a')!]).toEqual(['r']);
    expect([...edges.get('b')!]).toEqual(['r']);
    expect([...edges.get('c')!]).toEqual(['l']);
  });
});

describe('run summary (Workflows step tree)', () => {
  const t = '2026-11-09T10:00:00.000Z';
  const log: RunLogEntry[] = [
    { t, kind: 'run-started', taskId: 'w', runId: 'r1', params: { files: 'a.ts' } },
    { t, kind: 'node-scheduled', nodeId: 'each' },
    { t, kind: 'node-item-spawned', nodeId: 'each', index: 0, item: 'a.ts', sessionId: 's0' },
    { t, kind: 'node-item-finished', nodeId: 'each', index: 0, state: 'done' },
    { t, kind: 'node-finished', nodeId: 'each', sessionId: '', state: 'done' },
    { t, kind: 'node-approval-requested', nodeId: 'gate' },
    { t, kind: 'run-paused' },
  ];

  it('folds the log into status, params, items and approvals', () => {
    const spec = parseTaskYaml(
      'id: w\ntitle: Review\ngoal: g\nnodes:\n  - id: each\n    kind: map\n    for_each: x\n    prompt: p\n  - id: gate\n    kind: approval\n  - id: after\n    prompt: p\n    depends_on: [gate]\n',
    ).spec!;
    const s = summarizeRunLog('w', 'r1', log, spec);
    expect(s.status).toBe('paused');
    expect(s.workflowTitle).toBe('Review');
    expect(s.params).toEqual({ files: 'a.ts' });
    expect(s.waitingApproval).toBe(true);
    expect(s.steps.map((x) => [x.id, x.kind, x.state])).toEqual([
      ['each', 'map', 'done'],
      ['gate', 'approval', 'waiting'],
      ['after', 'session', 'pending'],
    ]);
    expect(s.steps[0]!.items).toEqual([{ index: 0, item: 'a.ts', state: 'done', sessionId: 's0' }]);
    expect(s.stepCounts).toMatchObject({ total: 3, done: 1, waiting: 1 });
    const decided = summarizeRunLog('w', 'r1', [...log, { t, kind: 'node-approval', nodeId: 'gate', decision: 'approved' }], spec);
    expect(decided.steps[1]!.approval).toBe('approved');
  });

  it('matches search terms against name, status and params', () => {
    const run = { slug: 'code-review', runId: 'run-1', workflowTitle: 'Code review', status: 'paused', params: { files: 'auth.ts' } };
    expect(runMatchesQuery(run, 'review paused')).toBe(true);
    expect(runMatchesQuery(run, 'files=auth')).toBe(true);
    expect(runMatchesQuery(run, 'completed')).toBe(false);
    expect(runMatchesQuery(run, '')).toBe(true);
  });
});

describe('bundled workflow recipes', () => {
  it('ship the three recipes and every one validates against the schema without errors or warnings', () => {
    const recipes = listWorkflowRecipes(RECIPES_DIR);
    expect(recipes.map((r) => r.id)).toEqual(['code-review-fanout', 'fix-until-tests-pass', 'plan-approve-implement']);
    for (const recipe of recipes) {
      const parsed = parseTaskYaml(recipe.yaml);
      expect({ id: recipe.id, errors: parsed.errors, warnings: parsed.warnings }).toEqual({ id: recipe.id, errors: [], warnings: [] });
    }
    const kinds = recipes.flatMap((r) => r.spec.nodes.map((n) => (n.loop ? 'loop' : n.kind) as string));
    for (const kind of ['map', 'aggregate', 'approval', 'loop']) expect(kinds).toContain(kind);
  });

  it('go by the reply that was asked for, not by one that only mentions it (#1251)', () => {
    const node = (recipe: string, id: string) => listWorkflowRecipes(RECIPES_DIR).find((r) => r.id === recipe)!.spec.nodes.find((n) => n.id === id)!;
    const says = (condition: string, output: string) => evaluateCondition(condition, { nodeOutputs: {}, locals: { output } });

    const keep = node('code-review-fanout', 'findings').keep!;
    for (const clean of ['No issues found.', '**No issues found.**\n', 'no issues found']) expect({ clean, kept: says(keep, clean) }).toEqual({ clean, kept: false });
    for (const kept of ['Line 12 loses the token.', 'src/nope.cs does not exist. I will not reply "No issues found." for a file I could not read.']) {
      expect({ kept: says(keep, kept) }).toEqual({ kept: true });
    }

    const until = node('fix-until-tests-pass', 'fix').loop!.until;
    for (const pass of ['TESTS: PASS', 'Fixed the rounding.\n\n**TESTS: PASS**\n', 'All 42 ran.\nTests: pass.']) expect({ pass, done: says(until, pass) }).toEqual({ pass, done: true });
    for (const fail of ['TESTS: FAIL', 'I cannot write TESTS: PASS yet: two still fail.\nTESTS: FAIL', 'It is too early for TESTS: PASS']) {
      expect({ fail, done: says(until, fail) }).toEqual({ fail, done: false });
    }
  });

  it('installs a recipe into the workspace tasks folder, refusing to overwrite', () => {
    const root = mkdtempSync(join(tmpdir(), 'recipes-'));
    try {
      const spec = installWorkflowRecipe(root, 'plan-approve-implement', { dir: RECIPES_DIR });
      expect(spec.id).toBe('plan-approve-implement');
      const path = join(root, 'tasks', 'plan-approve-implement', 'task.yaml');
      expect(existsSync(path)).toBe(true);
      expect(readFileSync(path, 'utf-8')).toContain('# Bundled workflow recipe');
      expect(loadTaskSpec(root, 'plan-approve-implement')!.valid).toBe(true);
      expect(() => installWorkflowRecipe(root, 'plan-approve-implement', { dir: RECIPES_DIR })).toThrow(/already exists/);
      expect(() => installWorkflowRecipe(root, 'nope', { dir: RECIPES_DIR })).toThrow(/Unknown workflow recipe/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
