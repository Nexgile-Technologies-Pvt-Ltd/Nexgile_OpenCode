/** The pages of the organisation that may stand in front of ours, behind the button of an email. Who answers still shows it with the code on our page. */
import { useId, useState } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { type DesignsPart, doneWith } from '../designs.ts'
import { Refused } from './Refused.tsx'

export function Fronts({ area, data, known, mayChange, wanted }: DesignsPart & { wanted: ReadonlyArray<{ address: string; titles: string[] }> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const list = new Intl.ListFormat(language)
  return (
    <div className="space-y-3 border-t border-subtle px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="outside-fronts" className="font-medium" tabIndex={-1}>
          {t('outside.front.head')}
        </h3>
        {mayChange && <Allow area={area} known={known} address={null} />}
      </div>
      <p className="max-w-3xl text-label text-secondary">{t('outside.front.what')}</p>
      {wanted.map(({ address, titles }) => (
        <Notice key={address} title={t('outside.front.wanted', { count: titles.length, designs: list.format(titles.map(visible)) })}>
          <p className="mb-2 break-all">{visible(address)}</p>
          <p className="mb-2">{t('outside.front.wanted.more')}</p>
          {mayChange && <Allow area={area} known={known} address={address} />}
        </Notice>
      ))}
      {data.fronts.length === 0 ? (
        <p>{t('outside.front.none')}</p>
      ) : (
        <ul className="divide-y divide-subtle border-y border-subtle">
          {data.fronts.map(({ address, reason, addedBy, addedAt }) => (
            <li key={address} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-medium break-all">{visible(address)}</p>
                <p className="text-label break-words text-secondary">
                  {visible(addedBy)}, {momentIn(language, Date.parse(addedAt))}: {visible(reason)}
                </p>
              </div>
              {mayChange && (
                <ReasonDialog
                  label={t('outside.forbid')}
                  named={t('outside.front.forbid.named', { address: visible(address) })}
                  confirmLook="danger"
                  title={t('outside.front.forbid.title')}
                  confirm={t('outside.forbid.now')}
                  reasonLabel={t('box.reason')}
                  send={(why) => doneWith(client('mail_designs.forbid_front', { params: { area }, body: { address, reason: why } }))}
                  failed={(failure) => <Refused failure={failure} />}
                  refresh={() => void known.refresh()}
                  at={known.at}
                  hasArrived={() => !known.data?.fronts.some((one) => one.address === address)}
                  said={() => t('outside.front.forbid.done')}
                  onDone={() => void known.refresh()}
                  goesAway={() => document.getElementById('outside-fronts')}
                >
                  <p className="text-label break-all">{visible(address)}</p>
                  <p className="text-label">{t('outside.front.forbid.more')}</p>
                </ReasonDialog>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The one way to write an address, which the Runtime asks for: `https://example.com` is `https://example.com/`. */
const whole = (address: string): string => (URL.canParse(address) ? new URL(address).href : address)

/** `address`: the page that a design wants. Null: the person writes one. */
function Allow({ area, known, address: given }: Pick<DesignsPart, 'area' | 'known'> & { address: string | null }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const id = useId()
  const [written, setWritten] = useState('https://')
  const address = given ?? whole(written.trim())
  return (
    <ReasonDialog
      label={t(given === null ? 'outside.front.allow' : 'outside.front.allowThis')}
      {...(given !== null && { named: t('outside.front.allow.named', { address: visible(given) }) })}
      look={given === null ? 'usual' : 'main'}
      confirmLook="main"
      title={t('outside.front.allow.title')}
      confirm={t('outside.allow.now')}
      reasonLabel={t('box.reason')}
      isForm={given === null}
      onOpen={() => setWritten('https://')}
      send={(reason) => doneWith(client('mail_designs.allow_front', { params: { area }, body: { address, reason } }))}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data?.fronts.some((one) => one.address === address) ?? false}
      said={() => t('outside.front.allow.done')}
      onDone={() => void known.refresh()}
      {...(given !== null && { goesAway: () => document.getElementById('outside-fronts') })}
    >
      {given === null ? (
        <div>
          <label htmlFor={`${id}-address`} className="mb-1 block text-label font-medium">
            {t('outside.front.address')}
          </label>
          <p id={`${id}-hint`} className="mb-1 text-label text-secondary">
            {t('outside.front.hint')}
          </p>
          <input id={`${id}-address`} type="url" inputMode="url" autoCapitalize="none" autoComplete="off" spellCheck={false} maxLength={500} aria-describedby={`${id}-hint`} value={written} onChange={(event) => setWritten(event.target.value)} className={FIELD} />
        </div>
      ) : (
        <p className="text-label font-medium break-all">{visible(given)}</p>
      )}
      <p className="text-label">{t('outside.front.allow.more')}</p>
    </ReasonDialog>
  )
}
