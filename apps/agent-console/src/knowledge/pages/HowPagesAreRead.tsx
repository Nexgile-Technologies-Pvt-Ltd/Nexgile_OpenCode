/** How the pages of a website are read (KNW-3): as the site gives them, or in a browser that runs their scripts, and one page to try it with before anything is saved. */
import { useId, useState } from 'react'
import { inWords } from '../../i18n/in-words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { failureOf, Lost } from '../../state/lost.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Field } from '../../ui/PageField.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { addressIn, givenOf, LIMITS, linesOf, NO_BROWSER_WHYS, type NoBrowser, secondWayText, tookText, type TriedPage, WAYS_TO_READ, type WebsiteSource, whyOfPage, type WrittenSource, wrongSource } from '../sources.ts'
import type { OfBase } from './BasePage.tsx'
import { Refused } from './Refused.tsx'
import { FasterThanYou, KeepSource, type OfSource, useSourceForm } from './SourceCard.tsx'
import type { SourceFieldsProps } from './SourceFields.tsx'

/** The browser waits for a page that goes on and on, and then for the text of it. */
const TRY_MS = 120_000
const MONO = `${FIELD} font-mono`
/** The same in every language. */
const SUCH = { waitsFor: 'main article', leavesOut: 'nav, footer, .cookie', places: 'cdn.example.com' } as const

export function WayFields({ written: { read, waitsFor, leavesOut, places }, wrong, onChange, noBrowser }: SourceFieldsProps & { noBrowser: NoBrowser }) {
  const { t } = useTexts()
  const id = useId()
  // one that opens its pages in a browser already keeps that until somebody says something else
  const ways = WAYS_TO_READ.filter((way) => way === 'plain' || way === read || noBrowser === null)
  return (
    <div className="space-y-3">
      <div>
        {/* what stands above it has the same name, and whoever hears the page gets it once more here */}
        <Segments label={t('bases.sources.way')} field="read" options={ways.map((way) => ({ id: way, name: t(`bases.sources.way.${way}`) }))} chosen={read} onChoose={(way) => onChange({ read: way })} describedBy={id} />
        <p id={id} className="mt-1 text-label text-secondary">
          {t(`bases.sources.way.${read}.more`)}
        </p>
      </div>
      {noBrowser !== null && (
        <Notice title={t('bases.sources.noBrowser')} data-no-browser={noBrowser.why}>
          {inWords(t, NO_BROWSER_WHYS, noBrowser.why)}
        </Notice>
      )}
      {read !== 'plain' && (
        <Field field="waitsFor" label={t('bases.sources.waitsFor')} hint={t('bases.sources.waitsFor.more')} error={wrong.waitsFor ? t(wrong.waitsFor) : null}>
          {(shared) => <input {...shared} className={MONO} value={waitsFor} placeholder={SUCH.waitsFor} maxLength={LIMITS.selector} spellCheck={false} autoCapitalize="none" autoComplete="off" onChange={(event) => onChange({ waitsFor: event.target.value })} />}
        </Field>
      )}
      <Field field="leavesOut" label={t('bases.sources.leavesOut')} hint={t('bases.sources.leavesOut.more')} error={wrong.leavesOut ? t(wrong.leavesOut) : null}>
        {(shared) => <input {...shared} className={MONO} value={leavesOut} placeholder={SUCH.leavesOut} maxLength={LIMITS.selector} spellCheck={false} autoCapitalize="none" autoComplete="off" onChange={(event) => onChange({ leavesOut: event.target.value })} />}
      </Field>
      {read !== 'plain' && (
        <Field field="places" label={t('bases.sources.places')} hint={t('bases.sources.places.more')} error={wrong.places ? t(wrong.places, { most: LIMITS.places }) : null}>
          {(shared) => (
            <textarea {...shared} className={MONO} rows={Math.min(LIMITS.places, places.split('\n').length)} value={places} placeholder={SUCH.places} maxLength={3_000} spellCheck={false} autoCapitalize="none" onChange={(event) => onChange({ places: event.target.value })} />
          )}
        </Field>
      )}
    </div>
  )
}

/** `settings`: with which of them it was tried. */
type Try = { is: 'no' } | { is: 'sends' } | { is: 'found'; page: TriedPage; settings: string } | { is: 'failed'; why: ReturnType<typeof failureOf> }
interface TryParts {
  /** The address that somebody has written. Null: the first page of the source. */
  address: string | null
  onAddress(address: string): void
  isWrong: boolean
  shown: Try
  /** The settings are others than those with which the page was tried. */
  isOld: boolean
  go(): void
}

const settingsOf = (written: WrittenSource): string => JSON.stringify(givenOf(written).website)

