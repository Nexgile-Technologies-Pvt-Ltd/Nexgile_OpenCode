/** Files that an agent writes, in code (docs/agents/written-files.md#files-that-an-agent-writes). */
import type { KindOfAgent, TemplateKind, WrittenKind } from '@nexgile/agent-spec/schema'
import type { Described, Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, only, said, type Compiler, type Ref } from './entry.ts'
import { describing, passedOn, root, runRoot, templateText, touch, type AnyExpr, type Language, type ObjectExpr, type RunExpr } from './expr.ts'
import type { Sent } from './map.ts'
import type { TemplateEntry } from './written-files.ts'

/** A template that an agent fills. It writes the places that begin with "free", and a program everything else. */
export interface TemplateOfAgent<Kind extends TemplateKind = TemplateKind> {
  /** The template, as `template()` gave it. */
  template: Ref<TemplateEntry<Kind>>
  /** What the file is called, without its ending. When the agent writes it once more in the same case, that is the next version of it. */
  name: string | AnyExpr
  /** What a program fills the places with, out of the input of the agent and the run. A place `{{free letter}}` that is not named here is what the agent writes. */
  with?: { readonly [name: string]: Sent }
  /** `'pdf'`: a PDF of the filled template, with the filled template beside it. */
  as?: Kind | 'pdf'
}
type AnyTemplate = { [Kind in TemplateKind]: TemplateOfAgent<Kind> }[TemplateKind]

export interface WriteFilesSpec<I extends Shape = Shape> {
  /** The kinds of files that it writes in its own words: a text as `'docx'`, `'pdf'`, `'pptx'`, `'md'` or `'txt'`, and a table as `'xlsx'` or `'csv'`. With `'picture'`, a model makes pictures for it, where the settings of the area name one for the role `picture`. */
  kinds?: readonly KindOfAgent[]
  /** The templates that it fills, each with a tool of its own: `({ input }) => [{ template: claimLetter, name: 'Letter', with: { order: input.order } }]`. */
  templates?: readonly AnyTemplate[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly AnyTemplate[])
  /** How numbers and days are written: `'de'` for 1.234,50. As in the data when nothing is said. */
  language?: Language
}

/** The field `write_files`, as it stands in the file of the agent. */
export function agentFilesOf(spec: unknown, input: Described<Shape> | undefined, id: string, compiler: Compiler): object {
  if (!isGroup(spec)) throw new DescriptionError(`"writeFiles" says which files the agent writes: { kinds: ['docx'] } for its own words, { templates: [{ template: claimLetter, name: 'Letter' }] } for files of the package. This is ${inWords(spec)}.`)
  only(spec, '"writeFiles"', ['kinds', 'templates', 'language'])
  const { kinds, language } = spec
  const templates = typeof spec.templates === 'function' ? describing(() => (spec.templates as (values: object) => unknown)({ input: root('input', input ?? {}, `the input of the agent "${id}"`), run: runRoot() }), touch) : spec.templates
  if (kinds !== undefined && !Array.isArray(kinds)) throw new DescriptionError(`"writeFiles.kinds" is a list: ['docx', 'xlsx']. This is ${inWords(kinds)}.`)
  if (templates !== undefined && !Array.isArray(templates)) throw new DescriptionError(`"writeFiles.templates" is a list, or a function that gives one: ({ input }) => [{ template: claimLetter, name: 'Letter', with: { order: input.order } }]. This is ${inWords(templates)}.`)
  return said({
    kinds: kinds && [...kinds],
    templates: (templates as unknown[] | undefined)?.map((one, index) => {
      const where = `writeFiles.templates[${index}]`
      if (!isGroup(one)) throw new DescriptionError(`"${where}" is a template with a name for the file: { template: claimLetter, name: 'Letter' }. This is ${inWords(one)}.`)
      only(one, `"${where}"`, ['template', 'name', 'with', 'as'])
      if (one.with !== undefined && !isGroup(one.with)) throw new DescriptionError(`"${where}.with" holds the values by the name of their place: { order: input.order }. This is ${inWords(one.with)}.`)
      return said({
        template: compiler.use(one.template as Ref<TemplateEntry>, `${where}.template`, 'templates').id,
        name: templateText(one.name, `${where}.name`),
        with: one.with === undefined ? undefined : passedOn(one.with, `${where}.with`),
        as: one.as,
      })
    }),
    language,
  })
}
