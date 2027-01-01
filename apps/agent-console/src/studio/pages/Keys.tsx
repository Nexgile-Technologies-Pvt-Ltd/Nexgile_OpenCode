/** Whose signature under a release counts here: the keys of the settings file, those to which two people have agreed on this page, those that wait for the second one, and those of Studio that count for nothing yet. */
import { type MutableRefObject, useRef } from 'react'
import { NobodyElse } from '../../people/NobodyElse.tsx'
import { useConsole, useTexts } from '../../state/console.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { type OnPage, personName, type StudioPage } from '../words.ts'
import { AskForKey } from './AskForKey.tsx'
import { Refused } from './Refused.tsx'

type Key = StudioPage['keys'][number]
type Request = StudioPage['requests'][number]
type Offered = StudioPage['offered'][number]
const TONES: Record<Key['state'], PillTone> = { active: 'good', revoked: 'bad', ended: 'none' }
const toKeys = (): HTMLElement | null => document.getElementById('studio-keys')
const CARD = 'min-w-0 space-y-1 rounded-lg border bg-paper p-4'

export function Keys({ me, ...on }: OnPage & { me: string }) {
  const { t } = useTexts()
  const { keys, offered, requests, mayDecide } = on.page
  /** What holds, also for a card that goes away in this moment: its request was answered, and the person hears how. */
  const newest = useRef(on.page)
  newest.current = on.page
  // one that was taken back and still signs in Studio is one card, and not two
  const offers = offered.filter(({ id }) => !requests.some((one) => one.id === id))
  return (
    <section aria-labelledby="studio-keys">
      <h2 id="studio-keys" tabIndex={-1} className="mb-2 text-label-lg font-semibold">
        {t('studio.keys')}
      </h2>
      <p className="mb-3 text-label text-secondary">{t('studio.keys.what')}</p>
      <ul className="grid gap-3">
        {requests.map((one) => (
          <li key={one.request} aria-labelledby={`request-${one.request}`} className={`${CARD} border-info/40`}>
            <Waits request={one} isMine={one.by.id === me} newest={newest} {...on} />
          </li>
        ))}
        {offers.filter(({ id }) => !keys.some((one) => one.id === id)).map((one) => (
          <li key={one.id} aria-labelledby={`offered-${one.id}`} className={CARD}>
            <CountsNotYet offered={one} {...on} />
          </li>
        ))}
        {keys.map((one) => (
          <li key={one.id} aria-labelledby={`key-${one.id}`} className={CARD}>
            <OneKey one={one} offered={offers.find(({ id }) => id === one.id) ?? null} {...on} />
          </li>
        ))}
      </ul>
      {keys.length + offered.length + requests.length === 0 && <p>{t('studio.keys.none')}</p>}
      {mayDecide && (
        <div className="mt-3">
          <AskForKey offered={null} {...on} />
        </div>
      )}
    </section>
  )
}

/** Whoever trusts a key compares this with what the page with the key in Studio shows, so all of it stands there. */
function KeyId({ id }: { id: string }) {
  const { t } = useTexts()
  return (
    <p className="text-label text-secondary">
      {t('studio.key.id')} <code className="font-mono text-mono-ui wrap-anywhere text-foreground">{id}</code>
    </p>
  )
}

function Waits({ request: { request, id, name, by, until }, isMine, newest, area, page, known }: OnPage & { request: Request; isMine: boolean; newest: MutableRefObject<StudioPage> }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const at = (moment: string) => momentIn(language, Date.parse(moment))
  const shown = visible(name)
  /** The Runtime has said so, and the page has not read it yet. */
  const hasAgreed = useRef(false)
  const counts = (): boolean => newest.current.keys.some((one) => one.id === id && one.state === 'active')
  const params = { area, request }
  const shared = { reasonLabel: t('studio.reason'), failed: (failure: Parameters<typeof Refused>[0]['failure']) => <Refused failure={failure} />, refresh: () => void known.refresh(), at: known.at, onDone: () => void known.refresh(), goesAway: toKeys }
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`request-${request}`} className="min-w-0 font-semibold wrap-anywhere">
          {shown}
        </h3>
        <Pill tone="info">{t('studio.key.waits')}</Pill>
      </div>
      <KeyId id={id} />
      <WhoseKey id={id} page={page} />
      <p className="text-label wrap-anywhere">{t(isMine ? 'studio.key.askedByYou' : 'studio.key.askedBy', { who: personName(texts, by), at: at(by.at), reason: visible(by.reason) })}</p>
      <p className="text-label text-secondary">{t('studio.key.until', { at: at(until) })}</p>
      {page.mayDecide && (
        <div className="flex flex-wrap gap-3 pt-2">
          {!isMine && (
            <ReasonDialog {...shared} label={t('studio.agree')} named={t('studio.agree.of', { name: shown })} look="main" title={t('studio.agree.title', { name: shown })} confirm={t('studio.agree.now')} send={(reason) => client('studio.agree_key', { params, body: { reason } }).then(() => void (hasAgreed.current = true))} hasArrived={counts} said={() => t(hasAgreed.current || counts() ? 'studio.agree.done' : 'studio.gone')}>
              <p className="text-label">{t('studio.agree.more')}</p>
              <KeyId id={id} />
              <WhoseKey id={id} page={page} />
            </ReasonDialog>
          )}
          <ReasonDialog {...shared} label={t(isMine ? 'studio.withdraw' : 'studio.refuse')} named={t(isMine ? 'studio.withdraw.of' : 'studio.refuse.of', { name: shown })} title={t(isMine ? 'studio.withdraw.title' : 'studio.refuse.title', { name: shown })} confirm={t(isMine ? 'studio.withdraw.now' : 'studio.refuse.now')} confirmLook="main" send={(reason) => client('studio.refuse_key', { params, body: { reason } })} said={() => t(counts() ? 'studio.gone' : isMine ? 'studio.withdraw.done' : 'studio.refuse.done')}>
            <p className="text-label">{t('studio.refuse.more')}</p>
          </ReasonDialog>
        </div>
      )}
      {isMine && (
        <div className="space-y-2 pt-1">
          <p className="text-label text-secondary">{t('studio.key.notYou')}</p>
          <NobodyElse area={area} role="everywhere" />
        </div>
      )}
    </>
  )
}