/** `source`: null for a new one. */
export function useTry({ area, base }: Pick<OfBase, 'area' | 'base'>, source: string | null, written: WrittenSource, onWrong: () => void): TryParts {
  const { t } = useTexts()
  const { client, voice } = useConsole()
  const [address, setAddress] = useState<string | null>(null)
  const [shown, setShown] = useState<Try>({ is: 'no' })
  const [isWrong, setWrong] = useState(false)
  const go = (): void => {
    if (shown.is === 'sends') return
    const page = (address ?? linesOf(written.start)[0] ?? '').trim()
    const { title: _title, ...wrong } = wrongSource(written, { isNew: true })
    setWrong(addressIn(page) === null)
    if (addressIn(page) === null) return
    if (Object.keys(wrong).length > 0) return onWrong()
    const [{ website }, settings] = [givenOf(written), settingsOf(written)]
    setShown({ is: 'sends' })
    voice.say(t('bases.sources.try.waits'))
    client('knowledge_bases.try_page', { params: { area: area.id, base: base.id }, body: { address: page, ...(source !== null && { source }), website } }, { timeoutMs: TRY_MS }).then(
      (found) => {
        setShown({ is: 'found', page: found, settings })
        voice.say(t(found.why === null ? 'bases.sources.try.said' : 'bases.sources.try.said.not'))
      },
      (error: unknown) => setShown({ is: 'failed', why: failureOf(error) }),
    )
  }
  return { address, onAddress: setAddress, isWrong, shown, isOld: shown.is === 'found' && shown.settings !== settingsOf(written), go }
}

export function TryFields({ written, address, onAddress, isWrong, shown, go }: TryParts & { written: WrittenSource }) {
  const { t } = useTexts()
  const id = useId()
  const isBusy = shown.is === 'sends'
  return (
    <div className="space-y-2">
      <Field field="try" label={t('bases.sources.try.page')} error={isWrong ? t('bases.sources.try.wrong') : null}>
        {(shared) => (
          <input
            {...shared} value={address ?? linesOf(written.start)[0] ?? ''} maxLength={LIMITS.address} spellCheck={false} autoCapitalize="none" autoComplete="off" enterKeyHint="go" onChange={(event) => onAddress(event.target.value)}
            onKeyDown={(event) => {
              // in the form of a new source this key would add it
              if (event.key !== 'Enter') return
              event.preventDefault()
              go()
            }}
          />
        )}
      </Field>
      <Button look="main" aria-disabled={isBusy || undefined} aria-describedby={id} className="aria-disabled:cursor-default aria-disabled:opacity-50" onClick={go}>
        {t(isBusy ? 'bases.sources.try.busy' : 'bases.sources.try')}
      </Button>
      <p id={id} className="text-label">
        {t(written.read === 'plain' ? 'bases.sources.try.rules' : 'bases.sources.try.rules.browser')}
      </p>
    </div>
  )
}

const pathOf = (address: string): string => {
  const url = URL.parse(address)
  return url ? `${url.pathname}${url.search}${url.hash}` : address
}

