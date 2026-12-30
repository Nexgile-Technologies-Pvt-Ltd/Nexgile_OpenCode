/**
 * What a step `keep-in-knowledge` says about the documents that it brings (docs/agents/knowledge-bases.md): whether each of them has a key of its own,
 * and whether a field has something that a document can have. That its connection is a knowledge base says `names.ts`.
 */
import { checkValue, type ExprType } from '../expr/index.ts'
import type { Place } from '../places/index.ts'
import { filePath, listsInside, pathText, walkSteps, type StepPath } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known, PlacedStep } from './known.ts'

const REFERENCE = /\$\{([^{}]*)\}/g
/** What can stand in a field of a document, alone or in a list. */
const PLAIN: ReadonlySet<ExprType['kind']> = new Set(['text', 'whole', 'decimal', 'boolean', 'date', 'time', 'money', 'unknown'])
const isPlain = (type: ExprType): boolean => PLAIN.has(type.kind)

export class Keeping {
  /** What the fields of the documents are, by the file and the path of the step. */
  private readonly fields = new Map<string, ExprType>()
  private readonly known: Known
  private readonly add: Add

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
  }

  /** Takes each place of the package, as `checkExpressions` finds them. */
  see({ file, ...place }: Place & { file: string }): void {
    if (place.form === 'value' && file.startsWith('workflows/') && place.path.at(-1) === 'fields') this.fields.set(`${file} ${pathText(place.path.slice(0, -1))}`, checkValue(place.value, place.types).type)
  }

  /** Runs after every place was seen. */
  check(): void {
    for (const workflow of Object.values(this.known.pkg.workflows)) {
      const file = filePath('workflows', workflow.id)
      const all = this.known.stepsOf(workflow)
      for (const placed of all) {
        if (placed.step.kind !== 'keep-in-knowledge') continue
        this.key(placed, all, file)
        const type = this.fields.get(`${file} ${pathText(placed.path)}`)
        if (type?.kind !== 'object') continue
        for (const [name, { type: field }] of Object.entries(type.fields)) {
          if (isPlain(field) || (field.kind === 'list' && isPlain(field.of))) continue
          this.add({
            code: 'DOCUMENT_FIELD_NOT_PLAIN', file, path: [...placed.path, 'fields', name],
            message: `The field "${name}" of the document is ${field.kind === 'list' ? 'a list of values that have fields of their own' : 'a value that has fields of its own'}. A search compares only texts, numbers, days, and true or false.`,
            fix: `Name one of its fields ${HERE}, such as "\${input.customer.country}".`,
          })
        }
      }
    }
  }

  /** The same key for each entry of a list: only one document would be there at the end. */
  private key({ step, path }: PlacedStep, all: readonly PlacedStep[], file: string): void {
    if (step.kind !== 'keep-in-knowledge') return
    const names = [...step.key.matchAll(REFERENCE)].map((match) => match[1]!)
    const usesItem = names.some((name) => /(?:^|[^\w.])(?:item|index)\b/.test(name))
    if (step.items !== undefined) {
      if (!usesItem) this.add({ code: 'DOCUMENTS_UNDER_ONE_KEY', file, path: [...path, 'key'], message: `Each entry of the list becomes a document of its own, and "${step.key}" is the same for all of them.`, fix: `Add something to the key ${HERE} that is different for each entry: "\${item.number}", or "\${index}".` })
      return
    }
    // of the loops around it, the innermost one says how often it is done
    const loop = all.filter(({ step: other, path: at }) => other.kind === 'each' && isInside(path, at)).sort((a, b) => b.path.length - a.path.length)[0]
    if (!loop || usesItem || step.look !== undefined) return
    const inside = new Set<string>()
    for (const { steps } of listsInside(loop.step)) walkSteps({ steps }, ({ id }) => void inside.add(id))
    // what a step of the loop has given is different each time
    if (names.some((name) => [...name.matchAll(/\bsteps\s*\.\s*([a-z0-9-]+)/g)].some((match) => inside.has(match[1]!)))) return
    this.add({
      code: 'DOCUMENTS_UNDER_ONE_KEY', file, path: [...path, 'key'],
      message: `The step "${step.id}" is done for each item of "${loop.step.id}", and "${step.key}" is the same for all of them. Each document would replace the one before it.`,
      fix: `Add something to the key ${HERE} that is different for each item: "\${item.number}", or "\${index}".`,
    })
  }
}

const isInside = (path: StepPath, around: StepPath): boolean => path.length > around.length && around.every((part, index) => part === path[index]) && path[around.length] === 'steps'
