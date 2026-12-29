/**
 * What people typed stays as they typed it, also when it holds a place of a text (FIN-3).
 *
 * i18next puts one value after the other into a sentence, and each time into the first place of that name that it finds. A group with the name
 * "Desk {{name}}" made "By the group {{group}}, from {{name}}" say that somebody else gave the right: the next value went into the name of the
 * group, and the sentence kept its own place empty. Here a `{{` in a value is no place while the sentence is put together, and is there again
 * at its end.
 */
import type { i18n } from "i18next";

/** As long as `{{`, because i18next counts the characters of a value. Unicode keeps these two for a program's own use, never for text. */
const MARK = "\uFDD0\uFDD1";

const isOpen = (value: unknown): value is string => typeof value === "string" && value.includes("{{");

function marked(values: unknown): unknown {
  if (typeof values !== "object" || values === null || !Object.values(values).some(isOpen)) return values;
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, isOpen(value) ? value.replaceAll("{{", MARK) : value]));
}

/** Makes `t()` of this instance keep the values as they are. Once for each instance, after its `init`. */
export function keepTypedValues<Instance extends i18n>(instance: Instance): Instance {
  const { interpolator } = instance.services;
  const interpolate = interpolator.interpolate.bind(interpolator);
  interpolator.interpolate = (text, values, language, options) => {
    const kept = marked(values);
    const said = interpolate(text, kept as object, language, options);
    return kept === values ? said : said.replaceAll(MARK, "{{");
  };
  return instance;
}
