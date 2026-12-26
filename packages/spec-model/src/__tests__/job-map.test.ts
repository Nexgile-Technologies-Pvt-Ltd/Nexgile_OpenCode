import { describe, expect, test } from 'bun:test';
import { DIAGRAM_JOBS, JOB_MAP_SECTIONS, jobMapMarkdown, withNewJobMap, type JobMapInput } from '../job-map.ts';
import type { PlannedJob } from '../job-plan.ts';
import { NIGHT, nightCode, nightWith, plannedNight, type NightJob } from './night-batch.ts';

const job = (name: string, of: Partial<PlannedJob> = {}): PlannedJob => ({ name, starts: [], waitsForJobs: [], waitsForFiles: [], calendar: '', minutes: null, latestEnd: null, owner: '', runs: '', group: '', remarks: '', ...of });
const input = (night: readonly NightJob[] = NIGHT, code = nightCode(night)): JobMapInput => ({
  title: 'Night batch', plan: { name: 'Night plan', system: 'Control-M', takenOn: '2026-12-22' }, jobs: plannedNight(night), code: { jobs: code, found: [], repository: 'acme/night', commit: 'abcdef1234567890' },
});

/** The tables of the jobs, as somebody reads them. */
function tablesOf(markdown: string): Array<Record<string, string>> {
  const out: Array<Record<string, string>> = [];
  let head: string[] | null = null;
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('| ')) {
      head = null;
      continue;
    }
    const cells = line.slice(2, -2).split(/(?<!\\) \| /).map((cell) => cell.trim());
    if (!head) head = cells;
    else if (!/^---/.test(cells[0]!)) out.push(Object.fromEntries(head.map((name, i) => [name, cells[i]!])));
  }
  return out;
}
const names = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);

describe('the map of a night of 60 jobs', () => {
  const markdown = jobMapMarkdown(input());
  const rows = tablesOf(markdown).filter((row) => 'No.' in row);

  test('order and waits in the document are those of the plan', () => {
    expect(rows).toHaveLength(60);
    expect(rows.map((row) => Number(row['No.']))).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    const place = new Map(rows.map((row) => [names(row.Job!)[0]!, Number(row['No.'])]));
    expect([...place.keys()].sort()).toEqual(NIGHT.map((j) => j.name).sort());
    for (const j of NIGHT) {
      const row = rows[place.get(j.name)! - 1]!;
      expect([j.name, row.Starts, names(row['Waits for jobs']!), names(row['Waits for files']!), row.Calendar, row['Latest end'], row.Owner]).toEqual([j.name, j.starts.join(', '), j.waitsForJobs, j.waitsForFiles, j.calendar, j.latestEnd ?? '', j.owner]);
      for (const before of j.waitsForJobs) expect(place.get(before)!).toBeLessThan(place.get(j.name)!);
    }
  });

  test('each chain has a diagram with its jobs and their waits', () => {
    const diagrams = [...markdown.matchAll(/```mermaid\nflowchart TD\n([\s\S]*?)\n```/g)].map((m) => m[1]!.split('\n').map((line) => line.trim()));
    expect(diagrams.map((lines) => lines.filter((line) => line.includes('["')).length)).toEqual([25, 18, 12]);
    const all = diagrams.flat();
    const byId = new Map(all.flatMap((line) => [...line.matchAll(/^(j\d+)\["(.*)"\]$/g)].map((m) => [m[1]!, m[2]!] as const)));
    const drawn = all.flatMap((line) => [...line.matchAll(/^(j\d+) (?:-- "(.*)" )?--> (j\d+)$/g)].map((m) => `${byId.get(m[1]!)} > ${byId.get(m[3]!)}${m[2] ? ` by ${m[2]}` : ''}`));
    expect(drawn.sort()).toEqual(NIGHT.flatMap((j) => [...j.waitsForJobs.map((b) => `${b} > ${j.name}`), ...j.waitsForFiles.map((f) => `BILMRG > ${j.name} by ${f}`)]).sort());
  });

  test('it says the longest way, the latest ends and that nothing was found', () => {
    expect(markdown).toContain('- 60 jobs: 55 in 3 chains, 5 on their own.\n- The first job starts at 20:00.\n- The longest way takes 3 h 38 min: `PAYTIM`, `PAYCALC`, `PAYTAX`, `PAYNET`, `PAYSLP`, `PAYMAI`, `PAYEND`.');
    expect(markdown).toContain('## To look at\n\nNothing was found: no circle, no missing wait, and no job that ends too late.');
    const ends = tablesOf(markdown).filter((row) => 'Room' in row);
    expect(ends.map((row) => Object.values(row))).toEqual([
      ['`BILEND`', '06:00', '00:41', '5 h 19 min'], ['`STK180`', '05:00', '03:06', '1 h 54 min'], ['`PAYCALC`', '01:00', '23:00', '2 h'],
      ['`PAYBNK`', '04:00', '23:45', '4 h 15 min'], ['`PAYEND`', '06:00', '00:48', '5 h 12 min'], ['`BKPDB`', '05:30', '03:55', '1 h 35 min'],
    ]);
  });
});

