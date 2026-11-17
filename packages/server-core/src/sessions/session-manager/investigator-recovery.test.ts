import { describe, expect, it } from 'bun:test';
import { allowInvestigatorRecovery as allow } from './investigator-recovery';
describe('bounded external error recovery', () => {
  const outage = 'Search failed: All DuckDuckGo endpoints failed';
  it('allows one recovery per class and turn without allowing infinite retries', () => {
    const session = {};
    expect(allow(session, 'issue-investigator', 'turn1', 'WebSearch', outage)).toBe(true);
    expect(allow(session, 'issue-investigator', 'turn1', 'WebSearch', outage)).toBe(false);
    expect(allow(session, 'issue-investigator', 'turn1', 'WebFetch', 'Failed to fetch https://example.test: HTTP 404 Not Found')).toBe(true);
    expect(allow(session, 'issue-investigator', 'turn1', 'WebFetch', 'Failed to fetch other: HTTP 404 Not Found')).toBe(false);
    expect(allow(session, 'issue-investigator', 'turn2', 'WebSearch', outage)).toBe(true);
  });
  it('never exempts shell errors, refusals, authorization failures, or other modes', () => {
    for (const mode of ['code', 'merge-resolver', undefined]) expect(allow({}, mode, 't', 'WebSearch', outage)).toBe(false);
    for (const [tool, output] of [['Bash', outage], ['WebFetch', 'Refused to fetch private address'], ['WebFetch', 'Failed to fetch url: HTTP 403'], ['WebSearch', 'Search failed: invalid parameters']]) {
      expect(allow({}, 'issue-investigator', 't', tool!, output!)).toBe(false);
    }
  });
});
