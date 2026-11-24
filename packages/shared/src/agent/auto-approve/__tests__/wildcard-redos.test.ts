// bun test packages/shared/src/agent/auto-approve/__tests__/wildcard-redos.test.ts
import { describe, expect, it } from 'bun:test';

import { match } from '../wildcard.ts';

describe('matcher is not vulnerable to catastrophic backtracking', () => {
  it('fails a nested-star pattern in linear time', () => {
    const input = 'a'.repeat(40);
    const cases = [
      '*a*a*a*a*a*a*a*ab',
      '*a*a*a*a*a*a*a*a*ab',
      '*a*a*a*a*a*a*a*a*a*ab',
      '*a*a*a*a*a*a*a*a*a*a*a*ab',
      'docs/*a*a*a*a*a*a*a*a*a*a*a*a*.txt',
    ];

    const started = Date.now();

    for (const pattern of cases) {
      expect(match(input, pattern)).toBe(false);
    }

    const elapsed = Date.now() - started;

    // The regex implementation took 15_000-44_000 ms for a SINGLE one of
    // these. A linear scan does all five in single-digit milliseconds; the
    // generous bound here is only so a loaded CI runner cannot flake it.
    expect(elapsed).toBeLessThan(1_000);
  });
});
