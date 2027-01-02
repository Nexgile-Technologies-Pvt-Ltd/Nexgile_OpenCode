/** What stands about a secret: what it is for, who looks after it, where it lies and until when it should be renewed. An administrator changes it here, and deletes one that nobody uses. */
import { type ReactNode, useId, useRef } from 'react'
import { ApiError } from '../../api/client.ts'
import { isHere } from '../../pages/index.ts'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { dayIn, momentIn } from '../../ui/time.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { useOf } from '../keys.ts'
import { liesWhere, roleWord, titleOf, untilWords, usedWords, whoWords } from '../words.ts'
import { Refused } from './Refused.tsx'
import type { CardProps } from './RenewCard.tsx'
import { ChangeSecret } from './SecretForm.tsx'

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[minmax(min-content,2fr)_minmax(0,3fr)] gap-3">
    <dt className="text-secondary">{name}</dt>
    <dd className="min-w-0 wrap-anywhere">{children}</dd>
  </div>
)

/** `leaves`: somebody deletes it now, or not after all: it was refused, or waits for somebody else. `gone`: it is deleted, so its page is not there any more. */
export function FactsCard({ area, one, at, refresh, leaves, gone }: CardProps & { leaves(is: boolean): void; gone(): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const id = useId()
  const now = useNow(60_000)
  const { place, value, uses } = one
  const until = untilWords(texts, one.daysLeft)
  /** Another administrator has to agree first. */
  const waits = useRef(false)
  const { open, send } = useSaw(one.change)
  const moment = (time: string): string => momentIn(language, Date.parse(time), one.timeZone)
  const maySet = one.mayChange && one.from === 'page' && area.features?.includes('settings') === true
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-title wrap-anywhere">
        {t('secrets.facts.title', { name: titleOf(one) })}
      </h2>
      <dl className="space-y-2 text-label">
        <Fact name={t('secrets.shortName')}>
          <code className="font-mono text-mono-ui">{one.name}</code>
        </Fact>
        {one.about !== null && <Fact name={t('secrets.what')}>{visible(one.about)}</Fact>}
        {one.purposes !== null && <Fact name={t('secrets.for')}>{t(`secrets.for.${useOf(one.purposes) || 'none'}`)}</Fact>}
        <Fact name={t('secrets.owner')}>{one.owner === null ? t('secrets.owner.nobody') : roleWord(t, one.owner)}</Fact>
        {place && (
          <Fact name={t('secrets.place')}>
            {liesWhere(t, { place, purposes: one.purposes })} {one.from === 'file' && <Pill>{t('secrets.fixed')}</Pill>}
            {place.reference !== null && <code className="block font-mono text-mono-ui">{visible(place.reference)}</code>}
          </Fact>
        )}
        <Fact name={t('secrets.until')}>
          {one.renewBy === null ? t('secrets.until.none') : dayIn(language, one.renewBy)} {until && <Pill tone={until.tone}>{until.words}</Pill>}
        </Fact>
        <Fact name={t('secrets.value.given')}>{value === null ? t(one.hasValue ? 'secrets.value.outside' : 'secrets.value.missing') : t('secrets.value.by', { who: whoWords(t, value.by), at: moment(value.at) })}</Fact>
        <Fact name={t('secrets.used')}>{usedWords(texts, one.usedAt, now, one.timeZone)}</Fact>
      </dl>
      {place && one.outside && one.outside.state !== 'answers' && (
        <Notice kind={one.outside.state === 'held' ? 'info' : 'bad'}>
          {one.outside.state === 'held'
            ? t('secrets.outside.held', { place: t(`secrets.place.${place.kind}`), at: moment(one.outside.readAt!), until: moment(one.outside.until!) })
            : one.outside.state === 'away'
              ? t('secrets.outside.away', { place: t(`secrets.place.${place.kind}`) })
              : t('secrets.outside.wrong', { message: visible(one.outside.message!) })}
        </Notice>
      )}
      {value?.hasOldKey && <Notice>{t('secrets.value.oldKey')}</Notice>}
      {one.from === 'file' && <p className="text-label text-secondary">{t('secrets.fixed.more')}</p>}
      {maySet && (
        <div className="flex flex-wrap items-center gap-2">
          <ChangeSecret area={area.id} one={one} hasKeys={isHere({ feature: 'flows' }, area)} at={at} refresh={refresh} />
          <ReasonDialog
            label={t('secrets.delete')}
            confirmLook="danger"
            offBecause={uses.length > 0 ? `${id}-used` : null}
            title={t('secrets.delete.title', { name: titleOf(one) })}
            confirm={t('secrets.delete')}
            reasonLabel={t('changes.reason')}
            onOpen={open}
            send={async (reason) => {
              leaves(true)
              try {
                waits.current = (await send((replaces) => client('secrets.delete', { params: { area: area.id, secret: one.name }, body: { replaces, reason } }))).proposal !== null
                if (waits.current) leaves(false)
              } catch (error) {
                if (error instanceof ApiError) leaves(false)
                throw error
              }
            }}
            // the whole page of it goes then
            goesAway
            failed={(failure) => <Refused failure={failure} />}
            refresh={() => void refresh()}
            at={at}
            said={() => t(waits.current ? 'changes.said.waits' : 'secrets.said.deleted')}
            onDone={() => {
              void refresh()
              if (!waits.current) gone()
            }}
          >
            <p className="text-label">{t('secrets.delete.more')}</p>
            {one.purposes?.includes('lock') && <Notice kind="bad">{t('secrets.key.delete.more')}</Notice>}
          </ReasonDialog>
          {uses.length > 0 && (
            <span id={`${id}-used`} className="text-label text-secondary">
              {t('secrets.delete.used')}
            </span>
          )}
        </div>
      )}
    </section>
  )
}
