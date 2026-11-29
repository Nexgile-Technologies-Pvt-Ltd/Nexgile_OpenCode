/**
 * FND-06: the pure spec files moved to `@nexgile/spec-model`; every `@nexgile/shared/specs*`,
 * `@nexgile/shared/steering/types`, `@nexgile/shared/modes/plan-review` and mode-slug import must
 * keep working through re-exports and expose the same names, bound to the same values.
 */
import { describe, expect, it } from 'bun:test';
import * as model from '@nexgile/spec-model';
import * as modelTypes from '@nexgile/spec-model/types';
import * as modelEars from '@nexgile/spec-model/ears';
import * as modelBugfix from '@nexgile/spec-model/bugfix';
import * as modelFlows from '@nexgile/spec-model/flows';
import * as modelAnalyze from '@nexgile/spec-model/analyze';
import * as modelTasksMd from '@nexgile/spec-model/tasks-md';
import * as modelCheckpoint from '@nexgile/spec-model/checkpoint';
import * as modelGrammar from '@nexgile/spec-model/grammar';
import * as modelPlanReview from '@nexgile/spec-model/plan-review';
import * as modelModeSlugs from '@nexgile/spec-model/mode-slugs';
import * as modelSteeringTypes from '@nexgile/spec-model/steering/types';
import * as specs from '@nexgile/shared/specs';
import * as specsTypes from '@nexgile/shared/specs/types';
import * as specsEars from '@nexgile/shared/specs/ears';
import * as specsBugfix from '@nexgile/shared/specs/bugfix';
import * as specsFlows from '@nexgile/shared/specs/flows';
import * as specsAnalyze from '@nexgile/shared/specs/analyze';
import * as specsTasksMd from '@nexgile/shared/specs/tasks-md';
import * as specsCheckpoint from '@nexgile/shared/specs/checkpoint';
import * as specsGrammar from '@nexgile/shared/specs/grammar';
import * as specsPropertyTests from '@nexgile/shared/specs/property-tests';
import * as planReview from '@nexgile/shared/modes/plan-review';
import * as modes from '@nexgile/shared/modes';
import * as builtin from '../../modes/builtin.ts';
import * as steeringTypes from '@nexgile/shared/steering/types';
import * as steering from '@nexgile/shared/steering';

function expectSameExports(shared: Record<string, unknown>, original: Record<string, unknown>): void {
  const names = Object.keys(original).sort();
  expect(names.length).toBeGreaterThan(0);
  expect(Object.keys(shared).sort()).toEqual(names);
  for (const name of names) expect({ name, same: shared[name] === original[name] }).toEqual({ name, same: true });
}

describe('@nexgile/shared re-exports @nexgile/spec-model', () => {
  const pairs: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ['specs/types', specsTypes, modelTypes],
    ['specs/ears', specsEars, modelEars],
    ['specs/bugfix', specsBugfix, modelBugfix],
    ['specs/flows', specsFlows, modelFlows],
    ['specs/analyze', specsAnalyze, modelAnalyze],
    ['specs/tasks-md', specsTasksMd, modelTasksMd],
    ['specs/checkpoint', specsCheckpoint, modelCheckpoint],
    ['specs/grammar', specsGrammar, modelGrammar],
    ['modes/plan-review', planReview, modelPlanReview],
    ['steering/types', steeringTypes, modelSteeringTypes],
  ];
  for (const [path, shared, original] of pairs) {
    it(`@nexgile/shared/${path} exposes the same names as @nexgile/spec-model`, () => expectSameExports(shared, original));
  }

  it('@nexgile/shared/specs exposes everything @nexgile/spec-model does, plus the disk-bound functions', () => {
    for (const name of Object.keys(model)) {
      expect({ name, same: (specs as Record<string, unknown>)[name] === (model as Record<string, unknown>)[name] }).toEqual({ name, same: true });
    }
    for (const name of ['createSpec', 'loadSpec', 'listSpecs', 'deleteSpec', 'formatSpecContext', 'readWorkflowState', 'writeWorkflowState', 'checkSpecWriteGate', 'buildSpecRunPlan']) {
      expect(typeof (specs as Record<string, unknown>)[name]).toBe('function');
    }
    expect(typeof specsPropertyTests.parsePropertiesDoc).toBe('function');
  });

  it('keeps the mode-slug helpers in @nexgile/shared/modes and modes/builtin', () => {
    for (const name of ['LEGACY_MODE_SLUGS', 'normalizeModeSlug', 'legacySlugsFor'] as const) {
      expect((builtin as Record<string, unknown>)[name]).toBe(modelModeSlugs[name]);
    }
    expect(modes.normalizeModeSlug).toBe(modelModeSlugs.normalizeModeSlug);
    expect(builtin.normalizeModeSlug('ask')).toBe('chat');
    expect(builtin.isSameModeSlug('architect', 'plan')).toBe(true);
    expect(builtin.legacySlugsFor('chat')).toEqual(['ask']);
  });

  it('keeps the steering front matter names in @nexgile/shared/steering', () => {
    for (const name of ['MAX_STEERING_FILE_BYTES', 'isValidSteeringName', 'normalizeFileMatchPattern', 'parseSteeringContent', 'serializeSteeringFile', 'STEERING_INCLUSION_MODES']) {
      expect((steering as Record<string, unknown>)[name]).toBeDefined();
    }
  });
});
