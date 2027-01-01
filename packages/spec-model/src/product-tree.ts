/**
 * WHL-2: the tree of a whole product, before anything of it is written: features with their parts, the codes that become the
 * prefixes of their numbers, what a person or the agent changes in it, and what it will be when it is written (docs/specs/recovery-runs.md#the-tree-of-the-product).
 * Pure and browser-safe: the page shows a change at once with the same function by which the service makes it.
 *
 * - A tree is a list of features, each after the one it is under. `position` counts among the features under the same one.
 * - Every change names the feature in the version that somebody saw. The features that it changes get the next version; the ones
 *   beside them do not, though their `position` can be another one, so two people can move two features at the same time.
 * - No file is lost: what is joined goes along, what is divided stays in one of the parts.
 * - A code follows its place (`CAT-B` under `CAT`) unless a person chose it or the project has a page of the feature: its numbers
 *   are written already.
 */
import type { SpecLanguage } from './ears-languages.ts';
import { ID_PREFIX_REGEX, idPrefixFromName } from './requirement-ids.ts';

export interface ProductPlace {
  repositoryId: string | null;
  repository: string;
  path: string;
  files: number;
  /** Another feature writes it down, and this one only reads it: its files count there. */
  alsoRead?: true;
}
export interface ProductSource {
  /**
   * `page`, `description`, `answers`: of a product without code, a page of the project, its description, and what somebody answered in Get started.
   * `decision`: what a person said about this tree. Its `title` is the question and `at` the answer, or `title` is what they told the agent.
   */
  kind: 'repository' | 'document' | 'recording' | 'tickets' | 'message' | 'page' | 'description' | 'answers' | 'decision' | 'other';
  fileId: string | null;
  /** Of a page. */
  documentId?: string;
  title: string;
  at: string | null;
}
export interface ProductDifference {
  kind: 'contradicts' | 'missing' | 'unclear' | 'written_twice' | 'differs';
  short: string;
  text: string;
  /** WHL-7: a document asks for it, and nothing that was found in the code does it. */
  notBuilt?: true;
  /** WLK-3: the feature has its page, and what differs is as the last run read it: it was there when the page was written, so nobody is asked again. */
  known?: true;
}
export type ProductFeatureChange = 'added' | 'name' | 'sentence' | 'code' | 'moved' | 'joined' | 'divided' | 'left_out' | 'taken_back' | 'release';

export interface ProductFeature {
  id: string;
  parentId: string | null;
  position: number;
  code: string;
  name: string;
  sentence: string;
  places: ProductPlace[];
  sources: ProductSource[];
  differences: ProductDifference[];
  files: number;
  requirements: number | null;
  state: 'in' | 'left_out';
  reason: string | null;
  leftWith: string | null;
  documentId: string | null;
  changed: ProductFeatureChange[];
  changedBy: 'person' | 'agent' | null;
  approvedAt: string | null;
  version: number;
  /** WHL-7: it comes after the first release, so its page says what it is for and has no requirement. */
  later?: true;
  /** WHL-7: no source asks for it, and why the agent thinks that people will expect it (empty: it did not say). */
  idea?: string;
}

type Of = { id: string; version: number };
type Under = { parentId: string | null; after?: string | null };
export type ProductTreeChange =
  | ({ do: 'rename'; name?: string; sentence?: string; code?: string } & Of)
  | ({ do: 'move' } & Of & Under)
  | ({ do: 'join'; into: string; intoVersion: number } & Of)
  | ({ do: 'divide'; where: 'under' | 'beside'; parts: Array<{ name: string; sentence?: string; places?: Array<{ repository: string; path: string }> }> } & Of)
  | ({ do: 'leave_out'; reason?: string } & Of)
  | ({ do: 'take_back' } & Of)
  | ({ do: 'release'; later: boolean } & Of)
  | ({ do: 'want' } & Of)
  | ({ do: 'add'; name: string; sentence: string } & Under);

export type ProductTreeRefusal = 'gone' | 'version' | 'approved' | 'cycle' | 'too_deep' | 'too_many' | 'code_taken' | 'parent_left_out' | 'two_pages' | 'place_gone' | 'no_change';

export interface ProductTreeLimits {
  features: number;
  levels: number;
  sentenceChars: number;
  places: number;
  sources: number;
  differences: number;
}

export interface ProductTreeContext {
  by: 'person' | 'agent';
  /** Makes the id of a feature that is added. */
  newId(): string;
  limits: ProductTreeLimits;
  /** Of the project's documents: which words of a name count for its code. */
  language?: SpecLanguage;
  /** Of a product without code: what a person decided, for which the change is made. It asks for the features that are added or wanted, where nothing else does. */
  decision?: ProductSource;
}

export type ProductTreeResult<F extends ProductFeature = ProductFeature> =
  | { ok: true; features: F[]; /** The features that are other ones now, the new ones included; those whose place among the others is another one are not named. */ touched: string[]; removed: string[] }
  | { ok: false; reason: ProductTreeRefusal; /** The feature that it is about, and its version now. */ id: string | null; version: number | null };

// ---- reading a tree ----

