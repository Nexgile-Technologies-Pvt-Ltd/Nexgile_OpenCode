/**
 * Quantities as a language writes them: "20,000 items", not "20000 items".
 *
 * Every string whose value is a quantity by its name (`{{count}}`, `{{total}}`, `{{max}}` …) shows a number with the
 * separators of its language, and so does one that asks for it (`{{size, number}}`). Every other value stays as it was
 * given, except a time to wait that asks for it (`{{seconds, wait}}`, "27 minutes"): `{{number}}` is a pull request's number, `{{year}}` a year and `{{line}}` a line of a file, and those are never
 * written with separators. A value that is already text is never touched.
 */
import type { FormatterModule } from "i18next";

/**
 * The names whose number is always how many there are of something, or its place among them ("1,200 of 8,420"). Text under
 * such a name is not touched, so a name may hold a number in one sentence and words in another. #2527: a name that stands
 * beside one of these in a sentence is one of these too, or `quantities.test.ts` says why not.
 */
// prettier-ignore
export const QUANTITY_NAMES: ReadonlySet<string> = new Set([
  "accepted", "added", "affected", "agree", "all", "allFeatures", "answered", "areas", "at", "calls", "cases",
  "changed", "characters", "chars", "chosen", "claims", "columns", "concluded", "confirmed", "count", "covered",
  "criteria", "different", "documents", "done", "dropped", "ears", "failed", "features", "files", "fits", "folders",
  "found", "given", "going", "gone", "good", "has", "held", "hits", "index", "indexed", "items", "judged", "kept",
  "left", "limit", "lines", "linked", "listed", "live", "matched", "matches", "max", "min", "missing", "moved",
  "needed", "nth", "observed", "of", "on", "open", "pages", "part", "parts", "passed", "place", "planned", "position",
  "proved", "questions", "ran", "read", "ready", "removed", "renumbered", "repositories", "required", "requirements",
  "right", "rounds", "rows", "rules", "running", "runs", "same", "searched", "sent", "shown", "skipped", "steps",
  "sure", "tables", "taken", "tested", "tests", "texts", "there", "tickets", "total", "unchanged", "unchecked",
  "used", "waiting", "well", "whole", "with", "withSource", "without", "words", "written",
]);

const writers = new Map<string, Intl.NumberFormat>();

/** `value` as `lng` writes it; a language Intl does not know reads as English. */
export function writeQuantity(value: number, lng?: string): string {
  const key = lng || "en";
  let writer = writers.get(key);
  if (!writer) {
    try {
      writer = new Intl.NumberFormat(key);
    } catch {
      writer = new Intl.NumberFormat("en");
    }
    writers.set(key, writer);
  }
  return writer.format(value);
}

const SECONDS_MOST = 90;
const MINUTES_MOST = 90;

/** How long to wait, as people say it: "30 seconds", "27 minutes", "3 hours". Never less than it is: "Try again in" has to hold. */
export function writeWait(seconds: number, lng?: string): string {
  const [value, unit] =
    seconds <= SECONDS_MOST ? [Math.ceil(seconds), "second"] : seconds <= MINUTES_MOST * 60 ? [Math.ceil(seconds / 60), "minute"] : [Math.ceil(seconds / 3600), "hour"];
  const write = (language: string) => new Intl.NumberFormat(language, { style: "unit", unit, unitDisplay: "long" }).format(value);
  try {
    return write(lng || "en");
  } catch {
    return write("en");
  }
}

/**
 * The formatter of every i18next instance of the product. It is asked for each value because `i18nInitOptions` sets
 * `alwaysFormat`: without that, i18next asks only for the values that name a format.
 */
export const quantityFormatter: FormatterModule = {
  type: "formatter",
  init() {},
  add() {},
  addCached() {},
  format(value, format, lng, options) {
    if (typeof value !== "number" || !Number.isFinite(value)) return value;
    if (format === "wait") return writeWait(value, lng);
    const name = (options as { interpolationkey?: string } | undefined)?.interpolationkey;
    const isQuantity = format === "number" || (!format && name !== undefined && QUANTITY_NAMES.has(name));
    return isQuantity ? writeQuantity(value, lng) : (value as unknown as string);
  },
};
