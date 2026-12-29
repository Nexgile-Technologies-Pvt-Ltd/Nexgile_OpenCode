/** Asks that a key counts here: one that Studio has told of, or one whose public part somebody pastes. Another administrator has to agree before anything changes. */
import { useId, useRef, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import type { OnPage, StudioPage } from '../words.ts'
import { Refused } from './Refused.tsx'

/** `offered` null: a key of which this Runtime knows nothing yet. */
export function AskForKey({ offered, area, known }: OnPage & { offered: StudioPage['offered'][number] | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [name, setName] = useState(offered?.name ?? '')
  const [publicKey, setPublicKey] = useState('')
  const [missing, setMissing] = useState<{ name: boolean; key: boolean }>({ name: false, key: false })
  const nameField = useRef<HTMLInputElement>(null)
  const keyField = useRef<HTMLTextAreaElement>(null)
  const given = offered?.publicKey ?? publicKey.trim()
  const waits = (): boolean => known.data?.requests.some((one) => one.publicKey.trim() === given.trim()) ?? false
  return (
    <ReasonDialog
      label={t(offered ? 'studio.ask' : 'studio.ask.other')}
      {...(offered && { named: t('studio.ask.of', { name: visible(offered.name) }) })}
      look={offered ? 'main' : 'usual'}
      confirmLook="main"
      title={offered ? t('studio.ask.title', { name: visible(offered.name) }) : t('studio.ask.other.title')}
      confirm={t('studio.ask.now')}
      reasonLabel={t('studio.reason')}
      isForm={offered === null}
      onOpen={() => {
        setName(offered?.name ?? '')
        setPublicKey('')
        setMissing({ name: false, key: false })
      }}
      isReady={() => {
        const lacks = { name: name.trim() === '', key: given === '' }
        setMissing(lacks)
        if (lacks.name) nameField.current?.focus()
        else if (lacks.key) keyField.current?.focus()
        return !lacks.name && !lacks.key
      }}
      send={(reason) => client('studio.ask_key', { params: { area }, body: { name: name.trim(), publicKey: given, reason } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={waits}
      said={() => t('studio.ask.done')}
      onDone={() => void known.refresh()}
      {...(offered && { goesAway: () => document.getElementById('studio-keys') })}
    >
      <p className="text-label">{t('studio.ask.more')}</p>
      {offered && (
        <p className="text-label">
          {t('studio.ask.compare')} <code className="font-mono text-mono-ui wrap-anywhere">{offered.id}</code>
        </p>
      )}
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-label font-medium">
          {t('studio.ask.name')}
        </label>
        <input ref={nameField} id={`${id}-name`} name="key-name" type="text" maxLength={100} autoComplete="off" value={name} aria-invalid={missing.name} aria-describedby={missing.name ? `${id}-name-missing` : undefined} onChange={({ target }) => setName(target.value)} className={FIELD} />
        {missing.name && (
          <p id={`${id}-name-missing`} role="alert" className="text-label font-medium text-destructive">
            {t('studio.ask.name.missing')}
          </p>
        )}
      </div>
      {!offered && (
        <div>
          <label htmlFor={`${id}-key`} className="mb-1 block text-label font-medium">
            {t('studio.ask.key')}
          </label>
          <textarea ref={keyField} id={`${id}-key`} name="public-key" rows={4} maxLength={1000} autoComplete="off" spellCheck={false} value={publicKey} aria-invalid={missing.key} aria-describedby={[`${id}-key-hint`, missing.key && `${id}-key-missing`].filter(Boolean).join(' ')} onChange={({ target }) => setPublicKey(target.value)} className={`${FIELD} font-mono`} />
          <p id={`${id}-key-hint`} className="mt-1 text-label text-secondary">
            {t('studio.ask.key.more')}
          </p>
          {missing.key && (
            <p id={`${id}-key-missing`} role="alert" className="text-label font-medium text-destructive">
              {t('studio.ask.key.missing')}
            </p>
          )}
        </div>
      )}
    </ReasonDialog>
  )
}