const byPlace = (a: ProductFeature, b: ProductFeature) => a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The features under each one (the top under null), in their order. A feature whose parent is not there stands at the top. */
export function partsOf<F extends ProductFeature>(features: readonly F[]): Map<string | null, F[]> {
  const ids = new Set(features.map((f) => f.id));
  const parts = Map.groupBy(features, (f) => (f.parentId !== null && ids.has(f.parentId) ? f.parentId : null));
  for (const list of parts.values()) list.sort(byPlace);
  return parts;
}

/** Every feature after the one it is under, with its level from 1. */
export function inOrder<F extends ProductFeature>(features: readonly F[]): Array<{ feature: F; level: number }> {
  const parts = partsOf(features);
  const out: Array<{ feature: F; level: number }> = [];
  const add = (list: readonly F[] | undefined, level: number) => {
    for (const feature of list ?? []) {
      out.push({ feature, level });
      add(parts.get(feature.id), level + 1);
    }
  };
  add(parts.get(null), 1);
  return out;
}

/** A feature and everything under it, itself first. */
export function branchOf<F extends ProductFeature>(features: readonly F[], id: string, parts = partsOf(features)): F[] {
  const own = features.find((f) => f.id === id);
  if (!own) return [];
  const out = [own];
  for (let i = 0; i < out.length; i++) out.push(...(parts.get(out[i]!.id) ?? []));
  return out;
}

/** What is written when somebody chooses these features: each with everything under it, and the ones above it, since a page needs its place. */
export function chosenBranches<F extends ProductFeature>(features: readonly F[], ids: Iterable<string>): F[] {
  const byId = new Map(features.map((f) => [f.id, f]));
  const parts = partsOf(features);
  const chosen = new Set<string>();
  for (const id of ids) for (const f of [...aboveOf(byId, id), ...branchOf(features, id, parts)]) chosen.add(f.id);
  return features.filter((f) => chosen.has(f.id));
}

const heightOf = (parts: ReadonlyMap<string | null, readonly ProductFeature[]>, id: string): number => 1 + Math.max(0, ...(parts.get(id) ?? []).map((f) => heightOf(parts, f.id)));

function aboveOf<F extends ProductFeature>(byId: ReadonlyMap<string, F>, id: string | null): F[] {
  const out: F[] = [];
  for (let at = id === null ? undefined : byId.get(id); at && !out.includes(at); at = at.parentId === null ? undefined : byId.get(at.parentId)) out.push(at);
  return out;
}

// ---- codes ----

const SEGMENTS = 4;
const SEGMENT_CHARS = 10;

/**
 * A code that no other feature has: of a feature at the top from its name (`CAT`), of a part from the code above with a letter more (`CAT-B`,
 * then `CAT-BF`, then `CAT-B2`). Below four levels the last word gets longer, since a prefix has four words at most.
 */
export function codeFor(name: string, above: string | null, taken: ReadonlySet<string>, language: SpecLanguage = 'en'): string {
  const own = idPrefixFromName(name, language);
  const isFree = (code: string) => ID_PREFIX_REGEX.test(code) && !taken.has(code);
  const base = above === null ? '' : above.split('-').length < SEGMENTS ? `${above}-` : above;
  const words = above === null ? [own] : [...new Set([own.slice(0, 1), own.slice(0, 2), own])];
  for (const word of words) if (isFree(`${base}${word}`)) return `${base}${word}`;
  const short = words[0]!.slice(0, 4);
  for (let n = 2; n < 100_000; n++) if (isFree(`${base}${short}${n}`)) return `${base}${short}${n}`;
  // the word above has no room for another letter: a code of its own
  return codeFor(name, null, taken, language);
}

/** The code of a feature that moves: its own last word at the new place (`INV-CUR` under `INV-IN` is `INV-IN-CUR`), since people know it by that word; else one from its name. */
function codeAt(own: Pick<ProductFeature, 'name' | 'code'>, above: string | null, taken: ReadonlySet<string>, language?: SpecLanguage): string {
  const word = own.code.split('-').at(-1)!;
  const kept = above === null ? word : `${above}-${word}`;
  return ID_PREFIX_REGEX.test(kept) && !taken.has(kept) ? kept : codeFor(own.name, above, taken, language);
}

/** Whether a code is the one of its place: it begins with the one above, or has no dash at the top. */
const followsPlace = (code: string, above: string | null) => (above === null ? !code.includes('-') : code.startsWith(above) && code !== above);

// ---- changes ----

class Refused extends Error {
  constructor(
    readonly reason: ProductTreeRefusal,
    readonly feature: Pick<ProductFeature, 'id' | 'version'> | null = null,
  ) {
    super(reason);
  }
}

/** A tree while one change is made in it. */
class Draft<F extends ProductFeature> {
  readonly byId: Map<string, F>;
  readonly touched = new Set<string>();
  readonly removed: string[] = [];

  constructor(
    features: readonly F[],
    private readonly ctx: ProductTreeContext,
  ) {
    this.byId = new Map(features.map((f) => [f.id, f]));
  }

  get all(): F[] {
    return [...this.byId.values()];
  }

  /** The feature in the version that the person saw, which nobody approved. */
  open({ id, version }: Of): F {
    const own = this.byId.get(id.toLowerCase());
    if (!own) throw new Refused('gone', { id, version: 0 });
    if (own.version !== version) throw new Refused('version', own);
    if (own.approvedAt !== null) throw new Refused('approved', own);
    return own;
  }

