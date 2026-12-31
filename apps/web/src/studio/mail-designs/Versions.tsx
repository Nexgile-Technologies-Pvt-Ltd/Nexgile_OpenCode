/** The right side of a design for emails: a version that waits for its signature, and the versions that were in use (STP-3). */
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { studioMailDesignFilePath, type StudioMailDesign, type StudioMailDesignVersion } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { Problem, Reading } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { Card } from '../content-rules/parts'
import { FIELD, Labelled } from '../judges/parts'
import { COMMAND } from '../release/Sign'
import { nameOr } from '../release/words'
import { saveAs } from '../save-as'
import { useKept } from '../tests/use-kept'

const SMALL = 'h-8 shrink-0 text-label-sm max-md:h-11'
/** Versions that the list shows before somebody asks for all of them. */
const FEW = 5

interface StepProps {
  client: StudioClient
  orgId: string
  page: StudioMailDesign
  busy: boolean
}

/** The key is not in Studio: somebody who holds it signs the bytes elsewhere, and brings the signature. */
export function Waiting({ client, orgId, page, busy, onSign, onWithdraw }: StepProps & { onSign(keyId: string, signature: string | undefined): void; onWithdraw(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [signature, setSignature] = useState('')
  const designId = page.info.id
  const read = useCallback((signal: AbortSignal) => client.call('studio.mailDesigns.statement', { params: { orgId, designId } }, { signal }), [client, orgId, designId])
  const { value, error, again } = useKept(page.mayWrite ? read : null)
  const isElsewhere = page.key?.heldBy !== 'studio'
  const given = signature.replace(/\s/g, '')
  const load = () => saveAs(new Blob([Uint8Array.from(atob(value!.toSign), (letter) => letter.charCodeAt(0))], { type: 'application/octet-stream' }), 'to-sign.bin')
  return (
    <Card title={t('studio.mailDesigns.waiting.title', { number: formatNumber(page.info.waiting!) })} name="waiting">
      <p dir="auto" className="text-label-sm wrap-anywhere">{t(page.mayWrite ? 'studio.mailDesigns.waiting.about' : 'studio.mailDesigns.waiting.others')}</p>
      {page.mayWrite && error !== null && <Problem error={error} onRetry={again} />}
      {page.mayWrite && error === null && !value && <Reading text={t('studio.releases.sign.readingStatement')} />}
      {page.mayWrite && value && (
        <>
          {isElsewhere && (
            <>
              <p dir="auto" className="text-label-sm wrap-anywhere">{t('studio.releases.sign.elsewhere', { key: value.key })}</p>
              <button type="button" onClick={load} className={`${SECONDARY_BUTTON_CLASS} w-fit`} data-load-to-sign="">{t('studio.releases.sign.load')}</button>
              <ToldValues><ToldValue name="command" label={t('studio.releases.sign.command')} value={COMMAND} copy /></ToldValues>
              <Labelled id={id} label={t('studio.releases.sign.signature')}>
                <input id={id} dir="ltr" autoComplete="off" spellCheck={false} value={signature} onChange={(event) => setSignature(event.target.value)} disabled={busy} className={`${FIELD} h-9 w-full font-mono max-md:h-11`} data-signature="" />
              </Labelled>
            </>
          )}
          <div className="flex min-w-0 flex-wrap gap-2">
            <PrimaryButton className={SMALL} disabled={busy || (isElsewhere && given === '')} onClick={() => onSign(value.keyId, isElsewhere ? given : undefined)} data-design-sign="">{t('studio.mailDesigns.waiting.sign')}</PrimaryButton>
            <SecondaryButton className={SMALL} disabled={busy} onClick={onWithdraw} data-design-withdraw="">{t('studio.mailDesigns.waiting.withdraw')}</SecondaryButton>
          </div>
        </>
      )}
    </Card>
  )
}

export function Versions({ orgId, page, busy, onBack }: Omit<StepProps, 'client'> & { onBack(number: number): void }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useState(false)
  const { versions, info, mayWrite } = page
  const stateOf = ({ number, signed }: StudioMailDesignVersion): string => (number === info.number ? 'used' : signed ? 'older' : 'waiting')
  return (
    <Card title={t('studio.mailDesigns.versions.title')} name="versions">
      {versions.length === 0 ? <p className="text-label-sm text-secondary">{t('studio.mailDesigns.versions.none')}</p> : (
        <ol role="list" className="flex min-w-0 flex-col">
          {(showsAll ? versions : versions.slice(0, FEW)).map((version) => {
            const { number, title, taken, signed } = version
            const state = stateOf(version)
            return (
              <li key={number} className="flex min-w-0 flex-col gap-1 border-b border-border py-2.5 text-label-sm first:pt-0 last:border-b-0 last:pb-0" data-design-version={number} data-state={state}>
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <p dir="auto" className="min-w-0 font-medium wrap-anywhere">{t('studio.mailDesigns.versions.name', { number: formatNumber(number), title })}</p>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 font-medium ${state === 'used' ? 'bg-success-tint text-success' : state === 'waiting' ? 'bg-info-tint text-info' : 'bg-fill-selected text-secondary'}`}>{t(`studio.mailDesigns.state.${state}`)}</span>
                </div>
                <p dir="auto" className="text-secondary wrap-anywhere">{t('studio.mailDesigns.versions.taken', { name: nameOr(t, (signed ?? taken).by), time: formatDateTime((signed ?? taken).at) })}</p>
                <div className="flex min-w-0 flex-wrap gap-2">
                  {signed && <a href={studioMailDesignFilePath({ orgId, designId: info.id, number })} download className={`${SECONDARY_BUTTON_CLASS} ${SMALL}`} aria-label={t('studio.mailDesigns.versions.fileOf', { number: formatNumber(number) })}>{t('studio.mailDesigns.versions.file')}</a>}
                  {mayWrite && state === 'older' && info.waiting === null && <SecondaryButton className={SMALL} disabled={busy} aria-label={t('studio.mailDesigns.versions.backTo', { number: formatNumber(number) })} onClick={() => onBack(number)} data-design-back={number}>{t('studio.mailDesigns.versions.back')}</SecondaryButton>}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {versions.length > FEW && !showsAll && <SecondaryButton className={`${SMALL} w-fit`} onClick={() => setShowsAll(true)}>{t('studio.mailDesigns.versions.all', { count: versions.length, number: formatNumber(versions.length) })}</SecondaryButton>}
      {versions.length > 0 && <p className="text-label-sm text-secondary">{t('studio.mailDesigns.versions.fileAbout')}</p>}
    </Card>
  )
}
