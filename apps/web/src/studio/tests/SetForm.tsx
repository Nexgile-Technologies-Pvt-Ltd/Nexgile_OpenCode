/** A new set of settled cases, or another title and owner for one that is there (EVL-4). */
import { useId, useState, type FormEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_TESTED_KINDS, STUDIO_TESTS_LIMITS, type StudioTested, type StudioTests, type StudioTestSet } from '@nexgile/platform-client'
import { ListChecks } from 'lucide-react'
import { ICON_TILE } from '../layout'
import { PrimaryButton, TextField } from '../../pages/page-parts'
import { useSession } from '../../shell/session'
import type { StudioClient } from '../home-store'
import { usePress, type TakeFocus } from '../meanwhile'
import { useOnce } from '../once'
import { useNameInTitle } from '../project/title'
import { isText, isTyped, keepUnsent, unsentOf } from '../unsent'
import { FIELD, LABEL, Refused } from './parts'
import { testsProblem } from './problems'
import { useOpened } from '../opened'

interface SetFormProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  heading: RefObject<HTMLHeadingElement>
  tests: StudioTests
  /** Null for a new one. */
  set: StudioTestSet | null
  onDone(set: StudioTestSet, focus: TakeFocus): void
}

/** What stands in the form. */
interface Written { title: string; tested: string; owner: string }
const isWritten = (kept: unknown): kept is Written => isTyped(kept) && ['title', 'tested', 'owner'].every((name) => isText(kept[name]))

const nameOf = ({ kind, id }: Pick<StudioTestSet['tests'], 'kind' | 'id'>) => `${kind}/${id}`

export function SetForm({ client, params, heading, tests, set, onDone }: SetFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const { session } = useSession()
  const name = t(set ? 'studio.tests.form.change' : 'studio.tests.form.new')
  useNameInTitle(set ? t('studio.tests.form.changeOf', { title: set.title }) : name)
  const place = `tests.set.${set?.id ?? `new.${params.projectId}`}`
  const [{ title, tested, owner }, setWritten] = useState<Written>(() => {
    const first = {
      title: set?.title ?? '',
      tested: set ? nameOf(set.tests) : tests.tested[0] ? nameOf(tests.tested[0]) : '',
      owner: set?.owner?.id ?? tests.owners.find((one) => one.id === session?.user.id)?.id ?? '',
    }
    const kept = unsentOf(place, isWritten)
    if (!kept) return first
    // what the package or the organisation does not have any more is chosen again
    return { title: kept.title, tested: tests.tested.some((one) => nameOf(one) === kept.tested) ? kept.tested : first.tested, owner: tests.owners.some((one) => one.id === kept.owner) ? kept.owner : first.owner }
  })
  const write = (next: Partial<Written>) => {
    const written = { title, tested, owner, ...next }
    setWritten(written)
    keepUnsent(place, written)
  }
  /** As it was when the form opened. The page may have read it again since. */
  const { opened, heard } = useOpened({ title: set?.title ?? '', ownerId: set?.owner?.id ?? null })
  const [isTouched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const once = useOnce()
  const press = usePress(testsProblem)
  const noTitle = isTouched && title.trim() === ''
  const noOwner = isTouched && owner === ''

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    const chosen = tests.tested.find((one) => nameOf(one) === tested)
    if (busy || title.trim() === '' || owner === '' || (!set && !chosen)) return
    const { focus, failed } = press()
    const done = (saved: StudioTestSet) => {
      keepUnsent(place, null)
      onDone(saved, focus)
    }
    setBusy(true)
    setError(null)
    try {
      if (set) {
        // only what the person changed: somebody else, or they themselves in another window, may have changed the other one meanwhile
        const body = { ...(title.trim() !== opened.title && { title }), ...(owner !== opened.ownerId && { ownerId: owner }) }
        return done(Object.keys(body).length === 0 ? set : await client.call('studio.tests.updateSet', { params: { ...params, setId: set.id }, body: { ...body, was: opened } }))
      }
      const body = { title, tests: { kind: chosen!.kind, id: chosen!.id }, ownerId: owner }
      done(await once(body, (idempotencyKey) => client.call('studio.tests.createSet', { params, body }, { idempotencyKey })))
    } catch (caught) {
      heard(caught)
      setError(caught)
      setBusy(false)
      failed(caught)
    }
  }

  return (
    <form noValidate onSubmit={(event) => void submit(event)} aria-labelledby={`${id}-heading`} className="grid w-full min-w-0 grid-cols-1 items-start gap-4 rounded-xl border border-border bg-raised p-4 shadow-lift-1 sm:p-5 lg:grid-cols-2" data-set-form={set?.id ?? 'new'}>
      <div className="col-span-full flex items-center gap-3 border-b border-border pb-4">
        <span className={ICON_TILE}><ListChecks aria-hidden="true" className="size-5" /></span>
        <div className="min-w-0">
          <h2 id={`${id}-heading`} ref={heading} tabIndex={-1} className="text-title font-semibold outline-none">{name}</h2>
          {!set && <p className="mt-1 text-label-sm text-secondary">{t('studio.tests.form.about')}</p>}
        </div>
      </div>
      {!set && tests.tested.length === 0 && <p className="col-span-full" data-nothing-to-test="">{t('studio.tests.form.nothing')}</p>}
      {(set !== null || tests.tested.length > 0) && (
        <>
          <div className={set ? 'min-w-0' : 'col-span-full min-w-0'}>
            <TextField id={`${id}-title`} label={t('studio.tests.form.title')} hint={t('studio.tests.form.titleHint')} error={noTitle ? t('studio.tests.form.noTitle') : null} value={title} maxLength={STUDIO_TESTS_LIMITS.title} autoComplete="off" onChange={(event) => write({ title: event.target.value })} data-set-title="" />
          </div>
          {!set && (
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor={`${id}-tested`} className={LABEL}>{t('studio.tests.form.tested')}</label>
              <select id={`${id}-tested`} value={tested} onChange={(event) => write({ tested: event.target.value })} aria-describedby={`${id}-tested-hint`} className={`${FIELD} h-9 w-full`} data-set-tested="">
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
            <select id={`${id}-owner`} value={owner} onChange={(event) => write({ owner: event.target.value })} aria-invalid={noOwner || undefined} aria-describedby={`${id}-owner-hint`} className={`${FIELD} h-9 w-full`} data-set-owner="">
              <option value="">{t('studio.tests.value.choose')}</option>
              {tests.owners.map((one) => <option key={one.id} value={one.id}>{one.name ?? t('studio.tests.somebody')}</option>)}
            </select>
            <p id={`${id}-owner-hint`} className={`text-label-sm ${noOwner ? 'text-destructive' : 'text-secondary'}`}>{t('studio.tests.form.ownerHint')}</p>
          </div>
          <div className="col-span-full flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
            <Refused error={error} />
            <PrimaryButton type="submit" disabled={busy} className="w-full sm:w-fit" data-save-set="">{t(set ? 'studio.tests.form.save' : 'studio.tests.form.create')}</PrimaryButton>
          </div>
        </>
      )}
    </form>
  )
}
