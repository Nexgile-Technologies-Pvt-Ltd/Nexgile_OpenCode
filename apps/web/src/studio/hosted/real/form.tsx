/** What the forms about a hosted Runtime share (RDY-6): what was typed stays after a new sign-in, and what the service finds stands under its field. */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioHosted, StudioHostedLook } from '@nexgile/platform-client'
import { RequestError } from '../../../notifications/RequestError'
import { Notice } from '../../../pages/page-parts'
import type { FormFieldsProps } from '../../../settings/components/form-fields'
import type { FieldProblems } from '../../../settings/components/use-checked-form'
import type { StudioClient } from '../../home-store'
import type { ProblemOf } from '../../meanwhile'
import { useOnce } from '../../once'
import { useStep } from '../../release/parts'
import type { StudioProblem } from '../../studio-errors'
import { useUnsentFields } from '../../unsent'
import { foundIn, hostedProblem, isChanged } from './words'

type Problems = (error: unknown) => StudioProblem
const problemOf: ProblemOf = (_, error) => hostedProblem(error)

export interface HostedDialogProps {
  client: StudioClient
  orgId: string
  hosted: StudioHosted
  /** What an answer said. */
  onLook(look: StudioHostedLook): void
  onClose(): void
}

/** Why the last press did nothing. `under`: what already stands under its field. `words`: for a part with refusals of its own. */
export function Refused({ error, under = [], words = hostedProblem }: { error: unknown; under?: readonly string[]; words?: Problems }) {
  const { t } = useTranslation()
  if (error === null) return null
  const found = foundIn(error)
  if (found.length === 0) {
    const problem = words(error)
    return problem.silent ? null : <RequestError problem={problem} />
  }
  const others = found.filter(({ path }) => !under.includes(path))
  if (others.length === 0) return null
  return (
    <Notice>
      <ul role="list" className="flex min-w-0 list-disc flex-col gap-1 ps-4" data-hosted-found={others.length}>
        {others.map(({ path, message }, i) => <li key={i} className="wrap-anywhere"><span className="font-mono">{path}</span> {message}</li>)}
      </ul>
    </Notice>
  )
}

/**
 * One change at a time. `was` is what the person saw when the form opened, and not what came since: then the service says that somebody else changed it, the page shows what is true now, and the
 * next press means that.
 */
export function useHostedChange({ client, orgId, hosted, onLook }: Pick<HostedDialogProps, 'client' | 'orgId' | 'hosted' | 'onLook'>) {
  const [was, setWas] = useState(hosted.edits)
  const { busy, error, run } = useStep(undefined, problemOf)
  const once = useOnce()
  /** `what`: what the person wants. Pressed again after an answer that got lost it is the same change, and not one that somebody else has overtaken. */
  const orThrow = async (what: unknown, work: (was: number, idempotencyKey: string) => Promise<StudioHostedLook>): Promise<void> => {
    try {
      onLook(await once(what, (idempotencyKey, seen) => work(seen, idempotencyKey), was))
    } catch (caught) {
      const now = isChanged(caught) ? await client.call('studio.hosted.get', { params: { orgId } }).catch(() => null) : null
      if (now) {
        onLook(now)
        if (now.hosted) setWas(now.hosted.edits)
      }
      throw caught
    }
  }
  return { was, busy, error, run, orThrow, change: (name: string, what: unknown, work: (was: number, idempotencyKey: string) => Promise<StudioHostedLook>, done: () => void) => run(name, async () => { await orThrow([name, what], work); done() }) }
}

export interface HostedFormOptions<K extends string> {
  /** Where what was typed is kept in the tab. */
  place: string
  was: Readonly<Record<K, string>>
  /** What the form finds wrong by itself. */
  check(fields: Readonly<Record<K, string>>): FieldProblems<K>
  /** The field of each place that the service names. */
  of: Readonly<Record<string, K>>
  send(fields: Readonly<Record<K, string>>): Promise<void>
  words?: Problems
}

export function useHostedForm<K extends string>({ place, was, check, of, send, words = hostedProblem }: HostedFormOptions<K>) {
  const id = useId()
  const { fields, type, forget } = useUnsentFields<K>(place, was)
  const [problems, setProblems] = useState<FieldProblems<K>>({})
  const { busy, error, run } = useStep(undefined, useCallback<ProblemOf>((_, caught) => words(caught), [words]))
  /** The field with the first problem. It takes no focus as long as the form is being sent. */
  const wrong = useRef<K | null>(null)
  useEffect(() => {
    if (busy !== null || wrong.current === null) return
    const first = wrong.current
    wrong.current = null
    // a group of buttons has no field of its own with this id: its first one takes the focus
    ;(document.getElementById(`${id}-${first}`) ?? document.querySelector<HTMLElement>(`[data-hosted-group="${first}"] input:not(:disabled)`))?.focus()
  }, [id, busy, problems])
  const show = (found: FieldProblems<K>): boolean => {
    wrong.current = (Object.keys(was) as K[]).find((field) => found[field]) ?? null
    setProblems(found)
    return wrong.current !== null
  }
  const submit = () => {
    if (show(check(fields))) return
    void run('send', async () => {
      try {
        await send(fields)
        forget()
      } catch (caught) {
        const found: FieldProblems<K> = {}
        for (const { path, message } of foundIn(caught)) {
          const field = of[path]
          if (field) found[field] ??= { key: 'studio.hosted.wrong', values: { what: message } }
        }
        show(found)
        throw caught
      }
    })
  }
  const parts: FormFieldsProps<Record<K, string>, K> = {
    id, form: fields, problems, busy: busy !== null, onLeave: () => {},
    onChange: (next) => {
      for (const [field, text] of Object.entries(next) as Array<[K, string]>) type(field, text)
      setProblems((now) => Object.fromEntries(Object.entries(now).filter(([field]) => !(field in next))) as FieldProblems<K>)
    },
  }
  return { id, fields, parts, problems, busy: busy !== null, error, under: Object.keys(of), submit, forget }
}