  private release(id: string, later: boolean, isSaid: boolean): void {
    const own = this.byId.get(id)!;
    if (!!own.later === later) return;
    if (own.approvedAt !== null) throw new Refused('approved', own);
    this.set(id, {}, isSaid ? 'release' : undefined);
    const { later: _, ...rest } = this.byId.get(id)!;
    this.byId.set(id, (later ? { ...rest, later: true } : rest) as F);
  }

  /** After the first release, with everything under it. */
  putLater(id: string, isSaid = true): void {
    for (const f of branchOf(this.all, id)) this.release(f.id, true, isSaid);
  }

  /** Into the first release, with the ones above it, which hold it. */
  putFirst(id: string, isSaid = true): void {
    for (const f of [this.byId.get(id)!, ...aboveOf(this.byId, this.byId.get(id)!.parentId)]) this.release(f.id, false, isSaid);
  }

  /** Writes what is other of a feature; `what` marks it for a reader. */
  set(id: string, next: Partial<ProductFeature>, what?: ProductFeatureChange): F {
    const was = this.byId.get(id)!;
    const isNew = this.touched.has(id);
    // taken back is the opposite of left out: a reader sees only where it ended
    const kept = what === 'taken_back' ? was.changed.filter((c) => c !== 'left_out') : what === 'left_out' ? was.changed.filter((c) => c !== 'taken_back') : was.changed;
    const changed = what && !kept.includes(what) && !kept.includes('added') ? [...kept, what] : kept;
    const now = { ...was, ...next, changed, changedBy: what ? this.ctx.by : was.changedBy, version: isNew ? was.version : was.version + 1 };
    this.byId.set(id, now);
    this.touched.add(id);
    return now;
  }

  add(next: Pick<ProductFeature, 'parentId' | 'name' | 'sentence'> & Partial<ProductFeature>): F {
    if (this.byId.size >= this.ctx.limits.features) throw new Refused('too_many');
    const above = next.parentId === null ? null : this.byId.get(next.parentId)!;
    const id = this.ctx.newId();
    const feature = {
      id, position: Number.MAX_SAFE_INTEGER, code: codeFor(next.name, above?.code ?? null, this.codes(), this.ctx.language), places: [], sources: [], differences: [], files: 0, requirements: null,
      state: 'in', reason: null, leftWith: null, documentId: null, changed: ['added'], changedBy: this.ctx.by, approvedAt: null, version: 1, ...next,
    } as ProductFeature as F;
    this.byId.set(id, feature);
    this.touched.add(id);
    return feature;
  }

  codes(but: ReadonlySet<string> = new Set()): Set<string> {
    return new Set(this.all.filter((f) => !but.has(f.id)).map((f) => f.code));
  }

  /** Puts a feature under another one (null: at the top) after one there (null: first; not said: last), and counts the places again. */
  place(id: string, { parentId, after }: Under): void {
    const parent = parentId === null ? null : (this.byId.get(parentId.toLowerCase()) ?? null);
    if (parentId !== null && !parent) throw new Refused('gone', { id: parentId, version: 0 });
    const own = this.byId.get(id)!;
    this.byId.set(id, { ...own, parentId: parent?.id ?? null });
    const beside = (partsOf(this.all).get(parent?.id ?? null) ?? []).filter((f) => f.id !== id);
    let at = beside.length;
    if (after === null) at = 0;
    else if (after !== undefined) {
      at = beside.findIndex((f) => f.id === after.toLowerCase()) + 1;
      if (at === 0) throw new Refused('gone', { id: after, version: 0 });
    }
    this.number([...beside.slice(0, at), this.byId.get(id)!, ...beside.slice(at)]);
  }

  number(list: readonly F[]): void {
    list.forEach((f, i) => {
      const now = this.byId.get(f.id)!;
      if (now.position !== i + 1) this.byId.set(f.id, { ...now, position: i + 1 });
    });
  }

  /** Gives a feature that came to another place, and what is under it, the codes of that place. */
  recode(id: string, wasUnder: string | null): void {
    const own = this.byId.get(id)!;
    const above = own.parentId === null ? null : this.byId.get(own.parentId)!.code;
    if (own.documentId !== null || !followsPlace(own.code, wasUnder) || wasUnder === above) return;
    this.under(id, codeAt(own, above, this.codes(new Set(branchOf(this.all, id).map((f) => f.id))), this.ctx.language));
  }

  /** Writes a code, and has the codes under it follow. */
  under(id: string, code: string): void {
    const was = this.byId.get(id)!.code;
    if (was === code) return;
    this.set(id, { code });
    for (const part of partsOf(this.all).get(id) ?? []) {
      if (part.documentId !== null || part.approvedAt !== null || !followsPlace(part.code, was)) continue;
      const rest = part.code.slice(was.length);
      const next = `${code}${rest}`;
      this.under(part.id, ID_PREFIX_REGEX.test(next) && !this.codes().has(next) ? next : codeFor(part.name, code, this.codes(), this.ctx.language));
    }
  }

