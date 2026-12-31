/**
 * WHL-5: what the report of a long run says in words. The page (`apps/web/src/specs/recovery/RunReport.tsx`), the file
 * (`apps/platform-api/src/specs/recovery/report-document.ts`) and nothing else build these sentences, so that both say the same.
 * The strings are `specs.recovery.report.*`; the caller gives the translation and how its reader writes numbers and money.
 */
import type { ReportLineKind } from './run-report-order.ts';

export interface ReportSay {
  t: (key: string, values?: Record<string, string | number>) => string;
  number: (n: number) => string;
  money: (usd: number) => string;
}

const K = 'specs.recovery.report';

/** Of the report, what its head says (`RecoveryReport` of `@nexgile/platform-client`). */
export interface ReportOfHead {
  early: string | null;
  minutes: number | null;
  costUsd: number | null;
  written: { features: number; designs: number; products: number; taken: number };
}

/** Why the run ended early, what is written, how long it took and what it cost, and that nothing counts yet. */
export function reportHead(report: ReportOfHead, { t, number, money }: ReportSay): string[] {
  const { features, designs, products, taken } = report.written;
  const all = features + designs + products;
  const pages = [
    ...(features > 0 || all === 0 ? [t(`${K}.featurePages`, { count: features, formatted: number(features) })] : []),
    ...(designs > 0 ? [t(`${K}.designPages`, { count: designs, formatted: number(designs) })] : []),
    ...(products > 0 ? [t(`${K}.productPages`, { count: products, formatted: number(products) })] : []),
  ];
  const how = report.minutes === null ? 'plain' : report.costUsd === null ? 'in' : 'inFor';
  return [
    ...(report.early ? [t(`${K}.early.${report.early}`)] : []),
    t(`${K}.written.${how}`, {
      pages: [pages.slice(0, -1).join(', '), pages.at(-1)!].filter(Boolean).join(` ${t(`${K}.and`)} `),
      minutes: report.minutes === null ? '' : t(`${K}.minutes`, { count: report.minutes, formatted: number(report.minutes) }),
      cost: report.costUsd === null ? '' : money(report.costUsd),
    }),
    ...(all === 0 ? [] : [taken === 0 ? t(`${K}.nothingCounts`) : taken >= all ? t(`${K}.allTaken`) : t(`${K}.takenOver`, { count: taken, formatted: number(taken) })]),
  ];
}

const namesWords = (names: readonly string[], all: number, { t }: ReportSay): string =>
  `${names.join(', ')}${all > names.length ? ` ${t(`${K}.andMore`, { count: all - names.length })}` : ''}`;

/** What nobody wrote or checked: "2 parts were not written: src, tools". */
export function missingWords(m: { what: string; count: number; names: readonly string[] }, say: ReportSay): string {
  const words = say.t(`${K}.missing.${m.what}`, { count: m.count, formatted: say.number(m.count) });
  return m.names.length > 0 ? `${words}: ${namesWords(m.names, m.count, say)}` : words;
}

/** What is no part of the documents, and why: "Tools and build scripts: Scripts that build the shop". The number of files is `leftOutFiles`. */
export const leftOutWords = (l: { why: string; text: string | null }, { t }: ReportSay): string => [t(`${K}.leftOut.why.${l.why}`), l.text?.replace(/[\s.。]+$/, '')].filter(Boolean).join(': ');

/** The heading of a part of the report. Of a product that nobody had built only the documents can differ (`newProduct`). */
export function groupWords(group: 'differs' | 'nobody', o: { newProduct?: boolean; all: number; count: number }, { t, number }: Pick<ReportSay, 't' | 'number'>): string {
  if (group === 'nobody') return o.all === 0 ? t(`${K}.group.nobodyNone`) : t(`${K}.group.nobody`, { count: o.count, formatted: number(o.count) });
  if (o.all === 0) return t(o.newProduct ? `${K}.group.differsNewNone` : `${K}.group.differsNone`);
  return t(o.newProduct ? `${K}.group.differsNew` : `${K}.group.differs`, { count: o.count, formatted: number(o.count) });
}
export const leftOutFiles = (files: number, { t, number }: ReportSay): string => t(`${K}.leftOut.files`, { count: files, formatted: number(files) });

