/**
 * SPC-08's non-functional target: the checks of a 200 KB requirements document finish in under 150 ms at the 95th
 * percentile of 20 runs of `runSpecChecks`, printed with the machine they ran on (the CI runner's in CI).
 */
import { describe, expect, test } from 'bun:test';
import { arch, cpus, platform, totalmem } from 'node:os';
import { runSpecChecks } from '../checks.ts';

/** A requirements document of about `bytes` bytes, with criteria of every EARS pattern and a few findings. */
function requirementsOfSize(bytes: number): string {
  let text = '# Requirements Document: Large\n\n## Introduction\n\nA large document for the timing of the checks.\n\n## Requirements\n\n';
  for (let i = 1; ; i++) {
    const block = [
      `### Requirement ${i}: Item ${i}`,
      '',
      `**User Story:** As a person, I want item ${i} kept, so that the checks have text to read.`,
      '',
      '#### Acceptance Criteria',
      '',
      `1. WHEN item ${i} is saved THEN THE system SHALL keep it within 2 seconds`,
      `2. IF item ${i} cannot be saved THEN THE system SHALL say so`,
      `3. WHILE item ${i} is open THE system SHALL show its owner`,
      i % 10 === 0 ? `4. the system should show item ${i} quickly` : `4. WHERE sharing is enabled THE system SHALL show who else has item ${i}`,
      '',
      '',
    ].join('\n');
    if (Buffer.byteLength(text + block) > bytes) return text;
    text += block;
  }
}

describe('the time of the checks', () => {
  test('a 200 KB requirements document: p95 of 20 runs under 150 ms', () => {
    const markdown = requirementsOfSize(200 * 1024);
    expect(Buffer.byteLength(markdown)).toBeGreaterThan(195 * 1024);
    // one run first, as a page that has been open a while
    const first = runSpecChecks([{ kind: 'requirements', markdown }]);
    expect(first.findings.some((f) => f.code === 'EARS_FORM')).toBe(true);
    const times: number[] = [];
    for (let run = 0; run < 20; run++) {
      const started = performance.now();
      runSpecChecks([{ kind: 'requirements', markdown }]);
      times.push(performance.now() - started);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(0.95 * times.length) - 1]!;
    const cpu = cpus()[0]?.model ?? 'unknown CPU';
    console.log(
      `[spc-08] runSpecChecks, 200 KB requirements, 20 runs: p50 ${times[9]!.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${times.at(-1)!.toFixed(1)} ms ` +
        `on ${platform()} ${arch()}, ${cpus().length} × ${cpu}, ${Math.round(totalmem() / 2 ** 30)} GB`,
    );
    // An Intel Mac (darwin x64: the CI runner by hand, DSK-12 step 7) is about a third slower than the runners of
    // every push: the limit is doubled there (#560)
    expect(p95).toBeLessThan(150 * (platform() === 'darwin' && arch() === 'x64' ? 2 : 1));
  });
});