  /** Nothing of a branch may be approved: a page of it is being written. */
  openBranch(id: string): F[] {
    const branch = branchOf(this.all, id);
    const approved = branch.find((f) => f.approvedAt !== null);
    if (approved) throw new Refused('approved', approved);
    return branch;
  }

  fits(parentId: string | null, height: number): void {
    const above = aboveOf(this.byId, parentId);
    if (above.some((f) => f.state === 'left_out')) throw new Refused('parent_left_out', above[0]!);
    if (above.length + height > this.ctx.limits.levels) throw new Refused('too_deep', above[0] ?? null);
  }
}

const samePlace = (a: Pick<ProductPlace, 'repository' | 'path'>, b: Pick<ProductPlace, 'repository' | 'path'>) => a.repository === b.repository && a.path === b.path;
const cut = (text: string, max: number) => ([...text].length <= max ? text : `${[...text].slice(0, max - 1).join('')}…`);
/** The places of two features that become one: a place that one of them writes down is its own, also when the other only read it. */
function placesOfBoth(a: readonly ProductPlace[], b: readonly ProductPlace[], max: number): ProductPlace[] {
  const written = (p: ProductPlace) => (p.alsoRead ? (b.find((o) => samePlace(o, p) && !o.alsoRead) ?? p) : p);
  return together(a.map(written), b, samePlace, max);
}
/** What is there once more is not added. */
const together = <T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean, max: number): T[] => [...a, ...b.filter((x) => !a.some((y) => same(x, y)))].slice(0, max);

const sameSource = (a: ProductSource, b: ProductSource): boolean => a.kind === b.kind && a.title === b.title && a.fileId === b.fileId && a.documentId === b.documentId && a.at === b.at;
const withSource = (sources: readonly ProductSource[], one: ProductSource, max: number): ProductSource[] => [...sources.filter((s) => !sameSource(s, one)).slice(0, max - 1), one];

