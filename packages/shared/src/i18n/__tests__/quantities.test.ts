import { describe, expect, test } from "bun:test";
import i18n from "i18next";
import { i18nInitOptions } from "../setupI18n";
import { quantityFormatter, writeQuantity } from "../quantities";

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

  test("a language that does not exist reads as English", () => {
    expect(writeQuantity(12000, "not a language")).toBe("12,000");
  });
});
