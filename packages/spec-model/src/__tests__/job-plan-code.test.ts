import { describe, expect, test } from 'bun:test';
import type { PlannedJob } from '../job-plan.ts';
import { compareWithCode, soughtNames, type CodeJob } from '../job-plan-code.ts';
import { nightCode, nightWith, plannedNight } from './night-batch.ts';

const code = (jobs: CodeJob[] = nightCode()) => ({ jobs, found: [] });
const job = (name: string, of: Partial<PlannedJob> = {}): PlannedJob => ({ name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: '', minutes: null, latestEnd: null, owner: '', runs: '', group: '', remarks: '', ...of });
const jcl = (name: string, of: { reads?: string[]; writes?: string[]; programs?: CodeJob['programs']; file?: string } = {}): CodeJob => ({
  name, file: of.file ?? `jobs/${name}.jcl`, line: 1, programs: of.programs ?? [], reads: (of.reads ?? []).map((file, i) => ({ file, line: i + 3 })), writes: (of.writes ?? []).map((file, i) => ({ file, line: i + 9 })),
});

describe('a plan beside the code', () => {
  test('of a night that fits nothing is reported, and a wait for a file is one for the job that writes it', () => {
    const found = compareWithCode(plannedNight(), code());
    expect({ findings: found.findings, notInCode: found.notInCode, notInPlan: found.notInPlan, noProgram: found.noProgram }).toEqual({ findings: [], notInCode: [], notInPlan: [], noProgram: [] });
    expect(found.plan.jobs.find((j) => j.name === 'BILPRT')).toMatchObject({ chain: 1, unknownFiles: [] });
    expect(found.places.get('PAYCALC')).toEqual({ file: 'jobs/PAYCALC.jcl', line: 1, isJob: true });
    expect(found.files.get('PAYCALC')).toEqual({ reads: ['PROD.PAY.TIMES', 'PROD.PAY.EXTRACT'], writes: ['PROD.PAY.LEDGER'] });
    // a milestone runs nothing, and is not missing in the code
    expect(found.places.has('PAYEND')).toBe(false);
  });

  test('a missing wait between two jobs that share a file is reported, once for all their files', () => {
    const night = nightWith({ PAYTAX: { waitsForJobs: [], starts: ['23:45'], reads: ['PROD.PAY.LEDGER', 'PROD.PAY.TIMES'] } });
    expect(compareWithCode(plannedNight(night), code(nightCode(night))).findings).toEqual([
      { what: 'missing', job: 'PAYTAX', other: 'PAYTIM', files: ['PROD.PAY.TIMES'] },
      { what: 'missing', job: 'PAYTAX', other: 'PAYCALC', files: ['PROD.PAY.LEDGER'] },
    ]);
    // it waits for it through others: that is enough
    const through = nightWith({ PAYRPT: { reads: ['PROD.PAY.LEDGER', 'PROD.PAY.TIMES'] } });
    expect(compareWithCode(plannedNight(through), code(nightCode(through))).findings).toEqual([]);
  });

  test('two that change a file without an order, and one that reads before the other writes', () => {
    const both = compareWithCode([job('A'), job('B'), job('C', { waitsForJobs: ['A'] })], code([jcl('A', { reads: ['X'], writes: ['X'] }), jcl('B', { reads: ['x'], writes: ['X(+1)'] }), jcl('C', { reads: ['X'], writes: ['X'] })]));
    expect(both.findings.map((f) => [f.what, f.job, f.other])).toEqual([['both', 'B', 'A'], ['both', 'B', 'C']]);
    const earlier = compareWithCode([job('READS'), job('WRITES', { waitsForJobs: ['READS'] })], code([jcl('READS', { reads: ['X'] }), jcl('WRITES', { writes: ['X'] })]));
    expect(earlier.findings).toEqual([{ what: 'earlier', job: 'READS', other: 'WRITES', files: ['X'] }]);
  });

  test('jobs of a circle, of which each runs before the other, get no finding of their own', () => {
    const night = nightWith({ STK050: { waitsForJobs: ['STK040', 'STK080'] } });
    const found = compareWithCode(plannedNight(night), code(nightCode(night)));
    expect(found.plan.circles).toHaveLength(1);
    expect(found.findings).toEqual([]);
  });

  test('a copy of a member in another folder is no job that the plan forgot', () => {
    const copy = { ...jcl('PAYCALC', {}), file: 'archive/PAYCALC.jcl' };
    expect(compareWithCode(plannedNight(), code([...nightCode(), copy])).notInPlan).toEqual([]);
  });

  test('what the plan has and the code has not, and the other way round', () => {
    const night = plannedNight(nightWith({ STATS: { name: 'STATS', runs: 'STATNEW' }, HEALTH: { runs: '' }, PAYGLX: null, PAYRPT: { waitsForJobs: ['PAYNET'] } }));
    const jobs = nightCode().filter((j) => j.name !== 'HEALTH' && j.name !== 'STATS');
    const found = compareWithCode(night, code([...jobs, jcl('OLDJOB', { programs: [{ name: 'OLDPGM', file: 'cobol/OLDPGM.cbl', line: 2 }, { name: 'SORT', file: null, line: 3 }, { name: 'OLDPGM', file: 'cobol/OLDPGM.cbl', line: 4 }] })]));
    expect(found.notInCode).toEqual([{ job: 'STATS', runs: 'STATNEW' }, { job: 'HEALTH', runs: 'HEALTH' }]);
    expect(found.notInPlan).toEqual([{ job: 'PAYGLX', file: 'jobs/PAYGLX.jcl', line: 1, programs: ['PAYGLXP'] }, { job: 'OLDJOB', file: 'jobs/OLDJOB.jcl', line: 1, programs: ['OLDPGM'] }]);
  });

  test('a program that a job runs and the code does not have is named, but not one of the system', () => {
    const programs = [{ name: 'PAYEXTR', file: null, line: 2 }, { name: 'IEFBR14', file: null, line: 3 }, { name: 'ikjeft01', file: null, line: 4 }, { name: 'proc:PAYPROC', file: null, line: 5 }];
    const found = compareWithCode([job('A'), job('NIGHT/A2', { runs: 'A' })], code([jcl('A', { programs })]));
    // two jobs of the plan run the same member: it is told once
    expect(found.noProgram).toEqual([{ job: 'A', program: 'PAYEXTR', file: 'jobs/A.jcl', line: 2 }]);
  });

  test('a job is found by its card, by the member that holds it, by what it runs, and as a script', () => {
    const jobs = [job('NIGHT/PAY1'), job('LOAD', { runs: 'payload' }), job('EXPORT', { runs: 'export_orders.py' }), job('PAY1X', { runs: 'NOTHERE' })];
    const found = compareWithCode(jobs, { jobs: [jcl('PAY1'), jcl('PAYLD1', { file: 'jcl/PAYLOAD.jcl' }), jcl('PAY1X')], found: [{ name: 'export_orders.py', file: 'scripts/export_orders.py', line: 1 }] });
    expect(Object.fromEntries(found.places)).toEqual({
      'NIGHT/PAY1': { file: 'jobs/PAY1.jcl', line: 1, isJob: true },
      LOAD: { file: 'jcl/PAYLOAD.jcl', line: 1, isJob: true },
      EXPORT: { file: 'scripts/export_orders.py', line: 1, isJob: false },
      // what it runs is not there, and a job of its own name is
      PAY1X: { file: 'jobs/PAY1X.jcl', line: 1, isJob: true },
    });
    expect(soughtNames([...jobs, job('END', { runs: '-' }), job('OTHER/PAY1')])).toEqual(['PAY1', 'payload', 'export_orders.py', 'NOTHERE']);
  });

  test('a file that hundreds of jobs share does not make hundreds of thousands of findings', () => {
    const many = Array.from({ length: 600 }, (_, i) => `J${i}`);
    const found = compareWithCode(many.map((name) => job(name)), code(many.map((name) => jcl(name, { reads: ['PROD.CONTROL'], writes: ['PROD.CONTROL'] }))));
    expect(found.findings.length).toBeLessThanOrEqual(2000);
    expect(found.cut).toBe(true);
  });
});