function make<F extends ProductFeature>(draft: Draft<F>, change: ProductTreeChange, ctx: ProductTreeContext): void {
  const { limits } = ctx;
  if (change.do === 'add') {
    draft.fits(change.parentId, 1);
    const added = draft.add({ parentId: change.parentId?.toLowerCase() ?? null, name: change.name, sentence: change.sentence, ...(ctx.decision ? { sources: [ctx.decision] } : {}) });
    draft.place(added.id, change);
    if (change.parentId !== null && draft.byId.get(change.parentId.toLowerCase())!.later) draft.putLater(added.id, false);
    return;
  }
  const own = draft.open(change);
  switch (change.do) {
    case 'rename': {
      if (change.code !== undefined && change.code !== own.code) {
        if (draft.codes().has(change.code)) throw new Refused('code_taken', own);
        draft.openBranch(own.id);
        draft.under(own.id, change.code);
        draft.set(own.id, {}, 'code');
      }
      if (change.name !== undefined && change.name !== own.name) draft.set(own.id, { name: change.name }, 'name');
      if (change.sentence !== undefined && change.sentence !== own.sentence) draft.set(own.id, { sentence: change.sentence }, 'sentence');
      return;
    }
    case 'move': {
      const branch = draft.openBranch(own.id);
      if (change.parentId !== null && branch.some((f) => f.id === change.parentId!.toLowerCase())) throw new Refused('cycle', own);
      draft.fits(change.parentId, heightOf(partsOf(draft.all), own.id));
      const wasUnder = own.parentId === null ? null : (draft.byId.get(own.parentId)?.code ?? null);
      const before = own.parentId;
      const order = JSON.stringify((partsOf(draft.all).get(own.parentId) ?? []).map((f) => f.id));
      draft.place(own.id, change);
      const { parentId } = draft.byId.get(own.id)!;
      if (parentId === before && order === JSON.stringify((partsOf(draft.all).get(parentId) ?? []).map((f) => f.id))) return;
      draft.set(own.id, {}, 'moved');
      if (parentId !== before) {
        draft.recode(own.id, wasUnder);
        draft.number(partsOf(draft.all).get(before) ?? []);
        if (parentId !== null && draft.byId.get(parentId)!.later) draft.putLater(own.id, false);
      }
      return;
    }
    case 'join': {
      const into = draft.open({ id: change.into, version: change.intoVersion });
      if (into.id === own.id) throw new Refused('cycle', own);
      draft.openBranch(own.id);
      if (into.documentId !== null && own.documentId !== null) throw new Refused('two_pages', own);
      if (into.state === 'left_out') throw new Refused('parent_left_out', into);
      const parts = partsOf(draft.all);
      // one that goes into its own part would hang under itself
      if (branchOf(draft.all, own.id, parts).some((f) => f.id === into.id)) throw new Refused('cycle', own);
      const children = parts.get(own.id) ?? [];
      if (children.length > 0) draft.fits(into.id, Math.max(...children.map((f) => heightOf(parts, f.id))));
      const known = own.requirements !== null || into.requirements !== null;
      draft.set(
        into.id,
        {
          sentence: cut([into.sentence, own.sentence || own.name].filter((s) => s !== '').join('; '), limits.sentenceChars),
          places: placesOfBoth(into.places, own.places, limits.places),
          sources: together(into.sources, own.sources, sameSource, limits.sources),
          differences: together(into.differences, own.differences, (a, b) => a.text === b.text, limits.differences),
          files: into.files + own.files,
          requirements: known ? expected(into) + expected(own) : null,
          documentId: into.documentId ?? own.documentId,
        },
        'joined',
      );
      // what one of them has to do in the first release belongs there, and what a source asks for is no idea
      if (into.later && [own, ...children].some((f) => !f.later)) draft.putFirst(into.id, false);
      if (own.idea === undefined && into.idea !== undefined) {
        const { idea: _, ...asked } = draft.byId.get(into.id)!;
        draft.byId.set(into.id, asked as F);
      }
      for (const part of children) {
        draft.set(part.id, {}, 'moved');
        draft.place(part.id, { parentId: into.id });
        draft.recode(part.id, own.code);
      }
      draft.byId.delete(own.id);
      draft.touched.delete(own.id);
      draft.removed.push(own.id);
      draft.number(partsOf(draft.all).get(own.parentId) ?? []);
      return;
    }
    case 'divide': {
      if (own.state === 'left_out') throw new Refused('parent_left_out', own);
      const parentId = change.where === 'under' ? own.id : own.parentId;
      draft.fits(parentId, 1);
      let rest = own.places;
      let files = own.files;
      let after = change.where === 'under' ? undefined : own.id;
      let given = 0;
      for (const part of change.parts) {
        const taken = (part.places ?? []).map((p) => {
          const place = rest.find((r) => samePlace(r, p));
          if (!place) throw new Refused('place_gone', own);
          return place;
        });
        rest = rest.filter((p) => !taken.includes(p));
        const own1 = Math.min(files, taken.reduce((n, p) => n + p.files, 0));
        files -= own1;
        const added = draft.add({ parentId, name: part.name, sentence: part.sentence ?? '', places: taken, sources: own.sources, files: own1, ...(own.later ? { later: true } : {}), ...(own.idea === undefined ? {} : { idea: own.idea }) });
        given += expected(added);
        draft.place(added.id, after === undefined ? { parentId } : { parentId, after });
        if (after !== undefined) after = added.id;
      }
      draft.set(own.id, { places: rest, files, requirements: own.requirements === null ? null : Math.max(LEAST_REQUIREMENTS, own.requirements - given) }, 'divided');
      return;
    }
    case 'leave_out': {
      if (own.state === 'left_out') return void (change.reason !== undefined && change.reason !== own.reason && draft.set(own.id, { reason: change.reason }, 'left_out'));
      for (const f of draft.openBranch(own.id)) if (f.state === 'in') draft.set(f.id, f.id === own.id ? { state: 'left_out', reason: change.reason ?? null, leftWith: null } : { state: 'left_out', reason: null, leftWith: own.id }, 'left_out');
      return;
    }
    case 'release': {
      draft.openBranch(own.id);
      if (change.later) draft.putLater(own.id);
      else draft.putFirst(own.id);
      return;
    }
    case 'want': {
      // as with everything else, what is under it goes along; and one that holds something wanted is no idea either
      const branch = branchOf(draft.all, own.id);
      for (const f of [...branch, ...aboveOf(draft.byId, own.parentId)]) {
        if (f.idea === undefined || f.approvedAt !== null) continue;
        const { idea: _, ...asked } = draft.set(f.id, ctx.decision && branch.includes(f) ? { sources: withSource(f.sources, ctx.decision, limits.sources) } : {});
        draft.byId.set(f.id, asked as F);
      }
      return;
    }
    case 'take_back': {
      if (own.state === 'in') return;
      const back = { state: 'in', reason: null, leftWith: null } as const;
      for (const f of draft.all) if (f.id === own.id || f.leftWith === own.id) draft.set(f.id, back, 'taken_back');
      // it is a part of the ones above; what was left out with them stays out, for its own reason now
      for (const f of aboveOf(draft.byId, own.parentId)) {
        if (f.state === 'in') continue;
        draft.set(f.id, back, 'taken_back');
        for (const other of draft.all) if (other.leftWith === f.id && other.state === 'left_out') draft.set(other.id, { leftWith: null, reason: f.reason });
      }
      return;
    }
  }
}

/** One change of a tree. The answer has the features in their order; the ones that stayed as they were are the same objects. */
export function changeTree<F extends ProductFeature>(features: readonly F[], change: ProductTreeChange, ctx: ProductTreeContext): ProductTreeResult<F> {
  const draft = new Draft(features, ctx);
  try {
    make(draft, change, ctx);
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { ok: false, reason: error.reason, id: error.feature?.id ?? null, version: error.feature?.version || null };
  }
  return { ok: true, features: inOrder(draft.all).map((o) => o.feature), touched: [...draft.touched], removed: draft.removed };
}

/** What a person answered to a question about the tree. */
export interface TreeDecision {
  /** The question, and the answer in words. */
  source: ProductSource;
  /** The features that the answer asks for; null: it is in own words, and nobody knows. */
  wants: readonly string[] | null;
}

/** The answer to a question about the tree as what asks for a feature: another answer to the same question takes its place. */
export const treeDecision = (question: string, answer: string, wants: readonly string[] | null): TreeDecision => ({ source: { kind: 'decision', fileId: null, title: cut(question, 300), at: cut(answer.replace(/\s+/g, ' ').trim(), 200) }, wants });

