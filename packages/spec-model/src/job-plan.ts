/**
 * DBR-6: the plan of a night batch, as a scheduler has it: each job with when it starts, what it waits for, how long it
 * usually takes and when it must have ended (docs/specs/batch-jobs.md). Pure and browser-safe.
 *
 * - {@link JOB_COLUMNS}: the columns of an imported plan, a configuration table of the kind `jobs`, and how their cells are
 *   written ({@link listCell}, {@link minutesCell}, {@link clockOf}).
 * - {@link planOf}: the order that the waits make, the chains of jobs that wait for each other, the circles, the longest way
 *   through each chain, and when each job ends by the usual durations.
 *
 * A circle does not stop anything: its jobs stand together in the order, their waits for each other left out.
 */

/** The columns of a plan, in this order. The first one tells its rows apart. */
export const JOB_COLUMNS = ['job', 'starts', 'waits for jobs', 'waits for files', 'calendar', 'usual duration (min)', 'latest end', 'owner', 'runs', 'group', 'remarks'] as const;
export type JobColumn = (typeof JOB_COLUMNS)[number];
/** Without these a plan says nothing of the order. */
export const JOB_COLUMNS_NEEDED: readonly JobColumn[] = ['job', 'starts', 'waits for jobs', 'waits for files'];

/** In the column `runs`: a job that runs nothing, such as a milestone that others wait for. */
export const RUNS_NOTHING = '-';

/** Several names in one cell. A comma with a space after it stands between two, so a name keeps its own without the space. */
export const listCell = (names: readonly string[]): string => names.map((name) => name.trim().replace(/,\s+/g, ',')).filter((name) => name !== '').join(', ');
export const listOf = (cell: string): string[] => (cell === '' ? [] : cell.split(', ').filter((name) => name !== ''));

const DAY = 24 * 60;