describe('what the document says of a plan that is not right', () => {
  test('a script whose name two folders have is not said to be one of them', () => {
    const jobs = [job('BACKUP', { runs: 'backup.sh' }), job('EXPORT', { runs: 'export.sh' })];
    const found = [{ name: 'backup.sh', file: 'db/backup.sh', line: 1, also: ['files/backup.sh'] }, { name: 'export.sh', file: 'db/export.sh', line: 1 }];
    const codeOf = (language?: 'de') => tablesOf(jobMapMarkdown({ ...input(), jobs, code: { jobs: [], found, repository: 'acme/night', commit: null } }, language)).filter((row) => 'Code' in row).map((row) => row.Code);
    expect(codeOf()).toEqual(['`db/backup.sh` or `files/backup.sh`', '`db/export.sh`']);
    expect(codeOf('de')).toEqual(['`db/backup.sh` oder `files/backup.sh`', '`db/export.sh`']);
  });

  test('each kind of finding has its heading, and the diagram shows where a wait is missing', () => {
    const night = nightWith({
      PAYTAX: { waitsForJobs: ['PAYEXT'] },
      STK050: { waitsForJobs: ['STK040', 'STK080'] },
      BILPRT: { minutes: 600 },
      PAYRPT: { waitsForJobs: ['PAYGLX', 'PAYGONE'] },
      CLNLOG: { waitsForFiles: ['PROD.FROM.BANK'] },
      STATS: { runs: 'STATNEW' },
    });
    const code = [...nightCode(night).filter((j) => j.name !== 'STATNEW'), { name: 'OLDJOB', file: 'jobs/OLDJOB.jcl', line: 1, reads: [], writes: [], programs: [{ name: 'OLDPGM', file: null, line: 2 }] }];
    const markdown = jobMapMarkdown(input(night, code));
    const look = markdown.slice(markdown.indexOf('## To look at'), markdown.indexOf('## Chains'));
    expect(look.split('\n').filter((line) => line !== '')).toEqual([
      '## To look at',
      '### Circles',
      '- `STK050` waits for `STK080`, `STK080` waits for `STK070`, `STK070` waits for `STK060`, `STK060` waits for `STK050`: none of them can start first.',
      '### Files that need an order',
      '- `PAYTAX` reads what `PAYCALC` writes, and nothing makes it wait: `PROD.PAY.LEDGER`.',
      '### Too late by the usual durations',
      '- `BILEND` ends at 09:41 at the earliest, 3 h 41 min after its latest end at 06:00.',
      '### Waits for jobs that the plan does not have',
      '- `PAYRPT` waits for `PAYGONE`.',
      '### Waits for files that no job here writes',
      '- `CLNLOG` waits for `PROD.FROM.BANK`.',
      '### Jobs without a program in the code',
      '- `STATS`: the code has no `STATNEW`.',
      '### Jobs of the code that the plan does not have',
      '- `OLDJOB` (`jobs/OLDJOB.jcl:1`), which runs `OLDPGM`.',
    ]);
    const place = (name: string) => new RegExp(`(j\\d+)\\["${name}"\\]`).exec(markdown)![1];
    expect(markdown).toContain(`  ${place('PAYCALC')} -. "?" .-> ${place('PAYTAX')}\n`);
    expect(markdown).toContain('Some of its jobs wait for each other in a circle: the plan gives them no order.');
    expect(markdown).toContain('`PAYGONE` (not in the plan)');
  });

  test('without the code it says what it does not know, and guesses nothing', () => {
    const markdown = jobMapMarkdown({ ...input(), code: null });
    expect(markdown).toContain('The code was not asked: what the jobs read and write is not known here, nor whether a wait is missing.');
    for (const none of ['Files that need an order', 'no job here writes', 'without a program', '| Code |', '| Files |']) expect(markdown).not.toContain(none);
  });
});

