/** Where somebody types the value of a secret. What is written here is seen by nobody: one line shows dots, and only a text with several lines, such as a key in a file, is readable while it is written. */
import { type ReactNode, useState } from 'react'
import { LongText, TextOfFile } from '../../http-services/pages/Fields.tsx'
import { SecretFields } from '../../http-services/pages/Secret.tsx'
import type { OneSecret } from '../words.ts'
import { Field } from '../../ui/PageField.tsx'

/** A value of 64 KB. */
const LONGEST = 65_536
export const VALUE = 'value'

interface ValueFieldsProps {
  label: string
  hint?: string
  /** What stands in the value, when a place signs in with several parts. Null: it is one text. */
  fields: OneSecret['fields']
  given: Readonly<Record<string, string>>
  change(field: string, value: string): void
  wrong: ReadonlyMap<string, ReactNode>
  /** A key often lies in a file, as other programs write it. */
  isInFile?: boolean
}

export function ValueFields({ label, hint, fields, given, change, wrong, isInFile = false }: ValueFieldsProps) {
  const [isLong, setLong] = useState(false)
  if (fields !== null) return <SecretFields parts={fields} given={given} change={change} wrong={wrong} isEachByItself />
  const value = given[VALUE] ?? ''
  /** A text of several lines. */
  const take = (text: string): void => {
    setLong(true)
    change(VALUE, text)
  }
  return (
    <Field field={VALUE} label={label} hint={hint} error={wrong.get(VALUE) ?? null}>
      {(shared) =>
        isLong ? (
          <LongText given={shared} value={value} set={(text) => change(VALUE, text)} longest={LONGEST} hasFile isSecret />
        ) : (
          <>
            <input
              {...shared}
              type="password"
              autoComplete="new-password"
              spellCheck={false}
              maxLength={LONGEST}
              value={value}
              onChange={(event) => change(VALUE, event.target.value)}
              onPaste={(event) => {
                const text = event.clipboardData.getData('text')
                // a field of one line throws the ends of the lines away, and the key that comes out is another one
                if (!/[\r\n]/.test(text.trim())) return
                event.preventDefault()
                take(text)
              }}
            />
            {isInFile && <TextOfFile of={shared.id} set={take} longest={LONGEST} />}
          </>
        )
      }
    </Field>
  )
}

/** The names of the fields in which nothing stands and something has to. */
export const lackingIn = (fields: OneSecret['fields'], given: Readonly<Record<string, string>>): string[] =>
  fields === null ? ((given[VALUE] ?? '').trim() === '' ? [VALUE] : []) : fields.filter(({ name, isRequired }) => isRequired && (given[name] ?? '').trim() === '').map(({ name }) => `secret.${name}`)
/** For the body of the request. */
export const bodyOf = (fields: OneSecret['fields'], given: Readonly<Record<string, string>>): { value: string } | { fields: Record<string, string> } =>
  fields === null ? { value: given[VALUE] ?? '' } : { fields: Object.fromEntries(Object.entries(given).filter(([, value]) => value !== '')) }
