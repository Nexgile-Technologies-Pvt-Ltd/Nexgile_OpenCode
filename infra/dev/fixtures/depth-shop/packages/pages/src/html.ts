/** HTML with every value escaped. What `html` made is put in as it is. */
export class Html {
  constructor(readonly text: string) {}
}

const escaped = (value: string): string => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

type Value = Html | string | number | null | undefined | false | readonly Value[]

const written = (value: Value): string =>
  value === null || value === undefined || value === false ? '' : value instanceof Html ? value.text : Array.isArray(value) ? value.map(written).join('') : escaped(String(value))

export function html(parts: TemplateStringsArray, ...values: Value[]): Html {
  return new Html(parts.reduce((all, part, i) => all + part + (i < values.length ? written(values[i]) : ''), ''))
}
