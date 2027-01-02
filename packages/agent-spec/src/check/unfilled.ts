/**
 * NOT_FILLED_IN: a reference in a text in which nothing is filled in, such as a title or the instructions of an agent. A person who approves
 * reads "Pay ${input.amount} euros back" then, and a model gets "${input.letter}" and not the letter.
 */
import { startOf } from '../cut/index.ts'
import { otherNotations } from '../expr/notation.ts'
import type { Place } from '../places/index.ts'
import { filePath, pathText, type PartName, type ProblemPath } from '../schema/index.ts'
import { HERE, type Add } from './finding.ts'
import type { Known } from './known.ts'

/** The fields that hold a text for a person or a model. */
const TEXTS: ReadonlySet<string> = new Set(['title', 'description', 'label', 'help', 'role', 'instructions', 'body'])
/** The parts with such texts. A test is read by the one who writes it. */
const PARTS = ['agents', 'workflows', 'objects', 'links', 'things', 'words', 'matches', 'reads', 'rules', 'actions', 'numbers', 'examples', 'skills'] as const satisfies readonly PartName[]
const REFERENCE = /\$\{\s*(?:input|output|item|steps|run)\b[^{}]*\}/
/** What a model reads: the field is there beside the instructions, and only its name is wanted. */
const FOR_A_MODEL: ReadonlySet<string> = new Set(['agents', 'skills'])

export class Unfilled {
  /** By the files: the places in which references are filled in. */
  private readonly filled = new Map<string, Set<string>>()
  private readonly known: Known
  private readonly add: Add

  constructor(known: Known, add: Add) {
    this.known = known
    this.add = add
  }

  /** Takes each place that holds an expression or a text with references, as `checkExpressions` finds them. */
  see({ file, path }: Place & { file: string }): void {
    const places = this.filled.get(file) ?? new Set()
    this.filled.set(file, places.add(JSON.stringify(path)))
  }

  /** Runs after every place was seen. */
  check(): void {
    for (const part of PARTS) {
      for (const [id, entry] of Object.entries(this.known.pkg[part])) {
        const file = filePath(part, id)
        const fields = 'input' in entry && entry.input ? Object.keys(entry.input.properties) : []
        for (const [path, text] of this.texts(file, entry, [])) {
          const found = REFERENCE.exec(text)?.[0] ?? otherNotations(text)[0]?.text ?? inBrackets(text, fields)
          if (found === undefined) continue
          const place = pathText(path)
          this.add({
            code: 'NOT_FILLED_IN', file, path,
            message: `Nothing is filled into "${place}": ${FOR_A_MODEL.has(part) ? 'the model' : 'everybody'} reads "${startOf(found, 100)}" as it stands here.`,
            fix: FOR_A_MODEL.has(part)
              ? `Write the name of the field without the brackets ${HERE}. An agent gets its whole input beside the instructions.`
              : `Take it out ${HERE}. Values are filled into a "question", a "message", the "key" and the values of "with" and "call".`,
          })
        }
      }
    }
  }

  private *texts(file: string, value: unknown, path: ProblemPath): Generator<[ProblemPath, string]> {
    if (typeof value !== 'object' || value === null) return
    for (const [name, inner] of Object.entries(value)) {
      const place = [...path, Array.isArray(value) ? Number(name) : name]
      if (typeof inner === 'string') {
        if (TEXTS.has(name) && !this.filled.get(file)?.has(JSON.stringify(place))) yield [place, inner]
      } else if (!this.isFilled(file, place)) yield* this.texts(file, inner, place)
    }
  }

  /** Whether references are filled in below this place: in what a step hands on, what a call sends, and what a row gives. */
  private isFilled(file: string, place: ProblemPath): boolean {
    return place[0] === 'call' || (file.startsWith('ontology/rules/') && place[0] === 'table') || this.filled.get(file)?.has(JSON.stringify(place)) === true
  }
}

/** `{letter}`, `{{letter}}` and `${letter}`, for a field of the input. */
function inBrackets(text: string, fields: readonly string[]): string | undefined {
  for (const [found, name] of text.matchAll(/\$?\{\{?\s*([A-Za-z_][\w-]*)\s*\}\}?/g)) if (fields.includes(name!)) return found
  return undefined
}