/**
 * The tree with what an answer decides about its features, beside what the agent changes for it:
 *
 * - One that it asks for is in the tree and no idea any more, and the answer is what asks for it.
 * - One that only another answer to the same question asked for is an idea again, unless this one asks for it too.
 *
 * What is approved stays as it is. The features that stay as they were are the same objects.
 */
export function decideTree<F extends ProductFeature>(features: readonly F[], { source, wants }: TreeDecision, ctx: ProductTreeContext): F[] {
  let now = [...features];
  const change = (id: string, what: 'take_back' | 'want'): void => {
    const own = now.find((f) => f.id === id);
    const made = own && changeTree(now, { do: what, id, version: own.version }, { ...ctx, decision: source });
    if (made?.ok) now = made.features;
  };
  const isOld = (s: ProductSource): boolean => s.kind === 'decision' && s.title === source.title && !sameSource(s, source);
  if (now.some((f) => f.sources.some(isOld))) {
    const wanted = wants === null ? null : new Set(wants.flatMap((id) => branchOf(now, id)).map((f) => f.id));
    now = now.map((f): F => {
      if (f.approvedAt !== null || !f.sources.some(isOld)) return f;
      const isAsked = wanted === null || wanted.has(f.id);
      const sources = isAsked ? withSource(f.sources.filter((s) => !isOld(s)), source, ctx.limits.sources) : f.sources.filter((s) => !isOld(s));
      return { ...f, sources, ...(isAsked || sources.length > 0 || f.idea !== undefined ? {} : { idea: '' }), version: f.version + 1 };
    });
  }
  for (const id of wants ?? []) {
    change(id, 'take_back');
    change(id, 'want');
  }
  return now;
}

/** WLK-3: whether the program left a feature out, for pages tell of it already: its reason is the titles of these pages. Without a reason: the last run knew it, and made no page of it. */
export const isWrittenAlready = (f: Pick<ProductFeature, 'state' | 'leftWith' | 'changed'>): boolean => f.state === 'left_out' && f.leftWith === null && !f.changed.includes('left_out') && !f.changed.includes('added');

// ---- making a tree ----

export interface DraftFeature extends Pick<ProductFeature, 'name'>, Partial<Omit<ProductFeature, 'id' | 'name' | 'parentId' | 'position' | 'changed' | 'changedBy' | 'approvedAt' | 'version' | 'leftWith'>> {
  parts?: readonly DraftFeature[];
  /** A person left it out of the tree before this one, and it stays out, as if they had done it here: `reason` is theirs. */
  isLeftByPerson?: true;
}

/**
 * The tree of nested features, as an agent answers them: with ids, places and codes. A code that is written badly, or that another
 * feature has already, is made from the name; parts below the last level hang under the feature of the last one.
 */
export function treeOfDraft(draft: readonly DraftFeature[], ctx: Pick<ProductTreeContext, 'newId' | 'limits' | 'language'>): ProductFeature[] {
  const out: ProductFeature[] = [];
  const taken = new Set<string>();
  const add = (list: readonly DraftFeature[], parent: ProductFeature | null, level: number, first = 1): number => {
    let position = first;
    for (const { parts = [], isLeftByPerson = false, ...given } of list) {
      if (out.length >= ctx.limits.features) break;
      const code = given.code && ID_PREFIX_REGEX.test(given.code) && !taken.has(given.code) ? given.code : codeFor(given.name, parent?.code ?? null, taken, ctx.language);
      taken.add(code);
      const feature: ProductFeature = {
        sentence: '', places: [], sources: [], differences: [], files: 0, requirements: null, state: 'in', reason: null, documentId: null, ...given,
        id: ctx.newId(), parentId: parent?.id ?? null, position: position++, code, leftWith: null, changed: [], changedBy: null, approvedAt: null, version: 1,
        ...(isLeftByPerson ? { changed: ['left_out'] as const, changedBy: 'person' as const, ...(parent?.changed.includes('left_out') ? { leftWith: parent.leftWith ?? parent.id, reason: null } : {}) } : {}),
      };
      out.push(feature);
      if (level < ctx.limits.levels) add(parts, feature, level + 1);
      else position = add(parts, parent, level, position);
    }
    return position;
  };
  add(draft, null, 1);
  return out;
}

// ---- what it will be ----

export interface ProductTreeCount {
  files: number;
  inFeatures: number;
  shared: number;
  leftOut: number;
}

/** Every file of the product once: in a feature, in a part that several use, or left out, by the agent or by a person who left out its feature. */
export function treeCount(features: readonly ProductFeature[], beside: { leftOut: ReadonlyArray<{ files: number }>; shared: ReadonlyArray<{ files: number }> }): ProductTreeCount {
  const sum = (list: ReadonlyArray<{ files: number }>) => list.reduce((n, x) => n + x.files, 0);
  const inFeatures = sum(features.filter((f) => f.state === 'in'));
  const shared = sum(beside.shared);
  const leftOut = sum(beside.leftOut) + sum(features.filter((f) => f.state === 'left_out'));
  return { files: inFeatures + shared + leftOut, inFeatures, shared, leftOut };
}