describe('how it is written', () => {
  test('one job that waits for itself is a chain by its name, in each language', () => {
    const self = (language?: 'en' | 'de' | 'fr') => jobMapMarkdown({ title: 'T', plan: { name: 'P', system: null, takenOn: '2026-12-22' }, jobs: [job('LOOP', { waitsForJobs: ['LOOP'] })], code: null }, language);
    expect(self()).toContain('### Chain 1: `LOOP`\n');
    expect(self('de')).toContain('### Kette 1: `LOOP`\n');
    expect(self('fr')).toContain('### Chaîne 1 : `LOOP`\n');
  });

  test('a chain of more than 40 jobs is written in parts of at most 40', () => {
    const line = Array.from({ length: 95 }, (_, i) => job(`J${i}`, { waitsForJobs: i === 0 ? [] : [`J${i - 1}`] }));
    const markdown = jobMapMarkdown({ title: 'T', plan: { name: 'P', system: null, takenOn: '2026-12-22' }, jobs: line, code: null });
    const jobs = [...markdown.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]!.match(/\["/g)!.length);
    expect(jobs).toEqual([40, 40, 15]);
    expect(Math.max(...jobs)).toBeLessThanOrEqual(DIAGRAM_JOBS);
    expect(markdown.match(/^#### Part \d of 3$/gm)).toHaveLength(3);
    // a wait across two parts stands in the table
    expect(markdown).toContain('| 41 | `J40` |  | `J39` |');
  });

  test('words of the plan stay words: no table, tag, link or diagram is broken by them', () => {
    const jobs = [job('A|B`"]; x --> y', { minutes: 5, owner: '[x](javascript:alert(1)) <img src=x onerror=alert(1)>', remarks: 'a | b\nc *d* \\' }), job('C', { waitsForJobs: ['A|B`"]; x --> y'] })];
    const markdown = jobMapMarkdown({ title: '<script>alert(1)</script> | *T*', plan: { name: 'P](http://evil.test)', system: '`x`', takenOn: '2026-12-22' }, jobs, code: null });
    expect(markdown.split('\n')[0]).toBe('# \\<script\\>alert(1)\\</script\\> \\| \\*T\\*');
    expect(markdown).toContain('P\\](http://evil.test) (\\`x\\`)');
    const [row] = tablesOf(markdown);
    expect(row).toMatchObject({ Job: '`A\\|B\'"]; x --> y`', Owner: '\\[x\\](javascript:alert(1)) \\<img src=x onerror=alert(1)\\>', Remarks: 'a \\| b c \\*d\\* \\\\' });
    expect(markdown).toContain('  j1["A|B#96;#34;]#59; x --#62; y"]');
  });

  test('in German and French, with the same jobs in the same order', () => {
    const jobsOf = (markdown: string) => tablesOf(markdown).map((row) => Object.values(row).slice(0, 5)).slice(0, 60);
    const english = jobsOf(jobMapMarkdown(input()));
    for (const language of ['de', 'fr'] as const) expect(jobsOf(jobMapMarkdown(input(), language))).toEqual(english);
    expect(jobMapMarkdown(input(), 'de')).toContain('Erstellt aus dem Plan Night plan (Control-M), exportiert am 22. Dezember 2026, und aus dem Code von `acme/night` (`abcdef1`).');
    expect(jobMapMarkdown(input(), 'fr')).toContain('exporté le 22 décembre 2026');
    expect(JOB_MAP_SECTIONS.size).toBe(15);
  });
});

describe('the document after a new import', () => {
  const was = jobMapMarkdown(input());
  const now = jobMapMarkdown(input(nightWith({ PAYBNK: { minutes: 9 } })));

  test('nothing new changes nothing', () => {
    expect(withNewJobMap(was, was)).toBe(was);
    expect(withNewJobMap(was, now)).toBe(now);
  });

  test('what people wrote stays: a text at the head, sections of their own, and the title', () => {
    const own = was
      .replace('# Night batch\n', '# Our night\n\nCall the operators first.\n')
      .replace('## Chains\n', '## Whom to call\n\nThe team lead.\n\n```sh\n## no heading\n```\n\n## Chains\n')
      .concat('\n## History\n\nMoved from the old scheduler.\n');
    const next = withNewJobMap(own, now);
    expect(next).toBe(own.replace(/^\| (\d+) \| `PAYBNK`.*$/m, (line) => line.replace('8 min', '9 min')).replace('| `PAYBNK` | 04:00 | 23:45 | 4 h 15 min |', '| `PAYBNK` | 04:00 | 23:46 | 4 h 14 min |'));
  });

  test('a section that is new, one that is gone, and one that somebody deleted', () => {
    const noAlone = nightWith({ CLNTMP: null, CLNLOG: null, BKPDB: null, STATS: null, HEALTH: null });
    const without = withNewJobMap(`${was}\n## Ours\n\nStays.\n`, jobMapMarkdown(input(noAlone)));
    expect(without).not.toContain('## Jobs on their own');
    expect(without.endsWith('## Ours\n\nStays.\n')).toBe(true);
    expect(withNewJobMap(without, was).match(/^## .*$/gm)).toEqual(['## At a glance', '## To look at', '## Chains', '## Jobs on their own', '## Latest ends', '## Ours']);
    expect(withNewJobMap('', was)).toBe(was);
  });

  test('a document in another language is written in the new one, its own sections in their places', () => {
    const german = jobMapMarkdown(input(), 'de');
    expect(withNewJobMap(german, was)).toBe(was);
  });
});