/** Minutes after midnight of `22:00`; null for anything else. */
export function clockOf(text: string): number | null {
  const found = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  return found ? Number(found[1]) * 60 + Number(found[2]) : null;
}
/** Seconds are not said. */
export function clockCell(minutes: number): string {
  const whole = ((Math.floor(minutes) % DAY) + DAY) % DAY;
  return `${String(Math.floor(whole / 60)).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
}

/** A duration in minutes, with at most two places: `35`, `0.5`. */
export const minutesCell = (minutes: number): string => String(Math.round(minutes * 100) / 100);
export function minutesOf(cell: string): number | null {
  return /^\d{1,6}(?:\.\d{1,2})?$/.test(cell) ? Number(cell) : null;
}

export interface PlannedJob {
  name: string;
  /** `22:00`, or several times of a day; empty when only its waits start it. */
  starts: string[];
  waitsForJobs: string[];
  waitsForFiles: string[];
  /** On which days, as the file says it: `Mon-Fri`, `monthly on 1`. */
  calendar: string;
  minutes: number | null;
  latestEnd: string | null;
  owner: string;
  /** The program, the script or the member with its JCL; `-`: nothing; empty: the plan does not say. */
  runs: string;
  group: string;
  remarks: string;
}

/** The jobs that the rows of an imported plan say. A column that was left out is empty. */
export function plannedJobs(columns: readonly string[], rows: ReadonlyArray<readonly string[]>): PlannedJob[] {
  const at = new Map(columns.map((name, i) => [name, i]));
  return rows.map((row) => {
    const cell = (name: JobColumn) => (at.has(name) ? (row[at.get(name)!] ?? '') : '');
    return {
      name: cell('job'),
      starts: listOf(cell('starts')).filter((time) => clockOf(time) !== null),
      waitsForJobs: listOf(cell('waits for jobs')),
      waitsForFiles: listOf(cell('waits for files')),
      calendar: cell('calendar'),
      minutes: minutesOf(cell('usual duration (min)')),
      latestEnd: clockOf(cell('latest end')) === null ? null : cell('latest end'),
      owner: cell('owner'),
      runs: cell('runs'),
      group: cell('group'),
      remarks: cell('remarks'),
    };
  });
}

export const jobRow = (job: PlannedJob): string[] => [
  job.name,
  listCell(job.starts),
  listCell(job.waitsForJobs),
  listCell(job.waitsForFiles),
  job.calendar,
  job.minutes === null ? '' : minutesCell(job.minutes),
  job.latestEnd ?? '',
  job.owner,
  job.runs,
  job.group,
  job.remarks,
];

/**
 * Finds a job by the name that somebody wrote: as it stands, then without regard to capitals, then by its last part, of
 * `FOLDER/JOB`. Two that fit are none.
 */
export function jobFinder(names: readonly string[]): (name: string) => number | null {
  const exact = new Map(names.map((name, i) => [name, i]));
  const by = (keyOf: (name: string) => string) => {
    const found = new Map<string, number | null>();
    names.forEach((name, i) => found.set(keyOf(name), found.has(keyOf(name)) ? null : i));
    return found;
  };
  const fold = (name: string) => name.trim().toLowerCase();
  const folded = by(fold);
  const last = by((name) => fold(name.split('/').at(-1)!));
  return (name) => exact.get(name) ?? folded.get(fold(name)) ?? (fold(name).includes('/') ? null : last.get(fold(name))) ?? null;
}

/** The name of a data file, so that the plan and the code call it the same: `PAY.MASTER(+1)` is a generation of `PAY.MASTER`. */
export const fileKey = (name: string): string => name.trim().replace(/^'(.*)'$/, '$1').replace(/\([^()]*\)$/, '').toUpperCase();

/** That one job runs after another. `files`: because it waits for these files, which the other one writes; null: it says so. */
export interface JobEdge {
  before: number;
  after: number;
  files: string[] | null;
}

export interface JobInPlan extends PlannedJob {
  /** Its place in the whole plan, from 1: chain by chain. */
  place: number;
  /** The number of its chain, from 1; null: it waits for no job, and none for it. */
  chain: number | null;
  /** It waits for itself, by itself or through others. */
  inCircle: boolean;
  /** Names it waits for that the plan does not have. */
  unknownJobs: string[];
  /** Files it waits for that no job is known to write. */
  unknownFiles: string[];
  /** By the usual durations, in minutes after the begin of its chain: not before these. */
  begins: number;
  ends: number;
  /** Its latest end, in the same minutes; null: none, or no job of the chain has a time to start. */
  due: number | null;
}

export interface JobWay {
  jobs: string[];
  /** The sum of the usual durations; null when none of them has one. */
  minutes: number | null;
  /** How many of them have no usual duration. */
  unknown: number;
}

export interface JobChain {
  number: number;
  /** In their order. */
  jobs: string[];
  /** When its first job starts; null when no job of it has a time. */
  begins: string | null;
  /** The way from job to job that takes the longest. */
  longest: JobWay;
}

export interface JobPlan {
  /** In their order: the chains one after another, the largest first, then the jobs on their own. */
  jobs: JobInPlan[];
  /** Between jobs, by their index in `jobs`. */
  edges: JobEdge[];
  chains: JobChain[];
  /** Each as the way round: every one waits for the next, and the last for the first. */
  circles: string[][];
}

/** Groups of jobs that all wait for each other (Tarjan), as the group of each job. Without recursion: a chain may be long. */
function groupsOf(count: number, before: ReadonlyArray<readonly number[]>): number[] {
  const index = new Array<number>(count).fill(-1);
  const low = new Array<number>(count).fill(0);
  const group = new Array<number>(count).fill(-1);
  const stack: number[] = [];
  let next = 0;
  let groups = 0;
  for (let root = 0; root < count; root++) {
    if (index[root] !== -1) continue;
    const work: Array<{ at: number; edge: number }> = [{ at: root, edge: 0 }];
    while (work.length > 0) {
      const top = work.at(-1)!;
      const { at } = top;
      if (top.edge === 0) {
        index[at] = low[at] = next++;
        stack.push(at);
      }
      const to = before[at]![top.edge];
      if (to !== undefined) {
        top.edge++;
        if (index[to] === -1) work.push({ at: to, edge: 0 });
        else if (group[to] === -1) low[at] = Math.min(low[at]!, index[to]!);
        continue;
      }
      work.pop();
      if (low[at] === index[at]) {
        let member: number;
        do {
          member = stack.pop()!;
          group[member] = groups;
        } while (member !== at);
        groups++;
      }
      const parent = work.at(-1);
      if (parent) low[parent.at] = Math.min(low[parent.at]!, low[at]!);
    }
  }
  return group;
}

/** The shortest way round from a job of a circle back to itself. */
function wayRound(start: number, before: ReadonlyArray<readonly number[]>, inside: (job: number) => boolean): number[] {
  const from = new Map<number, number>();
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]!;
    for (const to of before[at]!) {
      if (to === start) {
        const way = [at];
        while (way[0] !== start) way.unshift(from.get(way[0]!)!);
        return way;
      }
      if (inside(to) && !from.has(to)) {
        from.set(to, at);
        queue.push(to);
      }
    }
  }
  return [start];
}

/** The times that begin a day of the batch: after the longest time in which nothing starts. */
function dayBegins(times: readonly number[]): number | null {
  const sorted = [...new Set(times)].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const gap = (i: number) => (i === 0 ? sorted[0]! + DAY - sorted.at(-1)! : sorted[i]! - sorted[i - 1]!);
  return sorted.reduce((best, time, i) => (gap(i) > best.gap ? { time, gap: gap(i) } : best), { time: sorted[0]!, gap: 0 }).time;
}

/** `writers`: which jobs write a file, by `fileKey`, as the code says. A job that waits for the file waits for them. */
export function planOf(jobs: readonly PlannedJob[], writers: ReadonlyMap<string, readonly string[]> = new Map()): JobPlan {
  const count = jobs.length;
  const find = jobFinder(jobs.map((job) => job.name));
  const unknownJobs = jobs.map((): string[] => []);
  const unknownFiles = jobs.map((): string[] => []);
  const waits: Array<Map<number, string[] | null>> = jobs.map((job, at) => {
    const own = new Map<number, string[] | null>();
    for (const name of job.waitsForJobs) {
      const found = find(name);
      if (found === null) unknownJobs[at]!.push(name);
      else own.set(found, null);
    }
    for (const file of job.waitsForFiles) {
      const by = (writers.get(fileKey(file)) ?? []).map(find).filter((job): job is number => job !== null && job !== at);
      if (by.length === 0) unknownFiles[at]!.push(file);
      for (const job of by) {
        const files = own.get(job);
        if (files !== null) own.set(job, [...(files ?? []), file]);
      }
    }
    return own;
  });
  const before = waits.map((own) => [...own.keys()]);
  const after = jobs.map((): number[] => []);
  before.forEach((all, at) => all.forEach((job) => after[job]!.push(at)));

  const group = groupsOf(count, before);
  const members = Map.groupBy(jobs.keys(), (at) => group[at]!);
  const inCircle = jobs.map((_, at) => members.get(group[at]!)!.length > 1 || before[at]!.includes(at));
  // every job of a circle is named, so that nobody looks for one of them in vain
  const circles = [...members.values()].flatMap((all) => {
    const ways: number[][] = [];
    for (const at of inCircle[all[0]!] ? all.sort((a, b) => a - b) : []) {
      if (!ways.some((way) => way.includes(at))) ways.push(wayRound(at, before, (job) => group[job] === group[at]));
    }
    return ways;
  });

  // the groups are numbered in an order in which nothing comes before what it waits for; inside a circle the file decides
  const sorted = [...jobs.keys()].sort((a, b) => group[a]! - group[b]! || a - b);
  const waitsFor = (at: number) => before[at]!.filter((job) => group[job] !== group[at]);

  const chainOf = new Array<number>(count).fill(-1);
  const parts: number[][] = [];
  for (let at = 0; at < count; at++) {
    if (chainOf[at] !== -1) continue;
    const part = [at];
    chainOf[at] = parts.length;
    for (let i = 0; i < part.length; i++) {
      for (const job of [...before[part[i]!]!, ...after[part[i]!]!]) {
        if (chainOf[job] !== -1) continue;
        chainOf[job] = parts.length;
        part.push(job);
      }
    }
    parts.push(part);
  }

  const firstStart = jobs.map((job) => (job.starts.length > 0 ? clockOf(job.starts[0]!) : null));
  const origin = parts.map((part) => dayBegins(part.map((at) => firstStart[at]!).filter((time) => time !== null)));
  const begins = new Array<number>(count).fill(0);
  const ends = new Array<number>(count).fill(0);
  const free = new Map<number, number>();
  const best = jobs.map((): { minutes: number; jobs: number; from: number | null } => ({ minutes: 0, jobs: 0, from: null }));
  for (const at of sorted) {
    const start = firstStart[at] ?? null;
    const from = origin[chainOf[at]!] ?? null;
    // the jobs of a circle come after everything that one of them waits for outside of it
    if (!free.has(group[at]!)) free.set(group[at]!, members.get(group[at]!)!.flatMap(waitsFor).reduce((latest, job) => Math.max(latest, ends[job]!), 0));
    begins[at] = Math.max(free.get(group[at]!)!, start === null || from === null ? 0 : (start - from + DAY) % DAY);
    ends[at] = begins[at]! + (jobs[at]!.minutes ?? 0);
    let longest: number | null = null;
    for (const job of waitsFor(at)) {
      if (longest === null || best[job]!.minutes > best[longest]!.minutes || (best[job]!.minutes === best[longest]!.minutes && best[job]!.jobs > best[longest]!.jobs)) longest = job;
    }
    best[at] = { minutes: (longest === null ? 0 : best[longest]!.minutes) + (jobs[at]!.minutes ?? 0), jobs: (longest === null ? 0 : best[longest]!.jobs) + 1, from: longest };
  }

  const rank = new Map(sorted.map((at, i) => [at, i]));
  const inOrder = (a: number, b: number) => begins[a]! - begins[b]! || rank.get(a)! - rank.get(b)!;
  const isAlone = (part: readonly number[]) => part.length === 1 && !inCircle[part[0]!];
  const large = parts.filter((part) => !isAlone(part)).sort((a, b) => b.length - a.length || Math.min(...a) - Math.min(...b));
  large.forEach((part) => part.sort(inOrder));
  // a job without a time comes after those that have one
  const alone = parts.filter(isAlone).map((part) => part[0]!);
  const night = dayBegins(firstStart.filter((time) => time !== null));
  const inNight = (at: number) => (firstStart[at] === null ? DAY : (firstStart[at]! - (night ?? 0) + DAY) % DAY);
  alone.sort((a, b) => inNight(a) - inNight(b) || a - b);

  const order = [...large.flat(), ...alone];
  const placeOf = new Map(order.map((at, i) => [at, i]));
  const numberOf = new Map(large.flatMap((part, i) => part.map((at) => [at, i + 1] as const)));
  return {
    jobs: order.map((at, i): JobInPlan => {
      const job = jobs[at]!;
      const from = origin[chainOf[at]!] ?? null;
      const latest = job.latestEnd === null ? null : clockOf(job.latestEnd);
      return {
        ...job,
        place: i + 1,
        chain: numberOf.get(at) ?? null,
        inCircle: inCircle[at]!,
        unknownJobs: unknownJobs[at]!,
        unknownFiles: unknownFiles[at]!,
        begins: begins[at]!,
        ends: ends[at]!,
        // at the minute in which the batch begins: a day later
        due: latest === null || from === null ? null : (latest - from + DAY) % DAY || DAY,
      };
    }),
    edges: order.flatMap((at, i) => [...waits[at]!].map(([job, files]): JobEdge => ({ before: placeOf.get(job)!, after: i, files })).sort((a, b) => a.before - b.before)),
    chains: large.map((part, i): JobChain => {
      const last = part.reduce((a, b) => (best[b]!.minutes > best[a]!.minutes || (best[b]!.minutes === best[a]!.minutes && best[b]!.jobs > best[a]!.jobs) ? b : a));
      const way: number[] = [];
      for (let at: number | null = last; at !== null; at = best[at]!.from) way.unshift(at);
      const known = way.filter((at) => jobs[at]!.minutes !== null).length;
      const from = origin[chainOf[part[0]!]!] ?? null;
      return {
        number: i + 1,
        jobs: part.map((at) => jobs[at]!.name),
        begins: from === null ? null : clockCell(from),
        longest: { jobs: way.map((at) => jobs[at]!.name), minutes: known === 0 ? null : best[last]!.minutes, unknown: way.length - known },
      };
    }),
    circles: circles.map((way) => way.map((at) => jobs[at]!.name)),
  };
}

/** The jobs that end after their latest end even when each takes no longer than usual. `minutes`: by how much. */
export const lateJobs = (plan: JobPlan): Array<{ job: JobInPlan; minutes: number }> =>
  plan.jobs.flatMap((job) => (job.due !== null && job.ends > job.due ? [{ job, minutes: job.ends - job.due }] : []));

/** When a job of this chain ends by the usual durations, as a clock says it; null when no job of the chain has a time. */
export const clockIn = (chain: Pick<JobChain, 'begins'> | undefined, minutes: number): string | null => (chain?.begins ? clockCell(clockOf(chain.begins)! + minutes) : null);
