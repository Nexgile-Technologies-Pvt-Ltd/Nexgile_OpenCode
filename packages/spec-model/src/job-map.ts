/**
 * DBR-6: the map of a batch as a system design document (docs/specs/batch-jobs.md): what to look at, each chain of jobs with
 * a diagram and a table in the order of the plan, the longest way, and the latest ends. Written from what `job-plan.ts` and
 * `job-plan-code.ts` say, in the language of the project's documents. Pure and browser-safe.
 *
 * A chain of more than {@link DIAGRAM_JOBS} jobs is written in parts, so that a diagram can be read and a suggestion that
 * brings the document up to date stays small.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { clockIn, lateJobs, minutesCell, planOf, RUNS_NOTHING, type JobChain, type JobInPlan, type JobPlan, type PlannedJob } from './job-plan.ts';
import { compareWithCode, type FileFinding, type JobCode, type JobComparison } from './job-plan-code.ts';

/** Jobs in one diagram. */
export const DIAGRAM_JOBS = 40;
/** Lines of one list of what to look at. */
const LISTED = 100;

export interface JobMapInput {
  /** The document's title, on its first line. */
  title: string;
  plan: { name: string; system: string | null; takenOn: string };
  jobs: readonly PlannedJob[];
  /** Null: the plan alone. */
  code: (JobCode & { repository: string; commit: string | null }) | null;
}

interface Words {
  locale: string;
  source: (plan: string, day: string, code: string | null) => string;
  noCode: string;
  own: string;
  glance: string;
  counts: (jobs: number, inChains: number, chains: number, alone: number) => string;
  starts: (clock: string) => string;
  longest: (way: string, minutes: string | null, unknown: number, jobs: number) => string;
  hours: (minutes: number) => string;
  look: string;
  nothing: string;
  circles: string;
  circle: (way: string[]) => string;
  missing: string;
  finding: Record<FileFinding['what'], (job: string, other: string, files: string) => string>;
  late: string;
  lateJob: (job: string, usual: string, latest: string, minutes: string) => string;
  unknownJobs: string;
  unknownJob: (job: string, names: string) => string;
  unknownFiles: string;
  unknownFile: (job: string, names: string) => string;
  notInCode: string;
  notInCodeJob: (job: string, runs: string | null) => string;
  noProgram: (job: string, program: string, at: string) => string;
  notInPlan: string;
  notInPlanJob: (job: string, at: string, programs: string) => string;
  more: (n: number) => string;
  chains: string;
  /** `last` is null for one job that waits for itself. */
  chain: (n: number, first: string, last: string | null) => string;
  part: (n: number, of: number) => string;
  chainFacts: (jobs: number, begins: string | null) => string;
  chainCircle: string;
  alone: string;
  aloneText: string;
  ends: string;
  place: string;
  job: string;
  begin: string;
  waitsForJobs: string;
  waitsForFiles: string;
  calendar: string;
  duration: string;
  latestEnd: string;
  owner: string;
  runs: string;
  code: string;
  /** Files that a name may mean: the plan does not say which one. */
  oneOf: (files: readonly string[]) => string;
  files: string;
  reads: (files: string) => string;
  writes: (files: string) => string;
  remarks: string;
  usualEnd: string;
  room: string;
  notKnown: string;
  notInPlanMark: (name: string) => string;
}

const s = (n: number) => (n === 1 ? '' : 's');
const time = (minutes: number, hour: string, minute: string): string => {
  const whole = Math.round(minutes);
  if (minutes < 60) return `${minutesCell(minutes)} ${minute}`;
  return `${Math.floor(whole / 60)} ${hour}${whole % 60 === 0 ? '' : ` ${whole % 60} ${minute}`}`;
};

