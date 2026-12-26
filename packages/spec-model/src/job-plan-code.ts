/**
 * DBR-6: a plan of batch jobs beside the code that the jobs run (docs/specs/batch-jobs.md). The code says which data files a
 * job reads and writes, so which job needs another one first, without a scheduler. What the plan does not say of it is
 * reported: "PAYCALC reads what PAYEXTR writes, and nothing makes it wait." Pure and browser-safe.
 */
import { fileKey, jobFinder, planOf, RUNS_NOTHING, type JobPlan, type PlannedJob } from './job-plan.ts';

/** A job as the code has it: a job of JCL with what its steps do. */
export interface CodeJob {
  name: string;
  file: string;
  line: number;
  reads: Array<{ file: string; line: number }>;
  writes: Array<{ file: string; line: number }>;
  /** The programs of its steps. `file` null: the code has no such program. */
  programs: Array<{ name: string; file: string | null; line: number }>;
}

export interface JobCode {
  jobs: CodeJob[];
  /** What the names that were asked for are in the code: a program or a script. `also`: other files that fit the name as well. */
  found: Array<{ name: string; file: string; line: number; also?: string[] }>;
}

/** Where a job of the plan is in the code. */
export interface JobPlace {
  file: string;
  line: number;
  /** It is a job there, whose files are known, and not only a program or a script. */
  isJob: boolean;
  /** Other files that fit the name as well: the plan does not say which one runs. */
  also?: string[];
}

/** Two jobs that touch the same files, and whose order the plan does not say as the files need it. */
export interface FileFinding {
  /**
   * `missing`: `job` reads what `other` writes, and nothing makes it wait. `both`: both change it, and nothing says which one
   * goes first. `earlier`: `job` reads it, and the plan has it run before `other`, so it sees what the run before wrote.
   */
  what: 'missing' | 'both' | 'earlier';
  job: string;
  other: string;
  files: string[];
}

export interface JobComparison {
  /** Of the plan together with the code: a job that waits for a file waits for the job that writes it. */
  plan: JobPlan;
  places: Map<string, JobPlace>;
  findings: FileFinding[];
  /** Jobs of the plan that the code has nothing of. */
  notInCode: Array<{ job: string; runs: string }>;
  /** Jobs of the code that the plan does not have. */
  notInPlan: Array<{ job: string; file: string; line: number; programs: string[] }>;
  /** Programs that a job of the plan runs, and that the code does not have. */
  noProgram: Array<{ job: string; program: string; file: string; line: number }>;
  /** Of each job of the plan that is one of the code: what it reads and writes. */
  files: Map<string, { reads: string[]; writes: string[] }>;
  /** There are more findings: files that very many jobs share. */
  cut: boolean;
}

/** Programs that belong to the machine, and to nobody's code. */
const SYSTEM_PROGRAMS = new Set(
  (
    'SORT DFSORT SYNCSORT SYNCTOOL ICETOOL ICEMAN ICEGENER IEFBR14 IDCAMS IEBGENER IEBCOPY IEBCOMPR IEBPTPCH IEBUPDTE IEBDG IEBEDIT IEBIMAGE IEHPROGM IEHMOVE IEHLIST IEHINITT ' +
    'IKJEFT01 IKJEFT1A IKJEFT1B IRXJCL ADRDSSU BPXBATCH BPXBATSL AOPBATCH FTP EZASOKET EZACFSM1 DSNUTILB DSNUPROC DSNTEP2 DSNTEP4 DSNTIAD DSNTIAUL DSNMTV01 DFSRRC00 DFSURGU0 DFSURGL0 ' +
    'FDRABR FDRREORG GIMSMP AMASPZAP HEWL IEWL IEWBLINK LOADER IGYCRCTL IBMZPLI ASMA90 ASMA90A CTMAPI CTMBLT CEMT DFHCSDUP CSQUTIL SDSF ISFAFD FILEAID EZTPA00 EASYTREV SAS'
  ).split(' '),
);
const isSystemProgram = (name: string) => SYSTEM_PROGRAMS.has(name.toUpperCase()) || /^(?:proc:)/.test(name);

/** `jobs/PAYCALC.jcl` as `PAYCALC`. */
const memberOf = (file: string): string => file.split('/').at(-1)!.replace(/\.[^.]+$/, '');
const fold = (name: string) => name.trim().toLowerCase();

/** What a job runs, as the code would call it; null when it runs nothing. */
export const soughtName = (job: Pick<PlannedJob, 'name' | 'runs'>): string | null => (job.runs === RUNS_NOTHING ? null : job.runs || job.name.split('/').at(-1)!);

/** The names to ask the code for. */
export const soughtNames = (jobs: readonly PlannedJob[]): string[] => [...new Set(jobs.map(soughtName).filter((name) => name !== null))];

/** Which jobs run before each, in as many bits as there are jobs. */
function allBefore(plan: JobPlan): (job: number, other: number) => boolean {
  const words = Math.ceil(plan.jobs.length / 32);
  const bits = plan.jobs.map(() => new Uint32Array(words));
  const waits = Map.groupBy(plan.edges, (edge) => edge.after);
  // the order holds but for the waits inside a circle: those jobs are gone through until nothing is new
  for (let isNew = true; isNew; ) {
    isNew = false;
    plan.jobs.forEach((job, at) => {
      const own = bits[at]!;
      for (const { before } of waits.get(at) ?? []) {
        const theirs = bits[before]!;
        for (let i = 0; i < words; i++) {
          const next = own[i]! | theirs[i]! | (i === before >>> 5 ? 1 << (before & 31) : 0);
          if (next >>> 0 === own[i]) continue;
          own[i] = next;
          if (job.inCircle) isNew = true;
        }
      }
    });
  }
  return (job, other) => ((bits[job]![other >>> 5]! >>> (other & 31)) & 1) === 1;
}

