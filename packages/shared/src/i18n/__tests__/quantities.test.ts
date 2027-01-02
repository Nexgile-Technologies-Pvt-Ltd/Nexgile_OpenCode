import { describe, expect, test } from "bun:test";
import i18n from "i18next";
import { i18nInitOptions } from "../setupI18n";
import { QUANTITY_NAMES, quantityFormatter, writeQuantity, writeWait } from "../quantities";
import en from "../locales/en.json";

async function strings(translation: Record<string, string>, lng = "en") {
  const instance = i18n.createInstance().use(quantityFormatter);
  await instance.init({ ...i18nInitOptions(), detection: undefined, supportedLngs: false, lng, resources: { [lng]: { translation } }, keySeparator: false });
  return instance.t;
}

describe("quantities in sentences", () => {
  test("a count is written with the separators of its language, in its plural form", async () => {
    const t = await strings({ items_one: "{{count}} item", items_other: "{{count}} items", of: "{{shown}} of {{total}}" });
    expect(t("items", { count: 1 })).toBe("1 item");
    expect(t("items", { count: 999 })).toBe("999 items");
    expect(t("items", { count: 20000 })).toBe("20,000 items");
    expect(t("of", { shown: 1000, total: 1234567 })).toBe("1,000 of 1,234,567");
    const de = await strings({ items_other: "{{count}} Punkte" }, "de");
    expect(de("items", { count: 20000 })).toBe("20.000 Punkte");
  });

  test("a value that only names something keeps its digits, and text is never touched", async () => {
    const t = await strings({ pr: "#{{number}}", year: "{{year}}", line: "Line {{line}}", size: "{{size, number}} bytes", text: "{{count}} words" });
    expect(t("pr", { number: 12345 })).toBe("#12345");
    expect(t("year", { year: 2026 })).toBe("2026");
    expect(t("line", { line: 1200 })).toBe("Line 1200");
    expect(t("size", { size: 1048576 })).toBe("1,048,576 bytes");
    expect(t("text", { count: "20000+" as never })).toBe("20000+ words");
  });

  test("a time to wait is written in the unit that people use, and never as less than it is", async () => {
    const t = await strings({ again: "Try again in {{seconds, wait}}." });
    const said = [1, 11, 90, 91, 1569, 3600, 5400, 5401, 86400].map((seconds) => t("again", { seconds }));
    expect(said).toEqual(["1 second", "11 seconds", "90 seconds", "2 minutes", "27 minutes", "60 minutes", "90 minutes", "2 hours", "24 hours"].map((wait) => `Try again in ${wait}.`));
    expect((await strings({ again: "In {{seconds, wait}}" }, "de"))("again", { seconds: 1569 })).toBe("In 27 Minuten");
  });

  test("a language that does not exist reads as English", () => {
    expect(writeQuantity(12000, "not a language")).toBe("12,000");
    expect(writeWait(120, "not a language")).toBe("2 minutes");
  });

  test("#2527: the numbers of one sentence are written in one way", async () => {
    const t = await strings(en as Record<string, string>);
    expect(t("specs.rules.certainty.counts", { count: 8420, read: 8380, concluded: 0, confirmed: 40 })).toBe("8,420 rules: 8,380 read, 0 concluded, 40 confirmed");
    expect(t("specs.project.sources.counts", { count: 12000, withSource: 1040 })).toBe("1,040 of 12,000 requirements of the changes have a source.");
    expect(t("specs.releases.compare.requirementsSum", { added: 1200, changed: 3400, removed: 5600, renumbered: 7800 })).toBe("Requirements: 1,200 new, 3,400 changed, 5,600 removed, 7,800 with a new number");
    const de = await strings({ counts_other: "{{count}} Regeln: {{read}} gelesen" }, "de");
    expect(de("counts", { count: 8420, read: 8380 })).toBe("8.420 Regeln: 8.380 gelesen");
  });
});

/** Names that stand beside a quantity and are not one by their name: who uses them writes the number, where it is one. */
const NOT_BY_NAME: Record<string, string> = {
  number: "also the number of a pull request, a row or a version",
  n: "also the number of a version, a side or a round",
  current: "also the version that is there now",
  formatted: "written already",
  page: "the number of a page, as it stands on the page",
  last: "a line or a row of a file",
  to: "a line or a row of a file, or the end of a range",
  version: "a version",
  step: "also the name of a step",
  now: "also a value, as it is written in the document",
  after: "also a value, as it is written in the document",
  goal: "also a share",
  most: "also the end of a range that a person types, such as a year",
  amount: "money",
  asked: "money",
  budget: "money",
  cost: "money",
  spent: "money",
  capacity: "days of work, with their part",
  disk: "a size with its unit",
  size: "also a size with its unit",
  length: "a time",
  until: "a time",
  field: "a field",
  title: "a title",
  who: "words",
};

describe("#2527: every sentence of the product", () => {
  const PLACE = String.raw`\{\{\s*(\w+)\s*(,\s*\w+\s*)?\}\}`;
  const isWritten = (name: string, format: string | undefined) => format !== undefined || QUANTITY_NAMES.has(name);

  test("what stands beside a quantity is a quantity too: of 3 and 8 in \"3 of 8\" not one alone has separators", () => {
    const pair = new RegExp(`(?=${PLACE} of (?:the )?${PLACE})`, "g");
    const found = new Map<string, string>();
    for (const [key, text] of Object.entries(en as Record<string, string>)) {
      for (const [, a, formatOfA, b, formatOfB] of text.matchAll(pair)) {
        if (isWritten(a!, formatOfA) === isWritten(b!, formatOfB)) continue;
        const other = isWritten(a!, formatOfA) ? b! : a!;
        if (!(other in NOT_BY_NAME)) found.set(other, `${key}: ${text}`);
      }
    }
    expect([...found]).toEqual([]);
  });

  test("so are the parts of a sum: \"8 rules: 3 read, 5 confirmed\"", () => {
    const sum = new RegExp(`^${PLACE} [^:{}]+: (${PLACE} [^:{}]+)+$`);
    const found: string[] = [];
    for (const [key, text] of Object.entries(en as Record<string, string>)) {
      if (!sum.test(text)) continue;
      const names = [...text.matchAll(new RegExp(PLACE, "g"))];
      if (!isWritten(names[0]![1]!, names[0]![2])) continue;
      for (const [, name, format] of names) if (!isWritten(name!, format) && !(name! in NOT_BY_NAME)) found.push(`${name}, ${key}: ${text}`);
    }
    expect(found).toEqual([]);
  });

  test("a name is not on both lists, and none is on the second for nothing", () => {
    expect(Object.keys(NOT_BY_NAME).filter((name) => QUANTITY_NAMES.has(name))).toEqual([]);
    const all = Object.values(en as Record<string, string>).join("\n");
    expect(Object.keys(NOT_BY_NAME).filter((name) => !new RegExp(`\\{\\{\\s*${name}\\s*[,}]`).test(all))).toEqual([]);
  });
});
