/**
 * Files that steps and agents write (docs/agents/written-files.md): whether each template can be filled, and whether the data for it fits the places
 * in it. The check fills nothing: it compares the places with the types of the data, as they are known before a run.
 */
import { bytesOfWords } from '../files/bytes.ts'
import type { PackageMemory } from '../files/memory.ts'
import { checkExpression, checkValue, type ExprType, sayType } from '../expr/index.ts'
import { checkPlaces, type Content, freeNames, htmlRules, lossesOf, type OutKind, type PlaceFinding, readContent, readTemplate, type TakenOut, type Template, textOfBlocks, unusedNames, withTexts } from '../file-templates/index.ts'
import type { Place } from '../places/index.ts'
import { filePath, kindOfTemplate, KINDS_OF_WAY, kindToWrite, type PageRules, pathText, type ProblemPath, type WriteFileStep, type WrittenKind } from '../schema/index.ts'
import { type Add, HERE, listed } from './finding.ts'
import type { Known } from './known.ts'
import { closest } from '../expr/problem.ts'

const NOTHING: ExprType = { kind: 'object', fields: {} }
const REFERENCE = /\$\{\s*(?:input|output|item|steps|run|kept)\b[^{}]*\}/
/** Signs that the name of a file cannot have on every system. */
const NOT_IN_A_NAME = /[\\/:*?"<>|\u0000-\u001f]/

export class WrittenFiles {
  /** The templates that were looked through, with the rules of a page, and what was said about them. */
  private readonly looked = new Set<string>()
  /** What the places of a template or a text can use, by the file and the path of the step or of the entry of an agent. */
  private readonly data = new Map<string, ExprType>()
  private readonly rows = new Map<string, ExprType>()
  private readonly known: Known
  private readonly add: Add
  private readonly memory: PackageMemory | undefined

  constructor(known: Known, add: Add, memory?: PackageMemory) {
    this.known = known
    this.add = add
    this.memory = memory
  }

  /** Takes each place of the package, as `checkExpressions` finds them. */
  see({ file, ...place }: Place & { file: string }): void {
    if (!file.startsWith('workflows/') && !file.startsWith('agents/')) return
    const key = `${file} ${pathText(place.path.slice(0, -1))}`
    const field = place.path.at(-1)
    if (place.form === 'value' && field === 'with') this.data.set(key, checkValue(place.value, place.types).type)
    if (place.form === 'expression' && field === 'rows') this.rows.set(key, checkExpression(place.text, place.types).type ?? { kind: 'unknown' })
  }

  /** Runs after every place was seen. */
  check(): void {
    const templates = new Map(Object.entries(this.known.pkg.templates).map(([id, words]) => [id, this.template(id, words)]))
    for (const [id, { problems, along }] of templates) {
      for (const { where, message } of problems) {
        this.add({ code: 'TEMPLATE_BROKEN', file: filePath('templates', id), path: [], message: `${where === '' ? '' : `In “${where}”: `}${message}`, fix: `Open ${filePath('templates', id)} in ${PROGRAMS[kindOfTemplate(id)!]}, correct it there and save it.` })
      }
      for (const { message, fix } of along()) this.add({ code: 'GOES_ALONG', file: filePath('templates', id), path: [], message, fix })
    }
    const used = new Set<string>()
    for (const workflow of Object.values(this.known.pkg.workflows)) {
      const file = filePath('workflows', workflow.id)
      for (const { step, path } of this.known.stepsOf(workflow)) {
        if (step.kind !== 'write-file') continue
        if (step.template !== undefined) used.add(step.template)
        this.name(step.name, kindToWrite(step), `The step`, file, path)
        const key = `${file} ${pathText(path)}`
        const data = this.data.get(key) ?? NOTHING
        const template = step.template === undefined ? undefined : templates.get(step.template)
        if (template && template.problems.length === 0) {
          this.places(withOf('step', step.id), file, [...path, 'with'], template, data, { from: filePath('templates', step.template!), at: () => [...path, 'template'], rules: step.html })
          this.losses(step.template!, step.html)
        }
        if (step.content !== undefined) this.content(step, step.content, file, path, data, () => [...path, 'content'])
        if (step.blocks !== undefined) {
          const { text, blockWith } = textOfBlocks(step.blocks, data)
          this.content(step, text, file, path, data, (words) => { const at = blockWith(words); return at === null ? [...path, 'blocks'] : [...path, 'blocks', at] })
        }
        if (step.rows !== undefined) this.table(step, file, path, this.rows.get(key))
      }
    }
    for (const { id, write_files } of Object.values(this.known.pkg.agents)) {
      const file = filePath('agents', id)
      for (const [index, { id: of, name: called, as = 'json' }] of (write_files?.data ?? []).entries()) this.name(called, as, `The agent`, file, ['write_files', 'data', index], of)
      for (const [index, { template: name, name: called, as, html }] of (write_files?.templates ?? []).entries()) {
        used.add(name)
        const path = ['write_files', 'templates', index]
        this.name(called, as ?? kindOfTemplate(name) ?? 'docx', 'The agent', file, path)
        const template = templates.get(name)
        if (!template || template.problems.length > 0) continue
        const data = this.data.get(`${file} ${pathText(path)}`) ?? NOTHING
        this.places(withOf('agent', id), file, [...path, 'with'], template, withTexts(data, freeNames(template.places, data)), { from: filePath('templates', name), at: () => [...path, 'template'], rules: html })
        this.losses(name, html)
      }
    }
    if ([...this.known.broken].some((file) => file.startsWith('workflows/') || file.startsWith('agents/'))) return
    for (const id of templates.keys()) {
      if (used.has(id)) continue
      this.add({ code: 'TEMPLATE_UNUSED', file: filePath('templates', id), path: [], message: `No step and no agent uses the template "${id}".`, fix: `Take the file ${filePath('templates', id)} away, or name it in a step of the kind "write-file" or in "write_files" of an agent.` })
    }
  }

  private template(id: string, words: string): Template {
    const bytes = this.known.files?.get(filePath('templates', id))
    const known = bytes && this.memory?.templates.get(bytes)
    if (known) return known
    const template = readTemplate(kindOfTemplate(id)!, bytes ?? bytesOfWords(words))
    if (bytes) this.memory?.templates.set(bytes, template)
    return template
  }

  /**
   * What a page would lose of its template, each finding once for a template. What stays with the rules of one step can be taken out with those of another
   * one, so each way in which the template is used is looked at.
   */
  private losses(id: string, rules: PageRules | undefined): void {
    if (kindOfTemplate(id) !== 'html') return
    const key = `${id} ${JSON.stringify(rules ?? {})}`
    if (this.looked.has(key)) return
    this.looked.add(key)
    const file = filePath('templates', id)
    const { out, withoutWords, problems } = lossesOf(this.known.pkg.templates[id]!, htmlRules(rules))
    // a place in a script is a mistake only where the script stays
    for (const { where, message } of problems) this.once({ code: 'TEMPLATE_BROKEN', file, path: [], message: `In “${where}”: ${message}`, fix: `Correct it in ${file}.` })
    for (const one of out) this.once({ code: 'TAKEN_OUT_OF_PAGE', file, path: [], message: `In line ${one.line}: ${sayOut(one)}`, fix: FIX_OUT[one.what] })
    for (const line of withoutWords) this.once({ code: 'PICTURE_WITHOUT_WORDS', file, path: [], message: `In line ${line}: the picture has no "alt", and whoever cannot see it hears nothing of it.`, fix: `Write what is on it, alt="…", or alt="" for a picture that only decorates.` })
  }

  private once(problem: Parameters<Add>[0]): void {
    const key = `${problem.code} ${problem.file} ${problem.message}`
    if (!this.looked.has(key)) this.add(problem)
    this.looked.add(key)
  }

  /** `at`: where the words of a problem stand. */
  private content(step: WriteFileStep, text: string, file: string, path: ProblemPath, data: ExprType, at: (words: string) => ProblemPath): void {
    const reference = REFERENCE.exec(text)?.[0]
    if (reference !== undefined) {
      this.add({
        code: 'PLACE_NOT_FILLED', file, path: at(reference), message: `"${reference}" stays in the document as it stands here. A document has places with names, and "with" says what they are filled with.`,
        fix: `Write a name such as {{${nameFor(reference)}}} in its place ${HERE}, and "${nameFor(reference)}: ${reference}" into "with" of the step "${step.id}".`,
      })
    }
    const content = readContent(text)
    for (const { where, message } of content.problems) this.add({ code: 'TEMPLATE_BROKEN', file, path: at(where), message: `${where === '' ? '' : `In “${where}”: `}${message}`, fix: `Correct the text ${HERE}.` })
    if (content.problems.length === 0) this.places(withOf('step', step.id), file, [...path, 'with'], content, data, { from: null, at, rules: step.html })
  }

  /** `given`: the words for where the data for the places stand, and `filled` is that place. `from`: the file of the template, or null when the text stands in the step itself. */
  private places(given: string, file: string, filled: ProblemPath, { places }: Pick<Template | Content, 'places'>, data: ExprType, { from, at, rules }: { from: string | null; at: (words: string) => ProblemPath; rules: PageRules | undefined }): void {
    // a list in ten places of a template is one mistake
    const said = new Set<string>()
    for (const finding of checkPlaces(places, data, { onlyFiles: rules?.pictures_from === undefined })) {
      if (said.has(finding.message)) continue
      said.add(finding.message)
      this.add({
        code: finding.code === 'may_be_missing' ? 'PLACE_MAY_BE_EMPTY' : 'PLACE_NOT_FILLED', file, path: at(finding.where),
        message: `In ${from === null ? '' : `${from}, in `}“${finding.where}”: ${finding.message}`,
        fix: fixOf(finding, given, from),
      })
    }
    const unused = unusedNames(places, data)
    if (unused.length > 0) {
      this.add({
        code: 'VALUE_NOT_PLACED', file, path: [...filled, unused[0]!],
        message: `No place ${from === null ? 'of the text' : `of ${from}`} uses ${listed(unused)}.`,
        fix: `Take ${unused.length === 1 ? 'it' : 'them'} out of "with" ${HERE}, or write a place such as {{${unused[0]}}} into ${from ?? 'the text'}.`,
      })
    }
  }

  private table(step: WriteFileStep, file: string, path: ProblemPath, rows: ExprType | undefined): void {
    if (rows?.kind !== 'list' || rows.of.kind === 'unknown') return
    const { of } = rows
    if (of.kind !== 'object') {
      this.add({ code: 'WRONG_COLUMNS', file, path: [...path, 'rows'], message: `An entry of this list is ${sayType(of)}, and a row needs fields: one for each column.`, fix: `Give a list ${HERE} whose entries have fields. A step of the kind "data" makes one, with "each" and "fields".` })
      return
    }
    const names = Object.keys(of.fields)
    for (const [index, { field }] of (step.columns ?? []).entries()) {
      if (Object.hasOwn(of.fields, field)) continue
      const near = closest(field, names)
      this.add({ code: 'WRONG_COLUMNS', file, path: [...path, 'columns', index, 'field'], message: `An entry of the list has no field "${field}". It has ${listed(names)}.`, fix: `Write ${near === null ? 'one of its fields' : `"${near}"`} ${HERE}.` })
    }
    for (const field of (step.columns?.map((column) => column.field) ?? names).filter((name) => Object.hasOwn(of.fields, name))) {
      const { type } = of.fields[field]!
      if (type.kind !== 'list' && type.kind !== 'object') continue
      this.add({ code: 'WRONG_COLUMNS', file, path: [...path, 'rows'], message: `"${field}" is ${type.kind === 'list' ? 'a list' : 'a group of fields'} in each entry, and a cell holds one value.`, fix: `Name the columns that you want under "columns" ${HERE}, or make a field with one value of it in a step of the kind "data".` })
    }
  }

  private name(name: string, kind: WrittenKind, who: string, file: string, path: ProblemPath, of?: string): void {
    const fixed = name.replace(/\$\{[^{}]*\}/g, '')
    const at = [...path, 'name']
    const sign = NOT_IN_A_NAME.exec(fixed)?.[0]
    if (sign !== undefined) this.add({ code: 'FILE_NAME_CHANGED', file, path: at, message: `The name of a file cannot have ${sign < ' ' ? 'a new line' : `the sign ${sign}`} on every system. The Runtime writes "-" in its place.`, fix: `Write the name without it ${HERE}.` })
    const ending = /\.(docx?|xlsx?|pptx?|pdf|md|txt|csv|html?|jsonl?|xml)$/i.exec(name)?.[1]
    if (ending !== undefined && ending.toLowerCase() !== kind) this.add({ code: 'FILE_NAME_CHANGED', file, path: at, message: `${who} writes a file of the kind "${kind}", and its name ends with ".${ending}". It would be called "${name}.${kind}".`, fix: `Take the ending out of the name ${HERE}${of === undefined || KINDS_OF_WAY.value.some((one) => one === ending.toLowerCase()) ? `, or write "as: ${ending.toLowerCase()}" when you want such a file` : ''}.` })
  }
}

const SAID_OUT: Record<OutKind, string> = {
  script: 'a script', frame: 'a frame with another page', form: 'a form or a field of one', style: 'a style that fetches something or covers other things', picture: 'a picture from outside', address: 'an address that a browser would open by itself', link: 'a link that leads nowhere safe', other: 'something that has no place in a file',
}
const sayOut = ({ what, text, times }: TakenOut): string => `${SAID_OUT[what]} will not be in the file${times > 1 ? `, ${times} times` : ''}: ${text}`
const FIX_OUT: Record<OutKind, string> = {
  script: 'Take it out of the template. If people need it, write "html: { scripts: true }" where the template is named: then whoever approves this package approves the script.',
  frame: 'Take it out of the template, and write a link in its place.',
  form: 'Take it out of the template, and write a link to a page with the form.',
  style: 'Take it out of the template. What the page needs has to stand in it.',
  picture: 'Give the picture as a file of the case, with a place such as src="{{photo}}". Or name its server where the template is named: "html: { pictures_from: [pictures.example.com] }".',
  address: 'Take it out of the template. What the page needs has to stand in it.',
  link: 'Write an address that begins with "https:", "mailto:" or "tel:".',
  other: 'Take it out of the template.',
}

const withOf = (who: 'step' | 'agent', id: string): string => `"with" of the ${who} "${id}"`

const PROGRAMS = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint', html: 'an editor', xml: 'an editor' } as const

/** The last name of a reference: "amount" for `${steps.read.output.amount}`. */
const nameFor = (reference: string): string => [...reference.matchAll(/[A-Za-z_]\w*/g)].at(-1)?.[0] ?? 'value'

function fixOf({ code, message }: PlaceFinding, given: string, from: string | null): string {
  const where = from ?? 'the text'
  if (code === 'may_be_missing') return `Put the marks around it in ${where}, or let ${given} always have a value.`
  const near = /Do you mean "([^"]+)"\?/.exec(message)?.[1]
  if (code === 'unknown_name') return near === undefined ? `Add the value to ${given} ${HERE}, or take the place out of ${where}.` : `Write "${near}" in ${where}, or change the name in ${given}.`
  return `Correct the place in ${where}, or give it another value in ${given} ${HERE}.`
}
