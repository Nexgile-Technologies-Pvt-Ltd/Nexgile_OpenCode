/** A component, a model or an integration block as the rows of a table (SGN-3), the same in every file format. */
import type { DesignBlock } from '@nexgile/spec-model/design-blocks'
import type { DocFileWords } from './content.ts'

export interface DesignRows {
  /** What kind of block it is, and its name. */
  head: [string, string]
  rows: [string, string][]
}

const named = (label: string, value: string | readonly string[] | null): [string, string][] => {
  const text = value === null || typeof value === 'string' ? value : value.join('\n')
  return text ? [[label, text]] : []
}

/** One reader for each kind: a new kind of design block without one fails the type check. */
const READERS: { [K in DesignBlock['kind']]: (block: Extract<DesignBlock, { kind: K }>, words: DocFileWords) => DesignRows } = {
  component: (b, w) => ({
    head: [w.component, b.name],
    rows: [
      ...named(w.title, b.title ?? null),
      ...named(w.part, b.part ? w.parts[b.part] : null),
      ...named(w.partOf, b.partOf ?? null),
      ...named(w.concludedFrom, b.concludedFrom ?? null),
      ...named(w.responsibility, b.responsibility),
      ...named(w.interfaces, b.interfaces),
      ...named(w.dependsOn, b.dependsOn.map((on) => [on, b.dependsFor?.find((d) => d.on === on)?.word].filter((v) => v !== undefined).join(': '))),
      ...named(w.code, b.code ?? null),
      ...named(w.owner, b.owner),
    ],
  }),
  model: (b, w) => ({ head: [w.model, b.name], rows: b.fields.map((f) => [f.name, f.note ? `${f.type}\n${f.note}` : f.type]) }),
  integration: (b, { integration: w, integrationName }) => ({
    head: [integrationName, b.name],
    rows: [
      ...named(w.purpose, b.purpose),
      ...named(w.owner, b.owner),
      ...named(w.contact, b.contact),
      ...named(w.contract, b.contract),
      ...named(w.signIn, b.signIn),
      ...named(w.testSystem, b.testSystem),
      ...named(w.testData, b.testData),
      ...named(w.limits, b.limits),
      ...named(w.personalData, b.personalData),
      ...named(w.whenSlow, b.whenSlow),
      ...named(w.whenWrong, b.whenWrong),
      ...named(w.whenDown, b.whenDown),
      ...named(w.costs, b.costs),
      ...named(w.contractEnd, b.contractEnd),
      ...named(w.found, b.found.map((f) => `${f.date}: ${f.note}`)),
    ],
  }),
}

export function designRows(block: DesignBlock, words: DocFileWords): DesignRows {
  const read = READERS[block.kind] as (block: DesignBlock, words: DocFileWords) => DesignRows
  return read(block, words)
}
