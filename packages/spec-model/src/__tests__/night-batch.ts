/**
 * A made-up night of 60 batch jobs (DBR-6): billing, stock and payroll in a chain each, and five jobs on their own. The
 * plan as a scheduler has it and the JCL that the jobs run fit together: nothing is to be found in them. The tests of the
 * map, of the converters, of the code graph and of the page take it from here, and put one mistake in at a time.
 */
import type { PlannedJob } from '../job-plan.ts';
import type { CodeJob } from '../job-plan-code.ts';

export interface NightJob extends PlannedJob {
  reads: string[];
  writes: string[];
  /** The COBOL program of its first step; null: a program of the system. */
  program: string | null;
}

const job = (name: string, of: Partial<NightJob>): NightJob => ({
  name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: 'Mon-Fri', minutes: 5, latestEnd: null, owner: '', runs: name, group: '', remarks: '', reads: [], writes: [], program: `${name}P`, ...of,
});
const two = (n: number) => String(n).padStart(2, '0');
const REGIONS = Array.from({ length: 20 }, (_, i) => two(i + 1));

/** 25 jobs: an extract, twenty regions side by side, and what brings them together. */
const BILLING: NightJob[] = [
  job('BILEXT', { starts: ['22:00'], minutes: 35, writes: ['PROD.BIL.EXTRACT'] }),
  job('BILSRT', { waitsForJobs: ['BILEXT'], minutes: 10, reads: ['PROD.BIL.EXTRACT'], writes: ['PROD.BIL.SORTED'], program: null }),
  ...REGIONS.map((n) => job(`BILR${n}`, { waitsForJobs: ['BILSRT'], minutes: 20 + Number(n), reads: ['PROD.BIL.SORTED'], writes: [`PROD.BIL.REGION${n}`] })),
  job('BILMRG', { waitsForJobs: REGIONS.map((n) => `BILR${n}`), minutes: 15, reads: REGIONS.map((n) => `PROD.BIL.REGION${n}`), writes: ['PROD.BIL.INVOICES'] }),
  job('BILPRT', { waitsForFiles: ['PROD.BIL.INVOICES'], minutes: 60, reads: ['PROD.BIL.INVOICES'], writes: ['PROD.BIL.PRINT'] }),
  job('BILEND', { waitsForJobs: ['BILPRT'], minutes: 1, latestEnd: '06:00', runs: '-', program: null, remarks: 'Others wait for it' }),
].map((j) => ({ ...j, owner: 'Billing team', group: 'BILLING' }));

/** 18 jobs, one after another, past midnight. */
const STOCK: NightJob[] = Array.from({ length: 18 }, (_, i) =>
  job(`STK${two(i + 1)}0`, {
    starts: i === 0 ? ['23:30'] : [],
    waitsForJobs: i === 0 ? [] : [`STK${two(i)}0`],
    minutes: 12,
    latestEnd: i === 17 ? '05:00' : null,
    owner: 'Warehouse team',
    group: 'STOCK',
    reads: i === 0 ? [] : [`PROD.STK.STEP${two(i)}`],
    writes: [`PROD.STK.STEP${two(i + 1)}`],
  }),
);

