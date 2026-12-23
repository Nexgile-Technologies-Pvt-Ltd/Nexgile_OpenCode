import { describe, expect, test } from 'bun:test';
import { clockCell, clockIn, clockOf, fileKey, JOB_COLUMNS, jobFinder, jobRow, lateJobs, listCell, listOf, minutesCell, minutesOf, planOf, plannedJobs, type JobPlan, type PlannedJob } from '../job-plan.ts';
import { NIGHT, nightWith, plannedNight } from './night-batch.ts';

const job = (name: string, of: Partial<PlannedJob> = {}): PlannedJob => ({ name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: '', minutes: null, latestEnd: null, owner: '', runs: '', group: '', remarks: '', ...of });
const placeOf = (plan: JobPlan) => new Map(plan.jobs.map((j) => [j.name, j.place]));

describe('the cells of a plan', () => {
  test('a list keeps its names, also one with a comma in it', () => {
    expect(listCell(['A', ' B ', '', 'load, then sort'])).toBe('A, B, load,then sort');
    expect(listOf('A, B, load,then sort')).toEqual(['A', 'B', 'load,then sort']);
    expect(listOf('')).toEqual([]);
  });

  test('a time is one of a day, and a duration is a number of minutes', () => {
    expect(['00:00', '23:59', '06:05'].map(clockOf)).toEqual([0, 1439, 365]);
    for (const none of ['', '24:00', '6:00', '06:60', '06:00 ', '0600', '06:00:00']) expect(clockOf(none)).toBeNull();
    expect([0, 1439, 1440, 1500.7, -60].map(clockCell)).toEqual(['00:00', '23:59', '00:00', '01:00', '23:00']);
    expect([35, 0.5, 1 / 3].map(minutesCell)).toEqual(['35', '0.5', '0.33']);
    expect(['35', '0.5', '', '-1', '1,5', '1e3', '1234567'].map(minutesOf)).toEqual([35, 0.5, null, null, null, null, null]);
  });

  test('a row is read as it was written, and a column that was left out is empty', () => {
    const jobs = plannedNight();
    expect(plannedJobs(JOB_COLUMNS, jobs.map(jobRow))).toEqual(jobs);
    const without: string[] = JOB_COLUMNS.filter((name) => name !== 'owner' && name !== 'remarks');
    const rows = jobs.map((j) => jobRow(j).filter((_, i) => without.includes(JOB_COLUMNS[i]!)));
    expect(plannedJobs(without, rows)).toEqual(jobs.map((j) => ({ ...j, owner: '', remarks: '' })));
  });

  test('a job is found by its name, without regard to capitals, and by the last part of one with its folder', () => {
    const find = jobFinder(['NIGHT/Load', 'DAY/Load', 'NIGHT/Sort', 'pay', 'PAY']);
    expect(['PAY', 'pay', 'Pay', 'night/load', 'sort', 'Load', 'OTHER/Sort', 'nothing'].map(find)).toEqual([4, 3, null, 0, 2, null, null, null]);
  });

  test('a file is the same with and without its generation, its member and its quotes', () => {
    expect(['PROD.PAY.MASTER(+1)', "'prod.pay.master'", ' PROD.PAY.MASTER(0) ', 'PROD.PAY.MASTER'].map(fileKey)).toEqual(Array(4).fill('PROD.PAY.MASTER'));
    expect(fileKey('/data/in/orders.csv')).toBe('/DATA/IN/ORDERS.CSV');
  });
});