const WORDS: Record<SpecLanguage, Words> = {
  en: {
    locale: 'en-GB',
    source: (plan, day, code) => `Made from the plan ${plan}, exported on ${day}${code ? `, and from the code of ${code}` : ''}. The order and the times come from the plan${code ? ', the files and the programs from the code' : ''}.`,
    noCode: 'The code was not asked: what the jobs read and write is not known here, nor whether a wait is missing.',
    own: 'After a new import of the plan, changes to these sections come as suggestions. What you add under headings of your own is not touched.',
    glance: 'At a glance',
    counts: (jobs, inChains, chains, alone) => `${jobs} job${s(jobs)}: ${inChains} in ${chains} chain${s(chains)}, ${alone} on ${alone === 1 ? 'its' : 'their'} own.`,
    starts: (clock) => `The first job starts at ${clock}.`,
    longest: (way, minutes, unknown, jobs) =>
      minutes === null ? `The longest way, by the number of jobs: ${way}. None of its jobs has a usual duration.` : `The longest way takes ${minutes}: ${way}.${unknown > 0 ? ` ${unknown} of its ${jobs} jobs ${unknown === 1 ? 'has' : 'have'} no usual duration and count${unknown === 1 ? 's' : ''} as 0.` : ''}`,
    hours: (m) => time(m, 'h', 'min'),
    look: 'To look at',
    nothing: 'Nothing was found: no circle, no missing wait, and no job that ends too late.',
    circles: 'Circles',
    circle: (way) => (way.length === 1 ? `${way[0]} waits for itself, so it can never start.` : `${way.map((job, i) => `${job} waits for ${way[(i + 1) % way.length]}`).join(', ')}: none of them can start first.`),
    missing: 'Files that need an order',
    finding: {
      missing: (job, other, files) => `${job} reads what ${other} writes, and nothing makes it wait: ${files}.`,
      both: (job, other, files) => `${job} and ${other} both change ${files}, and nothing says which one goes first.`,
      earlier: (job, other, files) => `${job} reads ${files} and runs before ${other}, which writes it: it sees what the run before wrote.`,
    },
    late: 'Too late by the usual durations',
    lateJob: (job, usual, latest, minutes) => `${job} ends at ${usual} at the earliest, ${minutes} after its latest end at ${latest}.`,
    unknownJobs: 'Waits for jobs that the plan does not have',
    unknownJob: (job, names) => `${job} waits for ${names}.`,
    unknownFiles: 'Waits for files that no job here writes',
    unknownFile: (job, names) => `${job} waits for ${names}.`,
    notInCode: 'Jobs without a program in the code',
    notInCodeJob: (job, runs) => (runs ? `${job}: the code has no ${runs}.` : `${job}: the code has nothing of this name.`),
    noProgram: (job, program, at) => `${job} runs ${program}, and the code has no such program (${at}).`,
    notInPlan: 'Jobs of the code that the plan does not have',
    notInPlanJob: (job, at, programs) => `${job} (${at})${programs ? `, which runs ${programs}` : ''}.`,
    more: (n) => `${n} more.`,
    chains: 'Chains',
    chain: (n, first, last) => `Chain ${n}: ${first}${last === null ? '' : ` to ${last}`}`,
    part: (n, of) => `Part ${n} of ${of}`,
    chainFacts: (jobs, begins) => `${jobs} job${s(jobs)}${begins ? `, from ${begins}` : ''}.`,
    chainCircle: 'Some of its jobs wait for each other in a circle: the plan gives them no order.',
    alone: 'Jobs on their own',
    aloneText: 'They wait for no job of this plan, and no job waits for them.',
    ends: 'Latest ends',
    place: 'No.',
    job: 'Job',
    begin: 'Starts',
    waitsForJobs: 'Waits for jobs',
    waitsForFiles: 'Waits for files',
    calendar: 'Calendar',
    duration: 'Usual duration',
    latestEnd: 'Latest end',
    owner: 'Owner',
    runs: 'Runs',
    code: 'Code',
    oneOf: (files) => files.join(' or '),
    files: 'Files',
    reads: (f) => `reads ${f}`,
    writes: (f) => `writes ${f}`,
    remarks: 'Remarks',
    usualEnd: 'Usual end, at the earliest',
    room: 'Room',
    notKnown: 'not known',
    notInPlanMark: (name) => `${name} (not in the plan)`,
  },
  de: {
    locale: 'de-DE',
    source: (plan, day, code) => `Erstellt aus dem Plan ${plan}, exportiert am ${day}${code ? `, und aus dem Code von ${code}` : ''}. Die Reihenfolge und die Zeiten stammen aus dem Plan${code ? ', die Dateien und die Programme aus dem Code' : ''}.`,
    noCode: 'Der Code wurde nicht befragt: Was die Jobs lesen und schreiben, ist hier nicht bekannt, und auch nicht, ob ein Warten fehlt.',
    own: 'Nach einem neuen Import des Plans kommen Änderungen an diesen Abschnitten als Vorschläge. Was Sie unter eigenen Überschriften ergänzen, bleibt unberührt.',
    glance: 'Auf einen Blick',
    counts: (jobs, inChains, chains, alone) => `${jobs} Job${s(jobs)}: ${inChains} in ${chains} Kette${chains === 1 ? '' : 'n'}, ${alone} für sich allein.`,
    starts: (clock) => `Der erste Job startet um ${clock}.`,
    longest: (way, minutes, unknown, jobs) =>
      minutes === null ? `Der längste Weg nach der Zahl der Jobs: ${way}. Keiner seiner Jobs hat eine übliche Dauer.` : `Der längste Weg dauert ${minutes}: ${way}.${unknown > 0 ? ` ${unknown} seiner ${jobs} Jobs ${unknown === 1 ? 'hat' : 'haben'} keine übliche Dauer und ${unknown === 1 ? 'zählt' : 'zählen'} als 0.` : ''}`,
    hours: (m) => time(m, 'h', 'min'),
    look: 'Zu prüfen',
    nothing: 'Es wurde nichts gefunden: kein Kreis, kein fehlendes Warten und kein Job, der zu spät endet.',
    circles: 'Kreise',
    circle: (way) => (way.length === 1 ? `${way[0]} wartet auf sich selbst und kann deshalb nie starten.` : `${way.map((job, i) => `${job} wartet auf ${way[(i + 1) % way.length]}`).join(', ')}: Keiner von ihnen kann als Erster starten.`),
    missing: 'Dateien, die eine Reihenfolge brauchen',
    finding: {
      missing: (job, other, files) => `${job} liest, was ${other} schreibt, und nichts lässt ihn warten: ${files}.`,
      both: (job, other, files) => `${job} und ${other} ändern beide ${files}, und nichts sagt, wer zuerst läuft.`,
      earlier: (job, other, files) => `${job} liest ${files} und läuft vor ${other}, der sie schreibt: Er sieht, was der Lauf davor geschrieben hat.`,
    },
    late: 'Zu spät nach den üblichen Dauern',
    lateJob: (job, usual, latest, minutes) => `${job} endet frühestens um ${usual}, ${minutes} nach seinem spätesten Ende um ${latest}.`,
    unknownJobs: 'Warten auf Jobs, die der Plan nicht hat',
    unknownJob: (job, names) => `${job} wartet auf ${names}.`,
    unknownFiles: 'Warten auf Dateien, die hier kein Job schreibt',
    unknownFile: (job, names) => `${job} wartet auf ${names}.`,
    notInCode: 'Jobs ohne Programm im Code',
    notInCodeJob: (job, runs) => (runs ? `${job}: Der Code hat kein ${runs}.` : `${job}: Der Code hat nichts mit diesem Namen.`),
    noProgram: (job, program, at) => `${job} startet ${program}, und der Code hat kein solches Programm (${at}).`,
    notInPlan: 'Jobs im Code, die der Plan nicht hat',
    notInPlanJob: (job, at, programs) => `${job} (${at})${programs ? `, startet ${programs}` : ''}.`,
    more: (n) => `${n} weitere.`,
    chains: 'Ketten',
    chain: (n, first, last) => `Kette ${n}: ${first}${last === null ? '' : ` bis ${last}`}`,
    part: (n, of) => `Teil ${n} von ${of}`,
    chainFacts: (jobs, begins) => `${jobs} Job${s(jobs)}${begins ? `, ab ${begins}` : ''}.`,
    chainCircle: 'Einige ihrer Jobs warten im Kreis aufeinander: Der Plan gibt ihnen keine Reihenfolge.',
    alone: 'Jobs für sich allein',
    aloneText: 'Sie warten auf keinen Job, und kein Job wartet auf sie.',
    ends: 'Späteste Enden',
    place: 'Nr.',
    job: 'Job',
    begin: 'Start',
    waitsForJobs: 'Wartet auf Jobs',
    waitsForFiles: 'Wartet auf Dateien',
    calendar: 'Kalender',
    duration: 'Übliche Dauer',
    latestEnd: 'Spätestes Ende',
    owner: 'Zuständig',
    runs: 'Startet',
    code: 'Code',
    oneOf: (files) => files.join(' oder '),
    files: 'Dateien',
    reads: (f) => `liest ${f}`,
    writes: (f) => `schreibt ${f}`,
    remarks: 'Bemerkungen',
    usualEnd: 'Übliches Ende, frühestens',
    room: 'Spielraum',
    notKnown: 'nicht bekannt',
    notInPlanMark: (name) => `${name} (nicht im Plan)`,
  },
  fr: {
    locale: 'fr-FR',
    source: (plan, day, code) => `Établi à partir du plan ${plan}, exporté le ${day}${code ? `, et du code de ${code}` : ''}. L'ordre et les heures viennent du plan${code ? ', les fichiers et les programmes du code' : ''}.`,
    noCode: "Le code n'a pas été interrogé : ce que les jobs lisent et écrivent n'est pas connu ici, ni s'il manque une attente.",
    own: 'Après un nouvel import du plan, les changements de ces sections arrivent sous forme de suggestions. Ce que vous ajoutez sous vos propres titres reste intact.',
    glance: "En un coup d'œil",
    counts: (jobs, inChains, chains, alone) => `${jobs} job${s(jobs)} : ${inChains} dans ${chains} chaîne${s(chains)}, ${alone} isolé${s(alone)}.`,
    starts: (clock) => `Le premier job démarre à ${clock}.`,
    longest: (way, minutes, unknown, jobs) =>
      minutes === null ? `Le chemin le plus long, en nombre de jobs : ${way}. Aucun de ses jobs n'a de durée habituelle.` : `Le chemin le plus long prend ${minutes} : ${way}.${unknown > 0 ? ` ${unknown} de ses ${jobs} jobs ${unknown === 1 ? "n'a" : "n'ont"} pas de durée habituelle et ${unknown === 1 ? 'compte' : 'comptent'} pour 0.` : ''}`,
    hours: (m) => time(m, 'h', 'min'),
    look: 'À vérifier',
    nothing: "Rien n'a été trouvé : pas de boucle, pas d'attente manquante, et aucun job qui finit trop tard.",
    circles: 'Boucles',
    circle: (way) => (way.length === 1 ? `${way[0]} s'attend lui-même et ne peut donc jamais démarrer.` : `${way.map((job, i) => `${job} attend ${way[(i + 1) % way.length]}`).join(', ')} : aucun d'eux ne peut démarrer le premier.`),
    missing: 'Fichiers qui demandent un ordre',
    finding: {
      missing: (job, other, files) => `${job} lit ce que ${other} écrit, et rien ne le fait attendre : ${files}.`,
      both: (job, other, files) => `${job} et ${other} modifient tous deux ${files}, et rien ne dit lequel passe en premier.`,
      earlier: (job, other, files) => `${job} lit ${files} et passe avant ${other}, qui l'écrit : il voit ce que l'exécution précédente a écrit.`,
    },
    late: 'Trop tard selon les durées habituelles',
    lateJob: (job, usual, latest, minutes) => `${job} finit au plus tôt à ${usual}, ${minutes} après sa fin au plus tard à ${latest}.`,
    unknownJobs: "Attentes de jobs que le plan n'a pas",
    unknownJob: (job, names) => `${job} attend ${names}.`,
    unknownFiles: "Attentes de fichiers qu'aucun job n'écrit ici",
    unknownFile: (job, names) => `${job} attend ${names}.`,
    notInCode: 'Jobs sans programme dans le code',
    notInCodeJob: (job, runs) => (runs ? `${job} : le code n'a pas de ${runs}.` : `${job} : le code n'a rien de ce nom.`),
    noProgram: (job, program, at) => `${job} lance ${program}, et le code n'a pas ce programme (${at}).`,
    notInPlan: "Jobs du code que le plan n'a pas",
    notInPlanJob: (job, at, programs) => `${job} (${at})${programs ? `, qui lance ${programs}` : ''}.`,
    more: (n) => `${n} de plus.`,
    chains: 'Chaînes',
    chain: (n, first, last) => last === null ? `Chaîne ${n} : ${first}` : `Chaîne ${n} : de ${first} à ${last}`,
    part: (n, of) => `Partie ${n} sur ${of}`,
    chainFacts: (jobs, begins) => `${jobs} job${s(jobs)}${begins ? `, à partir de ${begins}` : ''}.`,
    chainCircle: "Certains de ses jobs s'attendent en boucle : le plan ne leur donne pas d'ordre.",
    alone: 'Jobs isolés',
    aloneText: "Ils n'attendent aucun job, et aucun job ne les attend.",
    ends: 'Fins au plus tard',
    place: 'N°',
    job: 'Job',
    begin: 'Départ',
    waitsForJobs: 'Attend les jobs',
    waitsForFiles: 'Attend les fichiers',
    calendar: 'Calendrier',
    duration: 'Durée habituelle',
    latestEnd: 'Fin au plus tard',
    owner: 'Responsable',
    runs: 'Lance',
    code: 'Code',
    oneOf: (files) => files.join(' ou '),
    files: 'Fichiers',
    reads: (f) => `lit ${f}`,
    writes: (f) => `écrit ${f}`,
    remarks: 'Remarques',
    usualEnd: 'Fin habituelle, au plus tôt',
    room: 'Marge',
    notKnown: 'inconnu',
    notInPlanMark: (name) => `${name} (absent du plan)`,
  },
};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
/** Words of the plan in Markdown: they stay words, whatever they look like. */
const asText = (text: string): string => oneLine(text).replace(/[\\`*_[\]<>~|]/g, (c) => `\\${c}`);
/** A name as the plan or the code writes it. Inside of code nothing can be escaped, so a backtick becomes a quote. */
const asCode = (name: string): string => `\`${oneLine(name).replace(/`/g, "'")}\``;
/** A cell of a table ends at a bar, also inside of code. */
const inCell = (markdown: string): string => markdown.replace(/(?<!\\)\|/g, '\\|');
const asLabel = (name: string): string => oneLine(name).replace(/["#;<>&`]/g, (c) => `#${c.charCodeAt(0)};`);

const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
const table = (head: readonly string[], rows: ReadonlyArray<readonly string[]>) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

/** What the document says, before it is put into words: the page shows the same. */
export interface JobMap {
  plan: JobPlan;
  comparison: JobComparison | null;
}

export function jobMapOf(jobs: readonly PlannedJob[], code: JobCode | null): JobMap {
  const comparison = code && compareWithCode(jobs, code);
  return { plan: comparison?.plan ?? planOf(jobs), comparison };
}

function diagram(plan: JobPlan, part: readonly JobInPlan[], missing: readonly FileFinding[]): string {
  const ids = new Map(part.map((job) => [job.place - 1, `j${job.place}`]));
  const byName = new Map(part.map((job) => [job.name, `j${job.place}`]));
  const lines = part.map((job) => `  j${job.place}["${asLabel(job.name)}"]`);
  for (const { before, after, files } of plan.edges) {
    const [from, to] = [ids.get(before), ids.get(after)];
    if (!from || !to) continue;
    lines.push(files === null ? `  ${from} --> ${to}` : `  ${from} -- "${asLabel(files.length === 1 ? files[0]! : `${files[0]} +${files.length - 1}`)}" --> ${to}`);
  }
  for (const { what, job, other } of missing) {
    const [from, to] = [byName.get(other), byName.get(job)];
    if (what === 'missing' && from && to) lines.push(`  ${from} -. "?" .-> ${to}`);
  }
  return ['```mermaid', 'flowchart TD', ...lines, '```'].join('\n');
}

/** The whole document, without its front matter. */
export function jobMapMarkdown(input: JobMapInput, language: SpecLanguage = 'en', { plan, comparison }: JobMap = jobMapOf(input.jobs, input.code)): string {
  const w = WORDS[language];
  const codes = (names: readonly string[]) => names.map(asCode).join(', ');
  const chainOf = (job: JobInPlan): JobChain | undefined => (job.chain === null ? undefined : plan.chains[job.chain - 1]);
  const day = new Intl.DateTimeFormat(w.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${input.plan.takenOn}T00:00:00Z`));
  const repository = input.code && `${asCode(input.code.repository)}${input.code.commit ? ` (${asCode(input.code.commit.slice(0, 7))})` : ''}`;
  const planName = `${asText(input.plan.name)}${input.plan.system ? ` (${asText(input.plan.system)})` : ''}`;

  // ── at a glance ──
  const longest = plan.chains.reduce<JobChain | null>((a, b) => (a === null || (b.longest.minutes ?? 0) > (a.longest.minutes ?? 0) ? b : a), null);
  const longestText = (chain: JobChain) => w.longest(codes(chain.longest.jobs), chain.longest.minutes === null ? null : w.hours(chain.longest.minutes), chain.longest.unknown, chain.longest.jobs.length);
  const inChains = plan.jobs.filter((job) => job.chain !== null).length;
  const firstTime = planOf(input.jobs.map((job) => ({ ...job, waitsForJobs: [], waitsForFiles: [] }))).jobs[0]?.starts[0];
  const glance = [w.counts(plan.jobs.length, inChains, plan.chains.length, plan.jobs.length - inChains), ...(firstTime ? [w.starts(firstTime)] : []), ...(longest && longest.longest.jobs.length > 1 ? [longestText(longest)] : [])];

  // ── to look at ──
  const late = lateJobs(plan).map(({ job, minutes }) => w.lateJob(asCode(job.name), clockIn(chainOf(job) ?? { begins: job.starts[0] ?? null }, job.ends)!, job.latestEnd!, w.hours(minutes)));
  const lists: Array<[heading: string, lines: string[]]> = [
    [w.circles, plan.circles.map((way) => w.circle(way.map(asCode)))],
    [w.missing, (comparison?.findings ?? []).map((f) => w.finding[f.what](asCode(f.job), asCode(f.other), codes(f.files)))],
    [w.late, late],
    [w.unknownJobs, plan.jobs.filter((job) => job.unknownJobs.length > 0).map((job) => w.unknownJob(asCode(job.name), codes(job.unknownJobs)))],
    // without the code nobody knows who writes a file
    [w.unknownFiles, comparison ? plan.jobs.filter((job) => job.unknownFiles.length > 0).map((job) => w.unknownFile(asCode(job.name), codes(job.unknownFiles))) : []],
    [
      w.notInCode,
      [
        ...(comparison?.notInCode ?? []).map((j) => w.notInCodeJob(asCode(j.job), j.runs === j.job ? null : asCode(j.runs))),
        ...(comparison?.noProgram ?? []).map((j) => w.noProgram(asCode(j.job), asCode(j.program), asCode(`${j.file}:${j.line}`))),
      ],
    ],
    [w.notInPlan, (comparison?.notInPlan ?? []).map((j) => w.notInPlanJob(asCode(j.job), asCode(`${j.file}:${j.line}`), codes(j.programs)))],
  ];
  const look = lists.flatMap(([heading, lines]) =>
    lines.length === 0 ? [] : [`### ${heading}`, [...lines.slice(0, LISTED), ...(lines.length > LISTED ? [w.more(lines.length - LISTED)] : [])].map((line) => `- ${line}`).join('\n')],
  );

  // ── the jobs ──
  const some = (has: (job: JobInPlan) => boolean) => plan.jobs.some(has);
  const placeOfFile = (job: JobInPlan) => comparison?.places.get(job.name);
  const filesOf = (job: JobInPlan) => {
    const files = comparison?.files.get(job.name);
    return files ? [...(files.reads.length > 0 ? [w.reads(codes(files.reads))] : []), ...(files.writes.length > 0 ? [w.writes(codes(files.writes))] : [])].join('; ') : '';
  };
  const columns: Array<[heading: string, isShown: boolean, cell: (job: JobInPlan) => string]> = [
    [w.place, true, (job) => String(job.place)],
    [w.job, true, (job) => asCode(job.name)],
    [w.begin, true, (job) => job.starts.join(', ')],
    [w.waitsForJobs, true, (job) => job.waitsForJobs.map((name) => (job.unknownJobs.includes(name) ? w.notInPlanMark(asCode(name)) : asCode(name))).join(', ')],
    [w.waitsForFiles, some((job) => job.waitsForFiles.length > 0), (job) => codes(job.waitsForFiles)],
    [w.calendar, some((job) => job.calendar !== ''), (job) => asText(job.calendar)],
    [w.duration, some((job) => job.minutes !== null), (job) => (job.minutes === null ? '' : w.hours(job.minutes))],
    [w.latestEnd, some((job) => job.latestEnd !== null), (job) => job.latestEnd ?? ''],
    [w.owner, some((job) => job.owner !== ''), (job) => asText(job.owner)],
    [w.runs, some((job) => job.runs !== '' && job.runs !== RUNS_NOTHING), (job) => (job.runs === '' || job.runs === RUNS_NOTHING ? '' : asCode(job.runs))],
    [w.code, (comparison?.places.size ?? 0) > 0, (job) => (placeOfFile(job) ? w.oneOf([placeOfFile(job)!.file, ...(placeOfFile(job)!.also ?? [])].map(asCode)) : '')],
    [w.files, some((job) => filesOf(job) !== ''), filesOf],
    [w.remarks, some((job) => job.remarks !== ''), (job) => asText(job.remarks)],
  ];
  const shown = columns.filter(([, isShown]) => isShown);
  const tableOf = (jobs: readonly JobInPlan[]) => table(shown.map(([heading]) => heading), jobs.map((job) => shown.map(([, , cell]) => inCell(cell(job)))));
  const partsOf = (jobs: readonly JobInPlan[]) => Array.from({ length: Math.ceil(jobs.length / DIAGRAM_JOBS) }, (_, i) => jobs.slice(i * DIAGRAM_JOBS, (i + 1) * DIAGRAM_JOBS));

  const chains = plan.chains.flatMap((chain) => {
    const jobs = plan.jobs.filter((job) => job.chain === chain.number);
    const parts = partsOf(jobs);
    return [
      `### ${w.chain(chain.number, asCode(chain.jobs[0]!), chain.jobs.length > 1 ? asCode(chain.jobs.at(-1)!) : null)}`,
      // round in a circle there is no way that ends
      [w.chainFacts(jobs.length, chain.begins), ...(jobs.some((job) => job.inCircle) ? [w.chainCircle] : []), ...(chain.longest.jobs.length > 1 ? [longestText(chain)] : [])].join(' '),
      ...parts.flatMap((part, i) => [...(parts.length > 1 ? [`#### ${w.part(i + 1, parts.length)}`] : []), diagram(plan, part, comparison?.findings ?? []), tableOf(part)]),
    ];
  });
  const alone = plan.jobs.filter((job) => job.chain === null);
  const withEnd = plan.jobs.filter((job) => job.latestEnd !== null);
  const ends = withEnd.map((job) => {
    const begins = chainOf(job) ?? { begins: job.starts[0] ?? null };
    // what has no duration tells nothing of when it ends
    const isKnown = job.due !== null && (job.minutes !== null || job.ends > 0);
    return [asCode(job.name), job.latestEnd!, isKnown ? clockIn(begins, job.ends)! : w.notKnown, isKnown ? (job.ends > job.due! ? `−${w.hours(job.ends - job.due!)}` : w.hours(job.due! - job.ends)) : ''].map(inCell);
  });

  const blocks = [
    `# ${asText(input.title)}`,
    [w.source(planName, day, repository), ...(input.code ? [] : [w.noCode]), w.own].join(' '),
    `## ${w.glance}`,
    glance.map((line) => `- ${line}`).join('\n'),
    `## ${w.look}`,
    ...(look.length > 0 ? look : [w.nothing]),
    ...(chains.length > 0 ? [`## ${w.chains}`, ...chains] : []),
    ...(alone.length > 0 ? [`## ${w.alone}`, w.aloneText, ...partsOf(alone).map(tableOf)] : []),
    ...(ends.length > 0 ? [`## ${w.ends}`, table([w.job, w.latestEnd, w.usualEnd, w.room], ends)] : []),
  ];
  return `${blocks.join('\n\n')}\n`;
}

/** The headings that the document's own sections have, in every language: what stands under another one is somebody's. */
export const JOB_MAP_SECTIONS: ReadonlySet<string> = new Set(Object.values(WORDS).flatMap((w) => [w.glance, w.look, w.chains, w.alone, w.ends]));

/**
 * The document as it stands, with what the plan and the code say now in the place of its own sections. Sections of other
 * headings stay where they are, below the one they stood under.
 */
export function withNewJobMap(markdown: string, made: string): string {
  const sectionsOf = (text: string) => {
    const lines = text.replace(/\r\n/g, '\n').trimEnd().split('\n');
    const out: Array<{ heading: string | null; lines: string[] }> = [{ heading: null, lines: [] }];
    let fence: string | null = null;
    for (const line of lines) {
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark && fence === null) fence = mark;
      else if (mark && fence !== null && mark.startsWith(fence) && line.trim() === mark) fence = null;
      const heading = fence === null ? /^\s{0,3}##[ \t]+(?![ \t])(|.*?(?![ \t]).)(?:[ \t]+#+)?[ \t]*$/.exec(line)?.[1] : undefined;
      if (heading !== undefined) out.push({ heading, lines: [] });
      out.at(-1)!.lines.push(line);
    }
    return out;
  };
  const [head, ...now] = sectionsOf(made);
  const [oldHead, ...old] = sectionsOf(markdown);
  // sections by what they are, not by the language they were written in
  const kinds = Object.values(WORDS).map((w) => [w.glance, w.look, w.chains, w.alone, w.ends]);
  const kindOf = (heading: string | null) => (heading === null ? -1 : (kinds.map((all) => all.indexOf(heading.trim())).find((at) => at >= 0) ?? -1));
  const textOf = (section: { lines: string[] }) => section.lines.join('\n').trimEnd();
  const own = new Map<number, string[]>();
  let under = -1;
  for (const section of old) {
    const kind = kindOf(section.heading);
    if (kind >= 0) under = kind;
    else own.set(under, [...(own.get(under) ?? []), textOf(section)]);
  }
  // the title is the document's; of what stands before the first section only the sentence of the map is new
  const oldLines = textOf(oldHead!).split('\n\n');
  const [title, source] = textOf(head!).split('\n\n');
  const at = oldLines.findIndex((block) => /^#[ \t]/.test(block));
  const front = oldLines.slice(0, at + 1);
  const rest = oldLines.slice(at + 1);
  const isSource = (block: string) => Object.values(WORDS).some((w) => block.endsWith(w.own));
  const begin = [...(at < 0 ? [...front, title!] : front), ...(rest.some(isSource) ? rest.map((block) => (isSource(block) ? source! : block)) : [source!, ...rest])];
  const has = new Set(now.map((section) => kindOf(section.heading)));
  const parts = [...begin, ...(own.get(-1) ?? [])];
  for (let kind = 0; kind < 5; kind++) {
    const section = has.has(kind) ? now.find((s) => kindOf(s.heading) === kind) : undefined;
    if (section) parts.push(textOf(section));
    parts.push(...(own.get(kind) ?? []));
  }
  return `${parts.filter((part) => part !== '').join('\n\n')}\n`;
}
