/** A step `data` in a small workflow, checked and calculated as the Runtime does it. */
import { parse } from 'yaml'
import type { CheckedExpression, ExprType, ExprValues, Json } from '../../expr/index.ts'
import { checkExpressions, checkPlace, placesOfWorkflow, type PackageExprProblem } from '../../places/index.ts'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import { type AgentPackage, type DataStep, type Workflow, WorkflowSchema } from '../../schema/index.ts'
import { calculateResults, resultsAtOnce, type Calculated, type Calculation } from '../index.ts'

const LINE = '{ type: object, properties: { part: { type: string }, plant: { type: string }, quantity: { type: integer }, price: { type: string, format: decimal, currency_field: currency }, currency: { type: string }, note: { type: string } }, required: [part, plant, quantity] }'
const INPUT = `{ type: object, required: [lines, names, text, free], properties: {
  lines: { type: array, items: ${LINE}, maxItems: 1000 }, names: { type: array, items: { type: string } }, text: { type: string }, note: { type: string },
  file: { type: string, format: file }, files: { type: array, items: { type: string, format: file }, maxItems: 5 },
  total: { type: string, format: decimal, currency_field: currency }, currency: { type: string }, free: { type: object, properties: {} } } }`
const base = fixture('orders')

/** The workflow `w` with the step `made`, whose results are written here. */
export const workflowWith = (results: string, more = ''): Workflow => WorkflowSchema.parse(parse(`
id: w
title: W
time_zone: Europe/Berlin
deadline: 5d
case: { key: "\${input.text}" }
triggers: [{ id: by-hand, kind: manual }]
input: ${INPUT}
steps:
  - id: made
    title: Made
    kind: data
    results:
${results.trim().split('\n').map((line) => `      ${line}`).join('\n')}
${more}`))
export const packageWith = (workflow: Workflow): AgentPackage => ({ ...base, workflows: { w: workflow }, tests: {} })
export const stepOf = (workflow: Workflow) => workflow.steps[0] as DataStep & { id: string }

/** What the check says about it: `error results.sum: …` */
export const said = (results: string, more?: string): string[] => {
  const workflow = workflowWith(results, more)
  return checkExpressions(packageWith(workflow)).filter(({ file }) => file === 'workflows/w.yaml').map(({ severity, path, message }: PackageExprProblem) => `${severity} ${path.join('.').replace('steps.0.', '')}: ${message}`)
}

/** The type that each expression has, by its place. */
export const typesOf = (results: string): Record<string, ExprType | undefined> => {
  const workflow = workflowWith(results)
  return Object.fromEntries(placesOfWorkflow(workflow, packageWith(workflow)).flatMap((place) => {
    const { checked } = checkPlace(place)
    return place.form === 'expression' && checked?.form === 'expression' ? [[place.path.slice(2).join('.'), checked.checked.type]] : []
  }))
}

export const START = { lines: [{ part: 'A', plant: 'North', quantity: 2, price: '3.00', currency: 'EUR' }, { part: 'B', plant: 'South', quantity: 1 }, { part: 'A', plant: 'South', quantity: 5, price: '3.00', currency: 'EUR' }], names: ['a', 'b'], text: '{"a": 1}', free: {} }

/** Calculates them. `input` replaces fields of START. */
export const work = (results: string, input: Record<string, unknown> = {}, more: Partial<ExprValues> = {}): Calculation => {
  const workflow = workflowWith(results)
  const checked = new Map<string, CheckedExpression>()
  for (const place of placesOfWorkflow(workflow, packageWith(workflow))) {
    const done = checkPlace(place)
    if (done.checked?.form === 'expression') checked.set(place.path.slice(2).join('.'), done.checked.checked)
  }
  return calculateResults(stepOf(workflow), (path) => {
    const found = checked.get(path.join('.'))
    if (!found) throw new Error(`no expression at ${path.join('.')}: ${said(results).join(' | ')}`)
    return found
  }, { input: { ...START, ...input } as Json, ...more })
}
export const calculated = (...args: Parameters<typeof work>): Calculated => resultsAtOnce(work(...args))
/** The results, or `code at place: message`. */
export const got = (...args: Parameters<typeof work>): unknown => {
  const outcome = calculated(...args)
  return outcome.ok ? outcome.value : `${outcome.problem.code} at ${outcome.problem.path.join('.')}: ${outcome.problem.message}`
}