function Signs({ offered: { replacedAt }, page }: Pick<OnPage, 'page'> & { offered: Offered }) {
  const { t, language } = useTexts()
  const organization = visible(page.connection?.organization ?? '')
  return <p className="text-label wrap-anywhere">{replacedAt === null ? t('studio.key.signs', { organization }) : t('studio.key.signedUntil', { organization, at: momentIn(language, Date.parse(replacedAt)) })}</p>
}

/** Whoever agrees does not have to believe the name and the reason: Studio has said with which keys the organisation signs. */
function WhoseKey({ id, page }: Pick<OnPage, 'page'> & { id: string }) {
  const { t } = useTexts()
  const offered = page.offered.find((one) => one.id === id)
  return offered ? <Signs offered={offered} page={page} /> : <p className="text-label font-medium wrap-anywhere">{t('studio.key.unknown')}</p>
}

function CountsNotYet({ offered, ...on }: OnPage & { offered: Offered }) {
  const { t } = useTexts()
  const { id, name } = offered
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`offered-${id}`} className="min-w-0 font-semibold wrap-anywhere">
          {visible(name)}
        </h3>
        <Pill>{t('studio.key.notTrusted')}</Pill>
      </div>
      <KeyId id={id} />
      <Signs offered={offered} page={on.page} />
      {on.page.mayDecide && (
        <div className="pt-2">
          <AskForKey offered={offered} {...on} />
        </div>
      )}
    </>
  )
}

/** `offered`: the same key in Studio, when it signs there and does not count here any more. */
function OneKey({ one: { id, name, state, from, until, asked, agreed, takenBack, active }, offered, ...on }: OnPage & { one: Key; offered: Offered | null }) {
  const { area, page, known } = on
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const at = (moment: string) => momentIn(language, Date.parse(moment))
  const shown = visible(name)
  const runs = active.reduce((all, { openRuns }) => all + openRuns, 0)
  const works = active.length > 0 && (
    <ul className="list-disc ps-5 text-label">
      {active.map(({ area: { id: of, name: inArea }, package: pkg, version }) => (
        <li key={`${of}/${pkg}`} className="wrap-anywhere">
          {t('studio.key.works.one', { release: `${visible(pkg)} ${version}`, area: visible(inArea) })}
        </li>
      ))}
    </ul>
  )
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`key-${id}`} className="min-w-0 font-semibold wrap-anywhere">
          {shown}
        </h3>
        <Pill tone={TONES[state]}>{t(`studio.key.${state}`)}</Pill>
      </div>
      <KeyId id={id} />
      {from === 'file' && <p className="text-label text-secondary">{t('studio.key.fromFile')}</p>}
      {until !== null && <p className="text-label">{t(state === 'ended' ? 'studio.key.endedAt' : 'studio.key.endsAt', { at: at(until) })}</p>}
      {asked && <p className="text-label wrap-anywhere text-secondary">{t('studio.key.askedBy', { who: personName(texts, asked), at: at(asked.at), reason: visible(asked.reason) })}</p>}
      {agreed && <p className="text-label wrap-anywhere text-secondary">{t('studio.key.agreedBy', { who: personName(texts, agreed), at: at(agreed.at), reason: visible(agreed.reason) })}</p>}
      {takenBack && <p className="text-label wrap-anywhere">{t('studio.key.takenBackBy', { who: personName(texts, takenBack), at: at(takenBack.at), reason: visible(takenBack.reason) })}</p>}
      {from === 'page' && state === 'revoked' && !takenBack && <p className="text-label wrap-anywhere">{t('studio.key.linesMissing')}</p>}
      {works && (
        <div>
          <p className="text-label">{t('studio.key.works')}</p>
          {works}
        </div>
      )}
      {offered && <Signs offered={offered} page={page} />}
      {offered && page.mayDecide && from === 'page' && (
        <div className="pt-2">
          <AskForKey offered={offered} {...on} />
        </div>
      )}
      {page.mayDecide && from === 'page' && state === 'active' && (
        <div className="pt-2">
          <ReasonDialog
            label={t('studio.takeBack')}
            named={t('studio.takeBack.of', { name: shown })}
            title={t('studio.takeBack.title', { name: shown })}
            confirm={t('studio.takeBack.now')}
            confirmLook="danger"
            reasonLabel={t('studio.reason')}
            send={(reason) => client('studio.end_key', { params: { area, key: id }, body: { reason } })}
            failed={(failure) => <Refused failure={failure} />}
            refresh={() => void known.refresh()}
            at={known.at}
            hasArrived={() => known.data?.keys.some((other) => other.id === id && other.state === 'revoked') ?? false}
            said={() => t('studio.takeBack.done')}
            onDone={() => void known.refresh()}
            goesAway={toKeys}
          >
            <p className="text-label">{t('studio.takeBack.more')}</p>
            {works && (
              <div>
                <p className="text-label font-medium">{t('studio.takeBack.stops', { count: runs, runs: String(runs) })}</p>
                {works}
              </div>
            )}
          </ReasonDialog>
        </div>
      )}
    </>
  )
}
