/** What a step does with a value that is kept, worked out without a database (#2084). */
import { addWritten, sizeOf } from '@nexgile/agent-spec/expr'
import { checkData, itemsOfKept, type KeptValue, PACKAGE_LIMITS, type RememberWay } from '@nexgile/agent-spec/schema'
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'

/** `no_replay`: the recording that is played has no answer to it. */
export type KeptProblem = 'no_replay' | 'value_changed' | 'kept_shape' | 'kept_full' | 'kept_hidden' | 'kept_harmful' | 'kept_marked' | 'kept_of_a_person' | 'empty_key'
export interface KeptRefusal {
  refused: KeptProblem
  says: string
}
export type KeptResult = { output: { [name: string]: Json } } | KeptRefusal

export const refusal = (refused: KeptProblem, says: string): KeptRefusal => ({ refused, says })
/** The output of the step. What is not there is left out. */
export const saying = (fields: { [name: string]: Json | undefined }): { output: { [name: string]: Json } } => ({
  output: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null)) as { [name: string]: Json },
})
export const isSameKept = (a: Json, b: Json): boolean => canonicalJson(a) === canonicalJson(b)

/** Why this is not what the package says, in the words of its shape. Null: it fits. */
export function whyNotKept({ schema }: KeptValue, name: string, value: Json): string | null {
  const [problem] = checkData(schema!, value)
  if (problem) return `What "${name}" keeps would not have its shape any more${problem.path.length > 0 ? ` at "${problem.path.join('.')}"` : ''}: ${problem.message}`
  return sizeOf(value, PACKAGE_LIMITS.keptText) > PACKAGE_LIMITS.keptText ? `"${name}" would keep more than ${PACKAGE_LIMITS.keptText.toLocaleString('en')} characters. Keep the number of the last thing, or a long list with "entries".` : null
}

/** The same for one entry of a long list, whose digest says nothing about its shape any more. */
export function whyNotEntry({ entries }: KeptValue, name: string, entry: Json): KeptRefusal | null {
  const [problem] = checkData(entries!, entry)
  return problem ? refusal('kept_shape', `This is no entry of "${name}"${problem.path.length > 0 ? ` at "${problem.path.join('.')}"` : ''}: ${problem.message}`) : null
}

/** What is written down. `value` null: nothing is kept any more. */
export interface KeptWrite {
  does: 'set' | 'add' | 'put' | 'forget'
  value: Json
  /** What the history says. Of a list only the entry that came or went. */
  before: Json
  after: Json
  wasThere?: boolean
}

/** `kept`: what holds now, null for nothing. A long list with `entries` is not done here, because nobody reads all of it. */
export function changeOf(
  { name, is, kept, way, value, onlyIf }: { name: string; is: KeptValue; kept: Json; way: RememberWay; value: Json; onlyIf?: Json },
): KeptRefusal | { output: { [name: string]: Json }; write?: KeptWrite } {
  const before = kept ?? is.begin ?? null
  const list = itemsOfKept(is) ? ((before ?? []) as Json[]) : null
  const isIn = (entry: Json) => list!.some((one) => isSameKept(one, entry))
  const written = (write: KeptWrite, says: { [name: string]: Json }) => {
    const why = write.value === null ? null : whyNotKept(is, name, write.value)
    return why ? refusal('kept_shape', why) : { ...saying(says), write }
  }
  switch (way) {
    case 'look':
      return value === true ? saying({ value: before }) : saying({ wasThere: isIn(value) })
    case 'set':
      if (onlyIf !== undefined && !isSameKept(before, onlyIf)) {
        return refusal('value_changed', before === null ? `Nothing is kept under "${name}" any more, so nothing is written over.` : `Another run has changed "${name}" in between, so nothing is written over.`)
      }
      return written({ does: 'set', value, before, after: value }, { value, before })
    case 'add': {
      const sum = addWritten((before ?? 0) as number | string, value as number | string)
      const after = sum === null ? null : is.schema!.type === 'integer' ? Number(sum) : sum
      if (after === null || (typeof after === 'number' && !Number.isSafeInteger(after))) return refusal('kept_shape', `"${name}" is no number, or it would be too large.`)
      return written({ does: 'add', value: after, before, after }, { value: after, before })
    }
    case 'put': {
      const wasThere = isIn(value)
      // a list that is full takes nothing more; what is there already needs no room
      const after = wasThere ? list! : [...list!, value]
      return written({ does: 'put', value: after, before: null, after: value, wasThere }, { value: after, wasThere })
    }
    case 'forget': {
      if (value === true) return written({ does: 'forget', value: null, before, after: null }, { before })
      const wasThere = isIn(value)
      return written({ does: 'forget', value: list!.filter((one) => !isSameKept(one, value)), before: value, after: null, wasThere }, { wasThere })
    }
  }
}
