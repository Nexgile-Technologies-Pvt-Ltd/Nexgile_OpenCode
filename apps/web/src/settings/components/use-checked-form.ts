/**
 * The state of a settings form that the server checks as well (the Connections page, SRC-2; Azure DevOps on the Git page,
 * RPO-3): what is typed, the problems to show, the answer of the last send, and one send at a time.
 *
 * A field's own problem shows once the field was left, or after a send that did not go out. What the server says of a field
 * shows under it until that field changes. A credential in the form is emptied when the form was saved, and by `clear()`
 * when its dialog closes.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useErrorSummary } from '../../pages/error-summary'
import type { FieldProblem } from '../pages/secret-rules'
import type { SettingsProblem } from '../settings-errors'
import type { FormFieldsProps } from './form-fields'
import { useCountdown } from './use-countdown'

export type FieldProblems<K extends string> = Partial<Record<K, FieldProblem>>

export interface CheckedFormOptions<F extends Record<K, string>, K extends string, P extends SettingsProblem & { fieldProblems?: FieldProblems<K> }> {
  initial: F
  /** What the form itself finds wrong. */
  check(form: F): FieldProblems<K>
  /** Each field's label (an i18n key), in the form's order. */
  labels(form: F): Readonly<Record<K, string>>
  /** Makes the request. `accepted`: the person answered the question that the last answer asked. */
  send(form: F, accepted: boolean): Promise<void>
  /** The words for a refusal. */
  describe(error: unknown, form: F): P
  /** The form without what must not stay in memory. */
  emptied(form: F): F
}

const any = (problems: object | undefined): boolean => problems !== undefined && Object.keys(problems).length > 0

export function useCheckedForm<F extends Record<K, string>, K extends string, P extends SettingsProblem & { fieldProblems?: FieldProblems<K> }>({ initial, check, labels, send, describe, emptied }: CheckedFormOptions<F, K, P>) {
  const { t } = useTranslation()
  const id = useId()
  const [form, setForm] = useState(initial)
  const [left, setLeft] = useState<ReadonlySet<K> | 'all'>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<P | null>(null)
  const running = useRef(false)
  const wait = useCountdown()
  const own = check(form)
  const shown: FieldProblems<K> = { ...refusal?.fieldProblems }
  for (const field of Object.keys(own) as K[]) if (left === 'all' || left.has(field)) shown[field] = own[field]
  const errors = useErrorSummary(
    (Object.entries(labels(form)) as Array<[K, string]>).map(([field, label]) => {
      const found = shown[field]
      return { id: `${id}-${field}`, label: t(label), message: found ? t(found.key, found.values) : null }
    }),
  )

  function change(next: Partial<F>) {
    setForm(current => ({ ...current, ...next }))
    setRefusal((current) => {
      if (!current?.fieldProblems) return null
      // the server's word about a field holds until that field changes
      const rest = Object.fromEntries(Object.entries(current.fieldProblems).filter(([field]) => !(field in next))) as FieldProblems<K>
      return any(rest) ? { ...current, fieldProblems: rest } : null
    })
  }

  async function submit(accepted = false) {
    if (running.current || wait.left > 0) return
    if (any(own)) {
      setLeft('all')
      errors.show(true)
      return
    }
    running.current = true
    setBusy(true)
    // the question stays while the answer to it is sent
    if (!accepted) setRefusal(null)
    try {
      await send(form, accepted)
      setForm(emptied)
    } catch (error) {
      const found = describe(error, form)
      setRefusal(found.silent ? null : found)
      if (found.fieldProblems) errors.show(true)
      if (found.retryAfterSeconds) wait.hold(found.retryAfterSeconds)
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const fields: FormFieldsProps<F, K> = {
    id,
    form,
    problems: shown,
    busy,
    onChange: change,
    onLeave: field => setLeft(current => (current === 'all' || current.has(field) ? current : new Set([...current, field]))),
  }
  return {
    fields,
    form,
    busy,
    summary: errors.summary,
    /** The last answer that was a refusal, as it was described. */
    refusal,
    waiting: wait.left,
    change,
    submit,
    back: () => setRefusal(null),
    clear: () => setForm(emptied),
  }
}