describe('the order of a plan', () => {
  test('of 60 jobs none comes before one that it waits for, and every wait is an edge', () => {
    // who writes the one file that a job waits for is known by the code
    const plan = planOf(plannedNight(), new Map([['PROD.BIL.INVOICES', ['BILMRG']]]));
    expect(plan.jobs.map((j) => j.place)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    const at = placeOf(plan);
    for (const j of NIGHT) for (const before of j.waitsForJobs) expect(`${before} ${at.get(before)! < at.get(j.name)!}`).toBe(`${before} true`);
    const said = NIGHT.flatMap((j) => [...j.waitsForJobs.map((b) => `${b} > ${j.name}`), ...j.waitsForFiles.map(() => `BILMRG > ${j.name} by PROD.BIL.INVOICES`)]);
    expect(plan.edges.map((e) => `${plan.jobs[e.before]!.name} > ${plan.jobs[e.after]!.name}${e.files ? ` by ${e.files.join()}` : ''}`).sort()).toEqual(said.sort());
    expect(plan.circles).toEqual([]);
    expect(plan.jobs.flatMap((j) => [...j.unknownJobs, ...j.unknownFiles])).toEqual([]);
  });

  test('jobs that wait for each other are a chain, the largest first, and the others stand alone in the order of the night', () => {
    const plan = planOf(plannedNight(), new Map([['PROD.BIL.INVOICES', ['BILMRG']]]));
    expect(plan.chains.map((c) => [c.number, c.jobs.length, c.jobs[0], c.jobs.at(-1), c.begins])).toEqual([[1, 25, 'BILEXT', 'BILEND', '22:00'], [2, 18, 'STK010', 'STK180', '23:30'], [3, 12, 'PAYTIM', 'PAYEND', '21:00']]);
    expect(plan.jobs.filter((j) => j.chain === null).map((j) => j.name)).toEqual(['CLNTMP', 'STATS', 'BKPDB', 'CLNLOG', 'HEALTH']);
    // without the code nobody knows who writes that file: what comes after it is a chain of its own
    const alone = planOf(plannedNight());
    expect(alone.chains.map((c) => c.jobs.length)).toEqual([23, 18, 12, 2]);
    expect(alone.jobs.find((j) => j.name === 'BILPRT')!.unknownFiles).toEqual(['PROD.BIL.INVOICES']);
  });

  test('the longest way is the one that takes the longest, not the one with the most jobs', () => {
    const plan = planOf(plannedNight());
    expect(plan.chains.at(2)!.longest).toEqual({ jobs: ['PAYTIM', 'PAYCALC', 'PAYTAX', 'PAYNET', 'PAYSLP', 'PAYMAI', 'PAYEND'], minutes: 20 + 90 + 25 + 12 + 40 + 30 + 1, unknown: 0 });
    // the slowest region of twenty
    expect(plan.chains[0]!.longest).toEqual({ jobs: ['BILEXT', 'BILSRT', 'BILR20', 'BILMRG'], minutes: 35 + 10 + 40 + 15, unknown: 0 });
    const short = planOf([job('A', { minutes: 5 }), job('B', { waitsForJobs: ['A'] }), job('C', { waitsForJobs: ['B'], minutes: 5 }), job('D', { waitsForJobs: ['A'], minutes: 60 })]);
    expect(short.chains[0]!.longest).toEqual({ jobs: ['A', 'D'], minutes: 65, unknown: 0 });
    // nobody knows how long anything takes: then the number of jobs
    const unknown = planOf([job('A'), job('B', { waitsForJobs: ['A'] }), job('C', { waitsForJobs: ['B'] }), job('D', { waitsForJobs: ['A'] })]);
    expect(unknown.chains[0]!.longest).toEqual({ jobs: ['A', 'B', 'C'], minutes: null, unknown: 3 });
  });

  test('a job ends after what it waits for and after its own start, past midnight too', () => {
    const plan = planOf(plannedNight());
    const of = (name: string) => plan.jobs.find((j) => j.name === name)!;
    const clock = (name: string) => clockIn(plan.chains[of(name).chain! - 1], of(name).ends);
    // 21:00 + 20 min and 21:15 + 15 min: the later one counts
    expect([clock('PAYTIM'), clock('PAYEXT'), clock('PAYCALC')]).toEqual(['21:20', '21:30', '23:00']);
    expect(clock('STK180')).toBe('03:06');
    expect([of('PAYCALC').due, of('STK180').due]).toEqual([240, 330]);
    expect(lateJobs(plan)).toEqual([]);
    const late = planOf(plannedNight(nightWith({ STK100: { minutes: 150 } })));
    expect(lateJobs(late).map(({ job, minutes }) => [job.name, minutes])).toEqual([['STK180', 24]]);
    // no job has a time: nobody can say when one ends
    expect(planOf([job('A', { latestEnd: '06:00', minutes: 5 })]).jobs[0]!.due).toBeNull();
    // a latest end in the minute of the start is one of the next day
    expect(planOf([job('A', { starts: ['22:00'], latestEnd: '22:00', minutes: 5 })]).jobs[0]!.due).toBe(1440);
  });

  test('the first job is the one after the longest pause of the day, whatever the clock says', () => {
    const plan = planOf([job('LAST', { waitsForJobs: ['MID'] }), job('MID', { starts: ['01:30'], waitsForJobs: ['FIRST'], minutes: 10 }), job('FIRST', { starts: ['20:00'], minutes: 5 })]);
    expect(plan.chains[0]!.begins).toBe('20:00');
    expect(plan.jobs.map((j) => [j.name, j.begins, j.ends])).toEqual([['FIRST', 0, 5], ['MID', 330, 340], ['LAST', 340, 340]]);
  });
});

describe('what is wrong in a plan', () => {
  test('a circle is named with its way round, and every other job keeps its order', () => {
    const plan = planOf(plannedNight(nightWith({ STK050: { waitsForJobs: ['STK040', 'STK080'] } })));
    expect(plan.circles).toEqual([['STK050', 'STK080', 'STK070', 'STK060']]);
    expect(plan.jobs.filter((j) => j.inCircle).map((j) => j.name)).toEqual(['STK050', 'STK060', 'STK070', 'STK080']);
    expect(plan.jobs).toHaveLength(60);
    const at = placeOf(plan);
    for (const [before, after] of [['STK040', 'STK050'], ['STK080', 'STK090'], ['STK090', 'STK180']] as const) expect(at.get(before)!).toBeLessThan(at.get(after)!);
  });

  test('a job that waits for itself, two circles that share a job, and two that do not', () => {
    expect(planOf([job('A', { waitsForJobs: ['a'] })]).circles).toEqual([['A']]);
    expect(planOf([job('A', { waitsForJobs: ['a'] })]).chains.map((c) => c.jobs)).toEqual([['A']]);
    const eight = planOf([job('A', { waitsForJobs: ['B', 'C'] }), job('B', { waitsForJobs: ['A'] }), job('C', { waitsForJobs: ['A'] })]);
    expect(eight.circles).toEqual([['A', 'B'], ['C', 'A']]);
    const apart = planOf([job('A', { waitsForJobs: ['B'] }), job('B', { waitsForJobs: ['A'] }), job('C', { waitsForJobs: ['D'] }), job('D', { waitsForJobs: ['C', 'B'] })]);
    expect(apart.circles).toEqual([['A', 'B'], ['C', 'D']]);
  });

  test('a wait for a job that the plan does not have is named', () => {
    const plan = planOf([job('A', { waitsForJobs: ['GONE', 'B', 'GONE TOO'] }), job('B')]);
    expect(plan.jobs.map((j) => [j.name, j.unknownJobs])).toEqual([['B', []], ['A', ['GONE', 'GONE TOO']]]);
  });

  test('nothing at all, and 5,000 jobs one after another', () => {
    expect(planOf([])).toEqual({ jobs: [], edges: [], chains: [], circles: [] });
    const many = planOf(Array.from({ length: 5000 }, (_, i) => job(`J${i}`, { waitsForJobs: i === 0 ? ['J4999'] : [`J${i - 1}`], minutes: 1 })));
    expect(many.circles[0]).toHaveLength(5000);
    const line = planOf(Array.from({ length: 5000 }, (_, i) => job(`J${i}`, { waitsForJobs: i === 4999 ? [] : [`J${i + 1}`], minutes: 1 })));
    expect(line.jobs[0]!.name).toBe('J4999');
    expect(line.chains[0]!.longest.minutes).toBe(5000);
  });
});
