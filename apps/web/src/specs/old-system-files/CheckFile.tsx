/** OLD-7: whether a file is one that was published here, unchanged. The browser works out its SHA-256; the file goes nowhere. */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OldSystemPublication } from '@nexgile/platform-client'
import { formatDate, formatNumber } from '../../format'
import { hashInWorker } from '../../host/files/hash'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { shortName } from '../../shell/display'
import { fileOf, FORM_KEYS } from './model'

export type Checked = { name: string } & ({ is: 'reading' } | { is: 'failed' } | { is: 'read'; sha256: string })

/** What came out, in a sentence. */
export function CheckResult({ checked, publications }: { checked: Checked; publications: readonly OldSystemPublication[] }) {
  const { t } = useTranslation()
  if (checked.is === 'reading') return <p className="text-label-sm" data-publish-checked="reading">{t('specs.oldSystemFiles.verify.reading')}</p>
  if (checked.is === 'failed') return <div data-publish-checked="failed"><Notice tone="error">{t('specs.oldSystemFiles.verify.failed')}</Notice></div>
  const found = fileOf(publications, checked.sha256)
  const file = shortName(checked.name)
  return (
    <p className="text-label-sm font-medium wrap-anywhere" data-publish-checked={found ? 'same' : 'other'}>
      {found ? t('specs.oldSystemFiles.verify.same', { file, form: t(FORM_KEYS[found.form]), number: formatNumber(found.publication.number), date: formatDate(found.publication.createdAt) }) : t('specs.oldSystemFiles.verify.other', { file })}
    </p>
  )
}

export function CheckFile({ publications }: { publications: readonly OldSystemPublication[] }) {
  const { t } = useTranslation()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const running = useRef<AbortController | null>(null)
  const [checked, setChecked] = useState<Checked | null>(null)
  useEffect(() => () => running.current?.abort(), [])
  const read = async (file: File) => {
    running.current?.abort()
    const mine = new AbortController()
    running.current = mine
    setChecked({ name: file.name, is: 'reading' })
    try {
      const sha256 = await hashInWorker(file, { signal: mine.signal })
      if (!mine.signal.aborted) setChecked({ name: file.name, is: 'read', sha256 })
    } catch {
      if (!mine.signal.aborted) setChecked({ name: file.name, is: 'failed' })
    }
  }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2 border-t border-border pt-4" data-publish-verify="">
      <h3 id={id} className="text-label-lg font-semibold">{t('specs.oldSystemFiles.verify.title')}</h3>
      <p id={`${id}-text`} className="max-w-3xl text-label-sm text-foreground/70">{t('specs.oldSystemFiles.verify.text')}</p>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          // the same file may be chosen again
          event.target.value = ''
          if (file) void read(file)
        }}
        data-publish-verify-file=""
      />
      <SecondaryButton className="w-fit" aria-describedby={`${id}-text`} onClick={() => input.current?.click()} data-publish-verify-choose="">{t('specs.oldSystemFiles.verify.choose')}</SecondaryButton>
      <div role="status" className="min-w-0">{checked && <CheckResult checked={checked} publications={publications} />}</div>
    </section>
  )
}