/** What one requirement takes with Strong: written, looked at by the second agent, and with the check of its rules. */
export interface ProductTreeRates {
  criteria: number;
  lowUsd: number;
  highUsd: number;
  minutes: number;
  /** Until its criteria are compared with the code: this goes on after the last page is written. */
  checkMinutes: number;
  helpers: number;
  basis: 'assumed' | 'measured';
}

/**
 * Before there is a run to measure: about eight criteria for a requirement, and two minutes of one helper, of whom six work at the same time. The
 * second agent, which reads all sources of a page again, costs more than who writes it. A requirement brings about four rules, an answer
 * needs 14 seconds to compare one with the code, and two answers read beside each other.
 */
export const ASSUMED_TREE_RATES: ProductTreeRates = { criteria: 8, lowUsd: 0.11, highUsd: 0.23, minutes: 2, checkMinutes: 0.47, helpers: 6, basis: 'assumed' };

export type ProductTreeWord = 'strong' | 'recommended' | 'quick';
export interface ProductTreeFactor {
  /** What the word does to the cost and the time of a requirement, compared with Strong. */
  usd: number;
  minutes: number;
  /**
   * US dollars that a branch costs however little it writes, because it reads its sources first, and that somebody costs who writes a page of the
   * design: of a part that several features use, or of the features of one branch, which are written together.
   */
  branchUsd: number;
  pageUsd: number;
}
export type ProductTreeFactors = Record<ProductTreeWord, ProductTreeFactor>;
/** The same while nobody knows what the models cost. */
export const TREE_MODEL_FACTORS: ProductTreeFactors = {
  strong: { usd: 1, minutes: 1, branchUsd: 0.3, pageUsd: 0.35 },
  recommended: { usd: 0.6, minutes: 0.9, branchUsd: 0.3, pageUsd: 0.35 },
  quick: { usd: 0.25, minutes: 0.5, branchUsd: 0.08, pageUsd: 0.1 },
};

/** What a page of a later feature takes, compared with one requirement, and a page of the product itself. */
const LATER_PAGE = 0.5;
export const PRODUCT_PAGE = 1;
/** Pages that one helper writes at most: a larger family is divided. Fewer of a product without code, so that more of them write at the same time. */
export const PAGES_OF_A_BRANCH = 6;
export const PAGES_OF_A_NEW_BRANCH = 3;
const LEAST_REQUIREMENTS = 3;
const MOST_REQUIREMENTS = 40;

/** How many requirements a feature will have one day: what the agent expects, or a guess that grows with its files, and ever more slowly. */
const expected = (f: Pick<ProductFeature, 'requirements' | 'files'>): number => f.requirements ?? Math.min(MOST_REQUIREMENTS, Math.max(LEAST_REQUIREMENTS, Math.round(1 + Math.sqrt(f.files))));
/** How many a feature gets now: none when it comes after the first release. */
export const requirementsOf = (f: Pick<ProductFeature, 'requirements' | 'files' | 'later'>): number => (f.later ? 0 : expected(f));

/** How much is to write of a feature now, in requirements: the page of a later one is short, and still somebody writes it. */
export const workOf = (f: Pick<ProductFeature, 'requirements' | 'files' | 'later'>): number => (f.later ? LATER_PAGE : expected(f));

export interface ProductTreeEstimate {
  /** Pages of features that somebody writes: of those that are in and have none in the project yet. */
  pages: number;
  requirements: number;
  criteria: number;
  /** Pages of designs: one for each feature that is written with its requirements (DGN-3), and those of the system (`ProductTreeWork.system`), of which a product that nobody built has none. */
  designs: number;
  /** WHL-7: pages of a new product itself, which are written before its features. */
  product: number;
  minutes: number;
  lowUsd: number;
  highUsd: number;
}

const cents = (usd: number) => Math.round(usd * 100) / 100;

/** A helper writes the pages of so many features, as a rule: a large family is divided, and small ones go together. One without code writes fewer. */
const OF_A_BRANCH = { built: 5, isNew: 2.5 } as const;
/** The page of the design that shows the whole of it. */
const OVERVIEW = 1;
/** How many branches these features become. */
export const branchesFor = (features: number, isNew: boolean): number => Math.ceil(features / OF_A_BRANCH[isNew ? 'isNew' : 'built']);

export interface ProductTreeWork {
  /** Those of Strong. */
  rates: ProductTreeRates;
  factors: ProductTreeFactors;
  model: ProductTreeWord;
  /** Parts that several features use. */
  shared: number;
  /** DGN-2: pages of the design of the system that the run will write, the overview among them. Absent: nobody knows, so there is one for each shared part. */
  system?: number | undefined;
  /** WHL-7: nobody built the product: so many pages of the product itself are to write first, and none of a part that runs. */
  isNew?: { pages: number } | undefined;
}

/** A page that the project has already is written by nobody: what the code says otherwise stands beside it, and a person decides. */
export const isToWrite = (f: Pick<ProductFeature, 'state' | 'approvedAt' | 'documentId'>): boolean => f.state === 'in' && f.approvedAt === null && f.documentId === null;

