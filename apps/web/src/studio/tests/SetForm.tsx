/** A new set of settled cases, or another title and owner for one that is there (EVL-4). */
import { useId, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, STUDIO_TESTED_KINDS, STUDIO_TESTS_LIMITS, type StudioTested, type StudioTests, type StudioTestSet } from '@nexgile/platform-client'
import { PrimaryButton, TextField } from '../../pages/page-parts'
import { useSession } from '../../shell/session'
import type { StudioClient } from '../home-store'
import { FIELD, LABEL, Refused } from './parts'

interface SetFormProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  heading: RefObject<HTMLHeadingElement>
  tests: StudioTests
  /** Null for a new one. */
  set: StudioTestSet | null
  onDone(set: StudioTestSet): void
}

const nameOf = ({ kind, id }: StudioTested) => `${kind}/${id}`

export function SetForm({ client, params, heading, tests, set, onDone }: SetFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const [title, setTitle] = useState(set?.title ?? '')
  const [tested, setTested] = useState(set ? nameOf(set.tests) : tests.tested[0] ? nameOf(tests.tested[0]) : '')
  const [owner, setOwner] = useState(set?.owner?.id ?? tests.owners.find((one) => one.id === session?.user.id)?.id ?? '')
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const key = useRef({ body: '', key: '' })
  const noTitle = isTouched && title.trim() === ''
  const noOwner = isTouched && owner === ''

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    const chosen = tests.tested.find((one) => nameOf(one) === tested)
    if (busy || title.trim() === '' || owner === '' || (!set && !chosen)) return
    setBusy(true)
    setError(null)
    try {
      if (set) return onDone(await client.call('studio.tests.updateSet', { params: { ...params, setId: set.id }, body: { title, ownerId: owner } }))
      const body = { title, tests: { kind: chosen!.kind, id: chosen!.id }, ownerId: owner }
      const text = JSON.stringify(body)
      // the same press again after a lost answer makes no second set
      if (key.current.body !== text) key.current = { body: text, key: createIdempotencyKey() }
      onDone(await client.call('studio.tests.createSet', { params, body }, { idempotencyKey: key.current.key }))
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} aria-labelledby={`${id}-heading`} className="flex min-w-0 max-w-2xl flex-col gap-4 rounded-lg border border-border bg-background p-3 sm:p-4" data-set-form={set?.id ?? 'new'}>
      <h2 id={`${id}-heading`} ref={heading} tabIndex={-1} className="text-label-lg font-semibold outline-none">{t(set ? 'studio.tests.form.change' : 'studio.tests.form.new')}</h2>
      {!set && <p>{t('studio.tests.form.about')}</p>}
      {!set && tests.tested.length === 0 && <p data-nothing-to-test="">{t('studio.tests.form.nothing')}</p>}
      {(set !== null || tests.tested.length > 0) && (
        <>
          <TextField id={`${id}-title`} label={t('studio.tests.form.title')} hint={t('studio.tests.form.titleHint')} error={noTitle ? t('studio.tests.form.noTitle') : null} value={title} maxLength={STUDIO_TESTS_LIMITS.title} autoComplete="off" onChange={(event) => setTitle(event.target.value)} data-set-title="" />
          {!set && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-tested`} className={LABEL}>{t('studio.tests.form.tested')}</label>
              <select id={`${id}-tested`} value={tested} onChange={(event) => setTested(event.target.value)} aria-describedby={`${id}-tested-hint`} className={`${FIELD} h-9`} data-set-tested="">
                {STUDIO_TESTED_KINDS.map((kind) => {
                  const some = tests.tested.filter((one) => one.kind === kind)
                  return some.length > 0 && <optgroup key={kind} label={t(`studio.tests.kinds.${kind}`)}>{some.map((one) => <option key={one.id} value={nameOf(one)}>{one.title}</option>)}</optgroup>
                })}
              </select>
              <p id={`${id}-tested-hint`} className="text-label-sm text-secondary">{t('studio.tests.form.testedHint')}</p>
            </div>
          )}
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-owner`} className={LABEL}>{t('studio.tests.form.owner')}</label>
            <select id={`${id}-owner`} value={owner} onChange={(event) => setOwner(event.target.value)} aria-invalid={noOwner || undefined} aria-describedby={`${id}-owner-hint`} className={`${FIELD} h-9`} data-set-owner="">
              <option value="">{t('studio.tests.value.choose')}</option>
              {tests.owners.map((one) => <option key={one.id} value={one.id}>{one.name ?? t('studio.tests.somebody')}</option>)}
            </select>
            <p id={`${id}-owner-hint`} className={`text-label-sm ${noOwner ? 'text-destructive' : 'text-secondary'}`}>{t('studio.tests.form.ownerHint')}</p>
          </div>
          <Refused error={error} />
          <PrimaryButton type="submit" disabled={busy} className="w-fit" data-save-set="">{t(set ? 'studio.tests.form.save' : 'studio.tests.form.create')}</PrimaryButton>
        </>
      )}
    </form>
  )
}