/** The picture of the page and the text that was taken, beside each other. */
export function Tried({ shown, isOld, places, onPlace, level: Heading = 'h3' }: Pick<TryParts, 'shown' | 'isOld'> & { /** The hosts that the settings name by now. */ places: string; onPlace(host: string): void; level?: 'h2' | 'h3' }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const [isLarge, setLarge] = useState(false)
  if (shown.is === 'no' || shown.is === 'sends')
    return (
      <div className="flex h-full min-h-40 items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center text-label text-secondary">
        <p className="max-w-prose">{t(shown.is === 'no' ? 'bases.sources.try.none' : 'bases.sources.try.waits')}</p>
      </div>
    )
  if (shown.is === 'failed') return <div role="alert">{shown.why instanceof Lost ? <Notice kind="bad">{t('bases.sources.try.lost')}</Notice> : <Refused failure={{ error: shown.why, isHeard: true }} />}</div>
  const { page } = shown
  const { address, how, why, status, title, text, words, isCut, links, picture, marks, led, leadsTo } = page
  const isInBrowser = how?.way === 'browser'
  const second = how && secondWayText(texts, how, false)
  const missing = (how?.refused ?? []).filter((host) => !linesOf(places).includes(host))
  return (
    <section aria-labelledby={id} data-tried={address} className="space-y-3 rounded-lg border bg-paper px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <Heading id={id} className="min-w-0 flex-1 basis-40 text-label-lg font-semibold wrap-anywhere">
          <bdi>{visible(pathOf(address))}</bdi>
        </Heading>
        {how && (
          <Pill tone={isInBrowser ? 'info' : 'none'}>
            {t(isInBrowser ? 'bases.sources.way.browser' : 'bases.sources.way.plain')} · {tookText(texts, how)}
          </Pill>
        )}
      </div>
      {isOld && <Notice>{t('bases.sources.try.old')}</Notice>}
      {(second !== null || led.length > 0) && (
        <p className="text-label text-secondary wrap-anywhere">
          {second !== null && (isInBrowser ? t('bases.sources.try.second', { why: second }) : second)}
          {led.length > 0 && ` ${t('bases.sources.try.led', { from: visible(pathOf(led[0]!)) })}`}
        </p>
      )}
      {why !== null && (
        <Notice kind="bad" title={t('bases.sources.try.not')}>
          <p className="wrap-anywhere">
            {whyOfPage(texts, why)}
            {status !== null && status >= 400 && ` (${status})`}
            {leadsTo !== null && ` ${t('bases.sources.report.leadsTo')} ${visible(leadsTo)}`}
          </p>
        </Notice>
      )}
      {missing.length > 0 && (
        <Notice title={t('bases.sources.try.wants')}>
          <ul className="mt-1 space-y-2">
            {missing.map((host) => (
              <li key={host} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="min-w-0 font-mono wrap-anywhere">{visible(host)}</span>
                <Button aria-label={t('bases.sources.try.take.of', { host: visible(host) })} onClick={() => onPlace(host)}>
                  {t('bases.sources.try.take')}
                </Button>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {how?.isWhole === false && <p className="text-label">{t('bases.sources.second.notWhole')}</p>}
      {marks.length > 0 && <p className="text-label font-medium text-destructive">{t('bases.sources.report.mark')}</p>}
      <div className={`grid gap-3 ${picture === null || text === '' || isLarge ? '' : 'md:grid-cols-2'}`}>
        {picture !== null && (
          <figure className="min-w-0">
            <figcaption className="mb-1 text-label font-medium">{t('bases.sources.try.saw')}</figcaption>
            <img src={`data:image/jpeg;base64,${picture}`} alt={t('bases.sources.try.picture', { page: visible(title ?? pathOf(address)) })} className={`block w-full rounded-lg border object-cover object-top ${isLarge ? '' : 'max-h-120'}`} />
            {text !== '' && (
              <Button className="mt-2" onClick={() => setLarge(!isLarge)}>
                {t(isLarge ? 'bases.sources.try.smaller' : 'bases.sources.try.larger')}
              </Button>
            )}
          </figure>
        )}
        {text !== '' && (
          <div className="min-w-0">
            <p id={`${id}-text`} className="mb-1 text-label font-medium">
              {t('bases.sources.try.taken')}
            </p>
            {/* it is longer than its place, and the keyboard goes through it too */}
            <div role="region" aria-labelledby={`${id}-text`} tabIndex={0} className="max-h-120 overflow-auto rounded-lg border bg-fill px-3 py-3">
              <pre className="font-mono text-label whitespace-pre-wrap wrap-anywhere">{visible(text)}</pre>
              <p className="mt-4 font-mono text-label text-secondary wrap-anywhere">
                <bdi>{visible(address.replace(/^https?:\/\//, ''))}</bdi>
              </p>
            </div>
            <p className="mt-1 text-label text-secondary">
              {t('bases.sources.try.words', { count: words })} · {t('bases.sources.try.links', { count: links })}
              {isCut && ` · ${t('bases.sources.try.cut')}`}
            </p>
          </div>
        )}
      </div>
    </section>
  )
}

export const withPlace = (places: string, host: string): string => [...linesOf(places), host].join('\n')

/** On the page of a source, for whoever may change it. */
export function HowPagesAreRead(of: OfSource & { source: WebsiteSource; noBrowser: NoBrowser }) {
  const { t } = useTexts()
  const id = useId()
  const { form, fields, round, isDirty, isFaster, ...rest } = useSourceForm(of)
  const { written, onChange } = fields
  const tried = useTry(of, of.source.id, written, rest.keep)
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section aria-labelledby={id} className="rounded-lg border bg-paper px-4 py-4">
        <h2 id={id} className="mb-3 text-label-lg font-semibold">
          {t('bases.sources.way.title')}
        </h2>
        <div ref={form} className="space-y-4">
          <WayFields key={round} {...fields} noBrowser={of.noBrowser} />
          {isFaster && <FasterThanYou />}
          <KeepSource isDirty={isDirty} {...rest} />
          <TryFields {...tried} written={written} />
        </div>
      </section>
      <Tried {...tried} places={written.places} onPlace={(host) => onChange({ places: withPlace(written.places, host) })} />
    </div>
  )
}