/** What the features that are in, and that nobody approved or wrote yet, will be when they are written. */
export function treeEstimate(features: readonly ProductFeature[], o: ProductTreeWork): ProductTreeEstimate {
  const { rates } = o;
  const factor = o.factors[o.model];
  const open = features.filter(isToWrite);
  const byId = new Map(features.map((f) => [f.id, f]));
  const families = new Map<string, number[]>();
  let [requirements, work] = [0, 0];
  for (const f of open) {
    const own = requirementsOf(f);
    requirements += own;
    work += workOf(f);
    const top = aboveOf(byId, f.id).at(-1)?.id ?? f.id;
    families.set(top, [...(families.get(top) ?? []), workOf(f)]);
  }
  const product = open.length === 0 ? 0 : (o.isNew?.pages ?? 0);
  const first = product * PRODUCT_PAGE;
  const most = o.isNew ? PAGES_OF_A_NEW_BRANCH : PAGES_OF_A_BRANCH;
  // the part of a family that one helper writes takes its time however many there are, at most its largest pages; before the pages of the product nobody begins
  const parts = [...families.values()].map((all) => all.sort((a, b) => b - a).slice(0, most).reduce((n, x) => n + x, 0));
  const turns = first + Math.max(work / rates.helpers, ...parts, 0);
  const isNew = o.isNew !== undefined;
  const withDesign = open.filter((f) => !f.later).length;
  const system = isNew ? 0 : (o.system ?? (open.length === 0 ? 0 : o.shared));
  const { low, high } = costOf(o, {
    work: first + work,
    branches: branchesFor(open.length, isNew) + (product > 0 ? 1 : 0),
    designs: branchesFor(withDesign, isNew) + system + (o.system === undefined && system > 0 ? OVERVIEW : 0),
  });
  const writing = turns * rates.minutes * factor.minutes;
  // the first pages are checked while the others are written; nothing is checked of a product that nobody built
  const checking = isNew ? 0 : Math.max(0, work * rates.checkMinutes - writing / 2);
  return {
    pages: open.length,
    requirements,
    criteria: Math.round(requirements * rates.criteria),
    designs: withDesign + system,
    product,
    minutes: Math.ceil(writing + checking),
    lowUsd: cents(low),
    highUsd: cents(high),
  };
}

/** What so much costs: the truth is as far from the middle of a branch and of a page as from that of a requirement. */
function costOf({ rates, factors, model }: ProductTreeWork, of: { work: number; branches: number; designs: number }): { low: number; high: number } {
  const { usd, branchUsd, pageUsd } = factors[model];
  const beside = of.branches * branchUsd + of.designs * pageUsd;
  const middle = (rates.lowUsd + rates.highUsd) / 2;
  const at = (rate: number) => of.work * rate * usd + (middle > 0 ? (beside * rate) / middle : beside);
  return { low: at(rates.lowUsd), high: at(rates.highUsd) };
}

/** The families, in the order of the tree, whose cost a budget holds one after another; what does not fit is passed over. */
export function familiesWithin<F extends ProductFeature>(features: readonly F[], budgetUsd: number, o: ProductTreeWork): F[] {
  const parts = partsOf(features);
  // in cents, so that three amounts that make up a budget fit in it; the pages of the product come with whatever is written first
  const first = (o.isNew?.pages ?? 0) * PRODUCT_PAGE * o.rates.highUsd * o.factors[o.model].usd;
  let left = Math.round((budgetUsd - first) * 100);
  return (parts.get(null) ?? []).filter((top) => {
    const { pages, highUsd } = treeEstimate(branchOf(features, top.id, parts), { ...o, shared: 0, system: 0, ...(o.isNew ? { isNew: { pages: 0 } } : {}) });
    const needs = Math.round(highUsd * 100);
    if (pages === 0 || needs > left) return false;
    left -= needs;
    return true;
  });
}

// ---- what is built ----

export const BUILT_STATES = ['built', 'partly', 'not_built'] as const;
export type BuiltState = (typeof BUILT_STATES)[number];

/**
 * WHL-7: of a product that was planned here before its code was there: how far the code is with each page of the project. `partly`: something
 * that the page, or one below it, asks for was not found. A feature without a page is not in it: nobody planned it. Pure.
 */
export function builtOf(features: readonly ProductFeature[]): Map<string, BuiltState> {
  const parts = partsOf(features.filter((f) => f.state === 'in'));
  const out = new Map<string, BuiltState>();
  /** Whether code of it was found, and whether something of it was not. */
  const look = (f: ProductFeature): { some: boolean; lacks: boolean } => {
    const below = (parts.get(f.id) ?? []).map(look);
    // what it does can stand in files that other features write down: keeping a tool longer in the file of borrowing one
    const some = f.files > 0 || f.places.some((p) => p.alsoRead) || below.some((b) => b.some);
    // a heading says nothing of its own that could be missing
    const lacks = f.differences.some((d) => d.notBuilt) || below.some((b) => b.lacks) || (!some && f.documentId !== null);
    if (f.documentId !== null) out.set(f.id, !some ? 'not_built' : lacks ? 'partly' : 'built');
    return { some, lacks };
  };
  for (const top of parts.get(null) ?? []) look(top);
  return out;
}