/** 12 jobs: two extracts that come together. */
const PAYROLL: NightJob[] = [
  job('PAYTIM', { starts: ['21:00'], minutes: 20, writes: ['PROD.PAY.TIMES'] }),
  job('PAYEXT', { starts: ['21:15'], minutes: 15, writes: ['PROD.PAY.EXTRACT'] }),
  job('PAYCALC', { waitsForJobs: ['PAYTIM', 'PAYEXT'], minutes: 90, latestEnd: '01:00', reads: ['PROD.PAY.TIMES', 'PROD.PAY.EXTRACT'], writes: ['PROD.PAY.LEDGER'] }),
  job('PAYTAX', { waitsForJobs: ['PAYCALC'], minutes: 25, reads: ['PROD.PAY.LEDGER'], writes: ['PROD.PAY.TAX'] }),
  job('PAYPEN', { waitsForJobs: ['PAYCALC'], minutes: 10, reads: ['PROD.PAY.LEDGER'], writes: ['PROD.PAY.PENSION'] }),
  job('PAYNET', { waitsForJobs: ['PAYTAX', 'PAYPEN'], minutes: 12, reads: ['PROD.PAY.TAX', 'PROD.PAY.PENSION'], writes: ['PROD.PAY.NET'] }),
  job('PAYBNK', { waitsForJobs: ['PAYNET'], minutes: 8, latestEnd: '04:00', reads: ['PROD.PAY.NET'], writes: ['PROD.PAY.BANK'] }),
  job('PAYSLP', { waitsForJobs: ['PAYNET'], minutes: 40, reads: ['PROD.PAY.NET'], writes: ['PROD.PAY.SLIPS'] }),
  job('PAYMAI', { waitsForJobs: ['PAYSLP'], minutes: 30, reads: ['PROD.PAY.SLIPS'], writes: [] }),
  job('PAYGLX', { waitsForJobs: ['PAYNET'], minutes: 9, reads: ['PROD.PAY.NET'], writes: ['PROD.PAY.GENERAL'] }),
  job('PAYRPT', { waitsForJobs: ['PAYGLX'], minutes: 18, reads: ['PROD.PAY.GENERAL'], writes: ['PROD.PAY.REPORT'] }),
  job('PAYEND', { waitsForJobs: ['PAYBNK', 'PAYMAI', 'PAYRPT'], minutes: 1, latestEnd: '06:00', reads: [], writes: [], runs: '-', program: null }),
].map((j) => ({ ...j, owner: 'Payroll team', group: 'PAYROLL', calendar: 'monthly on 25' }));

const ALONE: NightJob[] = [
  job('CLNTMP', { starts: ['20:00'], minutes: 3, program: null }),
  job('CLNLOG', { starts: ['04:30'], minutes: 6, program: null }),
  job('BKPDB', { starts: ['03:00'], minutes: 55, latestEnd: '05:30', program: null }),
  job('STATS', { starts: ['01:00'], minutes: null, writes: ['PROD.OPS.STATS'] }),
  job('HEALTH', { calendar: 'every 15 minutes', minutes: null }),
].map((j) => ({ ...j, owner: 'Operations', group: 'HOUSEKEEPING' }));

/** The order in the file is not the order of the night. */
export const NIGHT: readonly NightJob[] = [...ALONE, ...PAYROLL, ...BILLING, ...STOCK];

/** What a scheduler knows of a job, without what its JCL says. */
export const plannedNight = (jobs: readonly NightJob[] = NIGHT): PlannedJob[] => jobs.map(({ reads: _, writes: __, program: ___, ...planned }) => planned);

/** The night with some jobs changed; null takes one away. */
export const nightWith = (changes: Record<string, Partial<NightJob> | null>): NightJob[] => NIGHT.flatMap((j) => (changes[j.name] === null ? [] : [{ ...j, ...changes[j.name] }]));

const hasJcl = (j: NightJob) => j.runs !== '-' && j.runs !== '';

/** As the code graph says it of `nightJcl`. */
export const nightCode = (jobs: readonly NightJob[] = NIGHT): CodeJob[] =>
  jobs.filter(hasJcl).map((j) => ({
    name: j.runs,
    file: `jobs/${j.runs}.jcl`,
    line: 1,
    reads: j.reads.map((file, i) => ({ file, line: 3 + i })),
    writes: j.writes.map((file, i) => ({ file, line: 3 + j.reads.length + i })),
    programs: [{ name: j.program ?? 'SORT', file: j.program ? `cobol/${j.program}.cbl` : null, line: 2 }],
  }));

const cobol = (...lines: string[]) => lines.map((line) => `       ${line}\n`).join('');

/** The files of the repository: a member with JCL for each job, and its program. */
export function nightJcl(jobs: readonly NightJob[] = NIGHT): Record<string, string> {
  const files: Record<string, string> = {};
  for (const j of jobs.filter(hasJcl)) {
    files[`jobs/${j.runs}.jcl`] = [
      `//${j.runs.padEnd(8)} JOB (ACCT),'NIGHT',CLASS=A`,
      `//STEP010  EXEC PGM=${j.program ?? 'SORT'}`,
      ...j.reads.map((file, i) => `//IN${two(i + 1)}     DD DSN=${file},DISP=SHR`),
      ...j.writes.map((file, i) => `//OUT${two(i + 1)}    DD DSN=${file},DISP=(NEW,CATLG,DELETE)`),
      '',
    ].join('\n');
    if (j.program) files[`cobol/${j.program}.cbl`] = cobol('IDENTIFICATION DIVISION.', `PROGRAM-ID. ${j.program}.`, 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    DISPLAY "DONE".', '    STOP RUN.');
  }
  return files;
}