/** A kind that a comment, a page and the tree have too is called there and here the same (`specs.pieces.kind`). */
export const kindWords = (kind: ReportLineKind, { t }: Pick<ReportSay, 't'>): string => t(kind === 'only_on_paper' || kind === 'only_in_code' ? `${K}.kind.${kind}` : `specs.pieces.kind.${kind}`);

type SaidAt = { says?: string | null; places?: readonly { name: string }[] | undefined };
/** Whether a side only names files: nobody says anything there, it is where to look. */
export const isOnlyPlaces = ({ says, places }: SaidAt): boolean => places !== undefined && places.length > 0 && says === places.map((p) => p.name).join(', ');

/** Who says something of a line, with the chapter it stands in: "handbook.md, Paying back". */
export const sideWords = (side: { who: string; name: string | null; headings: readonly string[] } & SaidAt, { t }: Pick<ReportSay, 't'>): string =>
  [side.name ?? t(isOnlyPlaces(side) ? `${K}.look` : `${K}.who.${side.who}`), side.headings.at(-1)].filter(Boolean).join(', ');

/** What was decided of a line, in words. Null text: it is not worth a decision, or somebody closed it where it stands and said nothing about the text. */
export const decidedWords = (d: { choice: string | null; text: string | null }, { t }: Pick<ReportSay, 't'>): string =>
  d.text !== null ? t(`${K}.decided.holds`, { text: d.text }) : t(d.choice === 'nothing' ? `${K}.decided.nothing` : `${K}.decided.closed`);

/** TIM-3: the steps of the agent's long work (`LONG_WORK_STEPS` of `@nexgile/platform-client`). */
const STEPS: Readonly<Record<string, string>> = {
  read_code: 'specs.recovery.models.did.read_code',
  read_documents: 'specs.recovery.models.did.read_documents',
  tree: 'specs.recovery.models.did.tree',
  compare: 'specs.recovery.models.did.compare',
  map: 'specs.recovery.models.did.map',
  write: 'specs.recovery.models.did.write',
  complete: 'specs.recovery.models.did.complete',
  read_rest: 'specs.recovery.models.did.read_rest',
  merge: 'specs.recovery.models.did.merge',
  check: 'specs.recovery.models.did.check',
  rewrite: 'specs.recovery.models.did.rewrite',
  last_check: 'specs.recovery.models.did.last_check',
  weigh: 'specs.recovery.models.did.weigh',
  change_page: 'specs.recovery.models.did.change_page',
  second_look: 'specs.recovery.models.did.second_look',
  sort_code: 'specs.recovery.models.did.sort_code',
  match_tickets: 'specs.recovery.models.did.match_tickets',
};

/** Which model did which step, one line for each step in the order of the work: "Writing the pages: large (12), small instead of large (3)". */
export function modelLines(did: ReadonlyArray<{ step: string; model: string; insteadOf: string | null; count: number }>, { t, number }: Pick<ReportSay, 't' | 'number'>, newProduct = false): string[] {
  const steps = [...new Set(did.map((d) => d.step))].filter((step) => Object.hasOwn(STEPS, step));
  return steps.map((step) =>
    t('specs.recovery.models.didLine', {
      step: t(newProduct && step === 'compare' ? 'specs.recovery.models.did.compareNew' : STEPS[step]!),
      models: did
        .filter((d) => d.step === step)
        .map((d) => (d.insteadOf ? t('specs.recovery.models.didInstead', { model: d.model, insteadOf: d.insteadOf, number: number(d.count) }) : t('specs.recovery.models.didOne', { model: d.model, number: number(d.count) })))
        .join(', '),
    }),
  );
}
