/** Keeps a try as a test case of the package (STU-10): one try proves nothing, and a test runs again with each version and each model. */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey } from '@nexgile/platform-client'
import type { ReadResult } from '@nexgile/agent-spec/files'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { Reading } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { testOf } from './as-test'
import { Refused } from './parts'
import { namesOf } from './steps'
import { TryStore, type SeenTry } from './try-store'
import { wholeTry } from './whole-try'

const LONGEST_TITLE = 100

export interface MakeTestProps {
  client: StudioClient
  params: { orgId: string; projectId: string }
  read: ReadResult
  /** The newest version: the test becomes a new one after it. */
  version: number
  seen: SeenTry
  input: unknown
  title: string
  onClose(): void
  onMade(path: string): void
}

export function MakeTest({ client, params, read, version, seen, input, title: first, onClose, onMade }: MakeTestProps) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(first.slice(0, LONGEST_TITLE))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const { model } = read.package
  const { from } = seen.try
  const readBefore = useCallback((signal: AbortSignal) => wholeTry(seen, model, (tryId) => new TryStore({ client, params }, tryId).readWhole(signal)), [seen, model, client, params])
  const before = useRead(from ? readBefore : null)
  const whole = from ? before.value : { seen, isComplete: true }
  const all = whole?.seen ?? seen
  const made = useMemo(() => testOf(read.package, all, input, title.trim() === '' ? first : title.trim()), [read, all, input, title, first])
  const last = useRef({ body: '', key: '' })
  const save = async () => {
    if (!whole || !made.text.ok || title.trim() === '') return
    const body = { base: version, message: t('studio.try.test.message', { title: title.trim() }).slice(0, 200), files: [{ path: made.path, content: made.text.text }], deleted: [] }
    const text = JSON.stringify(body)
    if (last.current.body !== text) last.current = { body: text, key: createIdempotencyKey() }
    setBusy(true)
    setError(null)
    try {
      await client.call('studio.versions.save', { params, body }, { idempotencyKey: last.current.key })
      onMade(made.path)
    } catch (caught) {
      setError(caught)
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="studio-try-test" title={t('studio.try.test.title')} description={<p>{t('studio.try.test.about')}</p>} onClose={onClose} onSubmit={() => void save()} busy={busy} wide
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('studio.try.test.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !whole || !made.text.ok} data-save-test="">{t(busy ? 'studio.try.test.saving' : 'studio.try.test.save')}</PrimaryButton>
        </>
      }
    >
      <TextField id="studio-try-test-title" label={t('studio.try.test.name')} dir="auto" maxLength={LONGEST_TITLE} value={title} onChange={(event) => setTitle(event.target.value)} error={title.trim() === '' ? t('studio.try.test.nameMissing') : null} />
      <p className="text-label-sm">{t('studio.try.test.personal')}</p>
      {from && whole && <Notice tone="info"><span data-from-middle={whole.isComplete ? 'whole' : 'gone'}>{t(whole.isComplete ? 'studio.try.test.fromMiddle' : 'studio.try.test.beforeGone', { step: namesOf(model, seen.try.start)({ key: from.step, id: from.step }).title })}</span></Notice>}
      {made.hasInnerAnswers && <Notice tone="info">{t('studio.try.test.innerAnswers')}</Notice>}
      {!whole ? <Reading text={t('studio.try.test.reading')} />
      : made.text.ok ? (
        <div className="flex min-w-0 flex-col gap-1">
          <p id="studio-try-test-file" className="text-label-sm font-medium wrap-anywhere" data-test-path={made.path}>{made.path}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-labelledby="studio-try-test-file" className="max-h-72 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-accent">{made.text.text}</pre>
        </div>
      ) : <Notice><span dir="auto" className="wrap-anywhere">{t('studio.try.test.impossible', { why: made.text.problem })}</span></Notice>}
      <Refused error={error} />
    </SettingsDialog>
  )
}
