import { describe, expect, test } from "bun:test";
import i18n from "i18next";
import { tHtml } from "../html";
import { quantityFormatter } from "../quantities";
import { i18nInitOptions } from "../setupI18n";
import { keepTypedValues } from "../typed-values";

const TEXTS = {
  given: "By the group {{group}}, since {{date}}, from {{name}}",
  twice: "{{name}} gave {{name}} to {{other}}",
  count_one: "{{count}} project of {{name}}",
  count_other: "{{count}} projects of {{name}}",
  none: "Nothing to fill in",
  missing: "{{name}} and {{nobody}}",
};

async function instance(keep = true) {
  const made = i18n.createInstance().use(quantityFormatter);
  await made.init({ ...i18nInitOptions(), detection: undefined, supportedLngs: false, lng: "en", resources: { en: { translation: TEXTS } }, keySeparator: false });
  return keep ? keepTypedValues(made) : made;
}

describe("what people typed, in a sentence", () => {
  test("a place in a value is text: nobody's name moves into it", async () => {
    const { t } = await instance();
    expect(t("given", { group: "Desk {{name}}", date: "today", name: "Olivia" })).toBe("By the group Desk {{name}}, since today, from Olivia");
    expect(t("given", { group: "{{name}}{{date}}{{group}}", date: "{{name}}", name: "{{group}}" })).toBe("By the group {{name}}{{date}}{{group}}, since {{name}}, from {{group}}");
    expect(t("twice", { name: "{{other}}", other: "{{name}}" })).toBe("{{other}} gave {{other}} to {{name}}");
  });

  test("without it i18next says something else, so the repair is still needed", async () => {
    const { t } = await instance(false);
    expect(t("given", { group: "Desk {{name}}", date: "today", name: "Olivia" })).toBe("By the group Desk Olivia, since today, from {{name}}");
  });

  test("every mixture of names comes out as it went in", async () => {
    const { t } = await instance();
    const parts = ["{{name}}", "{{", "}}", "{", "}", "{{group", "{{- date}}", "$t(given)", "$&", "$1", "<b>", "é", "😀", " ", "x"];
    let seed = 6;
    const next = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % below;
    for (let round = 0; round < 2_000; round++) {
      const [group, date, name] = [0, 1, 2].map(() => Array.from({ length: 1 + next(5) }, () => parts[next(parts.length)]).join("")) as [string, string, string];
      expect(t("given", { group, date, name })).toBe(`By the group ${group}, since ${date}, from ${name}`);
    }
  });

  test("numbers, plural forms, texts without places and missing values are as before", async () => {
    const [{ t }, { t: before }] = [await instance(), await instance(false)];
    expect(t("count", { count: 12000, name: "{{count}}" })).toBe("12,000 projects of {{count}}");
    expect(t("count", { count: 1, name: "Mia" })).toBe("1 project of Mia");
    expect(t("none")).toBe("Nothing to fill in");
    for (const values of [{ name: "Mia" }, { name: "Mia", nobody: undefined }, { name: null, nobody: 3 }]) expect(t("missing", values as never)).toBe(before("missing", values as never));
  });

  test("text that becomes HTML is still escaped", async () => {
    const { t } = await instance();
    expect(tHtml(t, "given", { group: "<b>{{name}}</b>", date: "today", name: "Olivia" })).toBe("By the group &lt;b&gt;{{name}}&lt;/b&gt;, since today, from Olivia");
  });
});