/** Findings at most. A file that hundreds of jobs share would give one for each two of them. */
const FINDINGS = 2_000;

export function compareWithCode(jobs: readonly PlannedJob[], code: JobCode): JobComparison {
  const byName = new Map<string, number>();
  // the card first: a member may be called otherwise
  code.jobs.forEach((job, at) => byName.has(fold(job.name)) || byName.set(fold(job.name), at));
  code.jobs.forEach((job, at) => byName.has(fold(memberOf(job.file))) || byName.set(fold(memberOf(job.file)), at));
  const found = new Map(code.found.map((place) => [fold(place.name), place]));

  const places = new Map<string, JobPlace>();
  const jobOf = new Map<string, number>();
  const notInCode: JobComparison['notInCode'] = [];
  for (const job of jobs) {
    const sought = soughtName(job);
    if (sought === null) continue;
    const names = [...new Set([sought, job.name.split('/').at(-1)!].map(fold))];
    const at = names.map((name) => byName.get(name)).find((at) => at !== undefined);
    if (at !== undefined) {
      jobOf.set(job.name, at);
      places.set(job.name, { file: code.jobs[at]!.file, line: code.jobs[at]!.line, isJob: true });
      continue;
    }
    const place = found.get(fold(sought));
    if (place) places.set(job.name, { file: place.file, line: place.line, isJob: false, ...(place.also?.length ? { also: place.also } : {}) });
    else notInCode.push({ job: job.name, runs: sought });
  }

  const touches = (which: 'reads' | 'writes') => {
    const by = new Map<string, { file: string; jobs: string[] }>();
    for (const [job, at] of jobOf) {
      for (const { file } of code.jobs[at]![which]) {
        const held = by.get(fileKey(file)) ?? { file, jobs: [] };
        if (!held.jobs.includes(job)) held.jobs.push(job);
        by.set(fileKey(file), held);
      }
    }
    return by;
  };
  const [reads, writes] = [touches('reads'), touches('writes')];
  const plan = planOf(jobs, new Map([...writes].map(([key, { jobs }]) => [key, jobs])));

  const find = jobFinder(plan.jobs.map((job) => job.name));
  const isBefore = allBefore(plan);
  const pairs = new Map<string, FileFinding>();
  let cut = false;
  for (const [key, { file, jobs: writers }] of writes) {
    const readers = reads.get(key)?.jobs ?? [];
    for (const writer of writers) {
      for (const reader of readers) {
        // one job of the code that the plan has twice is nobody's successor
        if (writer === reader || jobOf.get(writer) === jobOf.get(reader)) continue;
        const [w, r] = [find(writer)!, find(reader)!];
        if (isBefore(r, w)) continue;
        const isBoth = readers.includes(writer) && writers.includes(reader);
        const what = isBefore(w, r) ? 'earlier' : isBoth ? 'both' : 'missing';
        // two that change the same file, one after the other, are in the order that somebody chose
        if (what === 'earlier' && isBoth) continue;
        const [job, other] = what === 'both' && r < w ? [writer, reader] : [reader, writer];
        const pair = `${what} ${job} ${other}`;
        const finding = pairs.get(pair) ?? { what, job, other, files: [] };
        if (finding.files.length === 0 && pairs.size >= FINDINGS) {
          cut = true;
          continue;
        }
        if (!finding.files.includes(file)) finding.files.push(file);
        pairs.set(pair, finding);
      }
    }
  }
  const placeOf = (name: string) => find(name)!;
  const ORDER = { missing: 0, both: 1, earlier: 2 } as const;
  const findings = [...pairs.values()].sort((a, b) => ORDER[a.what] - ORDER[b.what] || placeOf(a.job) - placeOf(b.job) || placeOf(a.other) - placeOf(b.other));

  const planned = new Set(jobOf.values());
  // a copy of a member in another folder is no job that the plan forgot
  const known = new Set([...planned].map((at) => fold(code.jobs[at]!.name)));
  const noProgram = new Map<number, JobComparison['noProgram']>();
  const inOrder = [...jobOf].sort((a, b) => placeOf(a[0]) - placeOf(b[0]));
  for (const [job, at] of inOrder) {
    if (noProgram.has(at)) continue;
    const { file, programs } = code.jobs[at]!;
    noProgram.set(at, programs.filter((p) => p.file === null && !isSystemProgram(p.name)).map((p) => ({ job, program: p.name, file, line: p.line })));
  }
  return {
    plan,
    places,
    findings,
    notInCode,
    notInPlan: code.jobs.flatMap((job, at) => (planned.has(at) || known.has(fold(job.name)) ? [] : [{ job: job.name, file: job.file, line: job.line, programs: [...new Set(job.programs.map((p) => p.name).filter((name) => !isSystemProgram(name)))] }])),
    noProgram: [...noProgram.values()].flat(),
    files: new Map(inOrder.map(([job, at]) => [job, { reads: [...new Set(code.jobs[at]!.reads.map((f) => f.file))], writes: [...new Set(code.jobs[at]!.writes.map((f) => f.file))] }])),
    cut,
  };
}
