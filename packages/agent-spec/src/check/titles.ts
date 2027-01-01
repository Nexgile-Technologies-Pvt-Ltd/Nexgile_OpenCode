/**
 * SAME_TITLE: what a person tells apart by its title has the same one: two choices of a field, two fields beside each other, two ways of a
 * step, and two actions, agents or workflows. The ids are different, so for a program everything is right.
 */
import { startOf } from '../cut/index.ts'
import { filePath, type DataSchema, type FormField, type ProblemPath } from '../schema/index.ts'
import { asRead } from '../signs/index.ts'
import { type Add, HERE } from './finding.ts'
import type { Known } from './known.ts'

interface Titled {
  id: string
  title: string
  path: ProblemPath
  file: string
}

export function checkTitles(known: Known, add: Add): void {
  const { pkg } = known
  /** One finding for each title that was there before, at the later one. */
  const tellApart = (things: readonly Titled[], what: string, who: string): void => {
    const seen = new Map<string, Titled>()
    for (const thing of things) {
      const { id, title, path, file } = thing
      const first = seen.get(asRead(title))
      if (!first) {
        seen.set(asRead(title), thing)
        continue
      }
      add({
        code: 'SAME_TITLE', file, path,
        message: `The ${what} "${first.id}" and "${id}" are both called "${startOf(title, 80)}". ${who} cannot tell them apart.`,
        fix: `Give "${id}" another title ${HERE}, or "${first.id}"${first.file === file ? '' : ` in ${first.file}`}: the words by which a person knows which one is meant.`,
      })
    }
  }

  const checkForm = (form: readonly FormField[], file: string, path: ProblemPath): void => {
    tellApart(form.map(({ id, label }, index) => ({ id, title: label, file, path: [...path, index, 'label'] })), 'fields', 'Whoever fills in the form')
    form.forEach((field, index) => {
      if (field.kind !== 'choice') return
      tellApart(field.options.map(({ value, label }, at) => ({ id: value, title: label, file, path: [...path, index, 'options', at, 'label'] })), 'choices', 'Whoever chooses')
    })
  }
  const checkFields = (fields: Readonly<Record<string, DataSchema>>, file: string, path: ProblemPath): void => {
    // a field without a title is shown by its name
    tellApart(Object.entries(fields).map(([name, { title }]) => ({ id: name, title: title ?? name, file, path: [...path, name, ...(title === undefined ? [] : ['title'])] })), 'fields', 'Whoever reads or types the values')
    for (const [name, field] of Object.entries(fields)) checkShape(field, file, [...path, name])
  }
  const checkShape = (shape: DataSchema | undefined, file: string, path: ProblemPath): void => {
    if (shape?.type === 'array') checkShape(shape.items, file, [...path, 'items'])
    if (shape?.type === 'object') checkFields(shape.properties, file, [...path, 'properties'])
  }

  for (const part of ['actions', 'agents', 'workflows'] as const) {
    tellApart(Object.values(pkg[part]).map(({ id, title }) => ({ id, title, file: filePath(part, id), path: ['title'] })), part, 'Whoever approves, stops or reads what was done')
  }
  for (const part of ['agents', 'workflows', 'reads', 'rules', 'actions'] as const) {
    for (const { id, input, output } of Object.values(pkg[part])) {
      const file = filePath(part, id)
      checkShape(input, file, ['input'])
      // the output of a workflow is a map of values, and not a shape
      if (part !== 'workflows') checkShape(output as DataSchema | undefined, file, ['output'])
    }
  }
  for (const { id, fields } of Object.values(pkg.objects)) checkFields(fields, filePath('objects', id), ['fields'])
  for (const workflow of Object.values(pkg.workflows)) {
    const file = filePath('workflows', workflow.id)
    for (const { step, path } of known.stepsOf(workflow)) {
      if (step.kind === 'ask') checkForm(step.form, file, [...path, 'form'])
      if (step.kind === 'classify') tellApart(step.classes.map(({ id, title }, index) => ({ id, title, file, path: [...path, 'classes', index, 'title'] })), 'classes', 'Whoever reads what was decided')
      if (step.kind === 'choose' || step.kind === 'parallel') {
        tellApart(step.branches.map(({ id, title }, index) => ({ id, title: title ?? id, file, path: [...path, 'branches', index, 'title'] })), 'ways', 'Whoever reads which way a case went')
      }
    }
  }
}
