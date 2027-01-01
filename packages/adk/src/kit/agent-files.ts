/** Files that an agent writes, in code (docs/agents/written-files.md#files-that-an-agent-writes). */
import type { KindOfAgent, TemplateKind, WrittenKind } from '@nexgile/agent-spec/schema'
import { dataOf, type Described, type FieldSpec, type Shape } from './data.ts'
import { DescriptionError, inWords, isGroup, needs, only, said, type Compiler, type Ref } from './entry.ts'
import { describing, passedOn, root, runRoot, templateText, touch, type AnyExpr, type Language, type ObjectExpr, type RunExpr } from './expr.ts'
import type { Sent } from './map.ts'
import { type JsonOfFile, type PageRulesOfFile, pageRulesOf, type TemplateEntry } from './written-files.ts'

/** A template that an agent fills. It writes the places that begin with "free", and a program everything else. */
export interface TemplateOfAgent<Kind extends TemplateKind = TemplateKind> {
  /** The template, as `template()` gave it. */
  template: Ref<TemplateEntry<Kind>>
  /** What the file is called, without its ending. When the agent writes it once more in the same case, that is the next version of it. */
  name: string | AnyExpr
  /** What a program fills the places with, out of the input of the agent and the run. A place `{{free letter}}` that is not named here is what the agent writes. */
  with?: { readonly [name: string]: Sent | undefined }
  /** `'pdf'`: a PDF of the filled template, with the filled template beside it. */
  as?: Kind | 'pdf'
  /** Of a page of HTML. */
  html?: Kind extends 'html' ? PageRulesOfFile : undefined
}
/** A file of JSON for another program. The agent gives the values, and a program looks at each of them before anything is written. */
export interface DataOfAgent extends JsonOfFile {
  /** What the file is, such as `'turnover'`. The agent gets the tool `write-turnover` for it. */
  id: string
  /** What the file is called, without its ending. */
  name: string | AnyExpr
  /** What the file is for. The agent reads it. */
  description?: string
  /** What the other program expects. The agent hears each place that does not fit, and nothing is written until all of it does. */
  shape: FieldSpec
  /** Fields of the shape that a program fills, out of the input of the agent and the run. The agent cannot change them. */
  with?: { readonly [name: string]: Sent | undefined }
}
type AnyTemplate = { [Kind in TemplateKind]: TemplateOfAgent<Kind> }[TemplateKind]

export interface WriteFilesSpec<I extends Shape = Shape> {
  /** The kinds of files that it writes in its own words: a text as `'docx'`, `'pdf'`, `'pptx'`, `'html'`, `'md'` or `'txt'`, and a table as `'xlsx'` or `'csv'`. With `'picture'`, a model makes pictures for it, where the settings of the area name one for the role `picture`. */
  kinds?: readonly KindOfAgent[]
  /** The templates that it fills, each with a tool of its own: `({ input }) => [{ template: claimLetter, name: 'Letter', with: { order: input.order } }]`. */
  templates?: readonly AnyTemplate[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly AnyTemplate[])
  /** The files of JSON that it writes for a program, each with a tool of its own: `({ input }) => [{ id: 'turnover', name: 'Turnover', shape: { total: 'decimal' } }]`. */
  data?: readonly DataOfAgent[] | ((values: { input: ObjectExpr<I>; run: RunExpr }) => readonly DataOfAgent[])
  /** How numbers and days are written: `'de'` for 1.234,50. As in the data when nothing is said. */
  language?: Language
}

/** The field `write_files`, as it stands in the file of the agent. */
export function agentFilesOf(spec: unknown, input: Described<Shape> | undefined, id: string, compiler: Compiler): object {
  if (!isGroup(spec)) throw new DescriptionError(`"writeFiles" says which files the agent writes: { kinds: ['docx'] } for its own words, { templates: [{ template: claimLetter, name: 'Letter' }] } for files of the package. This is ${inWords(spec)}.`)
  only(spec, '"writeFiles"', ['kinds', 'templates', 'data', 'language'])
  const listOf = (list: unknown): unknown =>
    typeof list === 'function' ? describing(() => (list as (values: object) => unknown)({ input: root('input', input ?? {}, `the input of the agent "${id}"`), run: runRoot() }), touch) : list
  const { kinds, language } = spec
  const [templates, data] = [listOf(spec.templates), listOf(spec.data)]
  if (kinds !== undefined && !Array.isArray(kinds)) throw new DescriptionError(`"writeFiles.kinds" is a list: ['docx', 'xlsx']. This is ${inWords(kinds)}.`)
  if (templates !== undefined && !Array.isArray(templates)) throw new DescriptionError(`"writeFiles.templates" is a list, or a function that gives one: ({ input }) => [{ template: claimLetter, name: 'Letter', with: { order: input.order } }]. This is ${inWords(templates)}.`)
  if (data !== undefined && !Array.isArray(data)) throw new DescriptionError(`"writeFiles.data" is a list, or a function that gives one: ({ input }) => [{ id: 'turnover', name: 'Turnover', shape: { total: 'decimal' } }]. This is ${inWords(data)}.`)
  return said({
    kinds: kinds && [...kinds],
    templates: (templates as unknown[] | undefined)?.map((one, index) => {
      const where = `writeFiles.templates[${index}]`
      if (!isGroup(one)) throw new DescriptionError(`"${where}" is a template with a name for the file: { template: claimLetter, name: 'Letter' }. This is ${inWords(one)}.`)
      only(one, `"${where}"`, ['template', 'name', 'with', 'as', 'html'])
      if (one.with !== undefined && !isGroup(one.with)) throw new DescriptionError(`"${where}.with" holds the values by the name of their place: { order: input.order }. This is ${inWords(one.with)}.`)
      return said({
        template: compiler.use(one.template as Ref<TemplateEntry>, `${where}.template`, 'templates').id,
        name: templateText(one.name, `${where}.name`),
        with: one.with === undefined ? undefined : passedOn(one.with, `${where}.with`),
        as: one.as,
        html: pageRulesOf(one.html, `"${where}.html"`),
      })
    }),
    data: (data as unknown[] | undefined)?.map((one, index) => {
      const where = `writeFiles.data[${index}]`
      if (!isGroup(one)) throw new DescriptionError(`"${where}" is a file with its shape: { id: 'turnover', name: 'Turnover', shape: { total: 'decimal' } }. This is ${inWords(one)}.`)
      only(one, `"${where}"`, ['id', 'name', 'description', 'shape', 'with', 'as', 'amounts', 'layout'])
      needs(one, 'id', 'name', 'shape')
      if (one.with !== undefined && !isGroup(one.with)) throw new DescriptionError(`"${where}.with" holds the values by the name of their field: { month: input.month }. This is ${inWords(one.with)}.`)
      return said({
        id: one.id,
        name: templateText(one.name, `${where}.name`),
        description: one.description,
        shape: dataOf(one.shape as FieldSpec),
        with: one.with === undefined ? undefined : passedOn(one.with, `${where}.with`),
        as: one.as,
        amounts: one.amounts,
        layout: one.layout,
      })
    }),
    language,
  })
}
