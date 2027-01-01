/** The signature of an approved release (STU-8): a press when Studio keeps the key, or a signature that somebody made elsewhere. */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioRelease, StudioReleaseState } from '@nexgile/platform-client'
import { PrimaryButton } from '../../pages/page-parts'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, Reading } from '../changes/parts'
import { useOnce } from '../once'
import { useKept } from '../tests/use-kept'
import type { ReleasesProps } from './Overview'
import { FIELD, LABEL, Refused, SUMMARY, useStep } from './parts'
import { ToSign } from './ToSign'

type SignProps = Pick<ReleasesProps, 'client' | 'params'> & { release: StudioRelease; /** Nothing else is missing now. */ isReady: boolean; keyHref: string; onDone(words: string, holds: StudioReleaseState): void; onChanged(): void }

function Elsewhere({ client, params, release, keyName, signature, onSignature, disabled }: Pick<SignProps, 'client' | 'params' | 'release'> & { keyName: string; signature: string; onSignature(text: string): void; disabled: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const read = useCallback((signal: AbortSignal) => client.call('studio.releases.statement', { params: { ...params, releaseId: release.id } }, { signal }), [client, params, release.id])
  const { value, error, again } = useKept(read)
  if (!value) return error === null ? <Reading text={t('studio.releases.sign.readingStatement')} /> : <Problem error={error} onRetry={again} />
  return (
    <div className="flex min-w-0 flex-col gap-3" data-sign-elsewhere="">
      <p dir="auto" className="wrap-anywhere">{t('studio.releases.sign.elsewhere', { key: keyName })}</p>
      <ToSign about={`${release.package}-${release.version}`} toSign={value.toSign} />
      <details><summary className={SUMMARY}>{t('studio.releases.sign.statement')}</summary><pre tabIndex={0} className="mt-1 max-h-72 overflow-auto rounded-md border border-border bg-sunken px-3 py-2 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" data-statement="">{value.statement}</pre></details>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={id} className={LABEL}>{t('studio.releases.sign.signature')}</label>
        <input id={id} dir="ltr" autoComplete="off" spellCheck={false} value={signature} onChange={(event) => onSignature(event.target.value)} disabled={disabled} className={`${FIELD} h-9 w-full font-mono`} data-signature="" />
      </div>
    </div>
  )
}

export function Sign({ client, params, release, isReady, keyHref, onDone, onChanged }: SignProps) {
  const { t } = useTranslation()
  const readKey = useCallback((signal: AbortSignal) => client.call('studio.signing.get', { params: { orgId: params.orgId } }, { signal }), [client, params.orgId])
  const { value: signing, error, again } = useKept(readKey)
  const [signature, setSignature] = useState('')
  const { busy, error: refused, run } = useStep(() => { again(); onChanged() })
  const once = useOnce()
  if (!signing) return error === null ? <Reading text={t('studio.releases.key.reading')} /> : <Problem error={error} onRetry={again} />
  const { key } = signing
  if (!key) return <p data-no-key="">{t('studio.releases.need.key.missing')} <ShellLink href={keyHref} className={LINK}>{t('studio.releases.need.key.link')}</ShellLink></p>
  const isElsewhere = key.heldBy === 'customer'
  const given = signature.replace(/\s/g, '')
  return (
    <div className="flex min-w-0 flex-col gap-3" data-sign={key.heldBy}>
      <p>{t('studio.releases.sign.about')}</p>
      {isElsewhere
        ? <Elsewhere key={key.id} client={client} params={params} release={release} keyName={key.name} signature={signature} onSignature={setSignature} disabled={busy !== null} />
        : <p dir="auto" className="wrap-anywhere" data-signs-with={key.name}>{t('studio.releases.sign.with', { key: key.name })}</p>}
      <Refused error={refused} />
      <PrimaryButton
        className="w-fit" disabled={busy !== null || !isReady || (isElsewhere && given === '')} data-sign-release=""
        onClick={() => void run('sign', async () => {
          const body = { keyId: key.id, ...(isElsewhere && { signature: given }) }
          await once(body, (idempotencyKey) => client.call('studio.releases.sign', { params: { ...params, releaseId: release.id }, body }, { idempotencyKey }))
          onDone(t('studio.releases.done.published'), 'published')
        })}
      >{t(busy ? 'studio.releases.sign.busy' : 'studio.releases.sign.press')}</PrimaryButton>
    </div>
  )
}
