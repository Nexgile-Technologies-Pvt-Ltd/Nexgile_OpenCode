/** One source of a knowledge base: how it stands, what the last reading brought, and for whoever may do it what is read and how often. */
import { useId, useRef, useState } from 'react'
import { type Shown, useConsole, useNow, useTexts, useWayOn } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { Link } from '../../ui/Link.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { Pill, type PillTone } from '../../ui/Pill.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { momentIn } from '../../ui/time.ts'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { basePath, sourcePath } from '../address.ts'
import { pathText, whatText, whoText, whyClosed } from '../document-systems.ts'
import {
  CHANGED, changedSource, countsOf, isOfSystem, isWebsite, nameOf, type NoBrowser, readsAnew, repeatText, siteOf, type Source, stateOfSource, takenText, type WebsiteSource, whyNothing, whyOfReading, type WrittenSource, type WrongSource, writtenOf, wrongSource,
} from '../sources.ts'
import { systemCalled } from '../systems.ts'
import type { OfBase } from './BasePage.tsx'
import { useAct } from './act.tsx'
import { Refused } from './Refused.tsx'
import { MainFields, MoreFields, StartField } from './SourceFields.tsx'
import { SystemMark } from './SystemMark.tsx'

export type SourcesAnswer = { sources: Source[]; noBrowser?: NoBrowser }
export interface OfSource extends Pick<OfBase, 'area' | 'base'> {
  source: Source
  /** All sources of the base. */
  known: Shown<SourcesAnswer>
}
/** How often it was read, with the reading that goes on. */
const readingsOf = (source: Source | undefined): number => source?.open?.number ?? source?.last?.number ?? 0
const sourceIn = ({ sources }: SourcesAnswer, id: string): Source | undefined => sources.find((one) => one.id === id)

export const DOTS: Record<PillTone, string> = { good: 'bg-success-solid', bad: 'bg-destructive-solid', info: 'bg-info-solid', none: 'border border-control' }

/** Its name, how it stands, and the two buttons. `level`: of its heading. */
export function SourceHead({ area, base, source, known, level: Heading, isOpen = false }: OfSource & { level: 'h2' | 'h3'; isOpen?: boolean }) {
  const texts = useTexts()
  const { t, language } = texts
  const { client } = useConsole()
  const now = useNow()
  const act = useAct(known)
  const params = { area: area.id, base: base.id, source: source.id }
  const { tone, text } = stateOfSource(texts, source, now, base.timeZone)
  const isThere = isOfSystem(source)
  /** Which site it is, or which place. */
  const about = isThere ? whatText(texts, source) : isWebsite(source) ? visible(siteOf(source)) : ''
  const why = !source.open && source.last && source.last.state !== 'done' ? whyOfReading(texts, source.last, isThere) : null
  const nothing = whyNothing(source)
  const name = visible(nameOf(source))
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
          {isThere ? <SystemMark system={source.kind} /> : <Icon name="globe" className="mt-0.5 size-5 shrink-0 text-accent" />}
          <div className="min-w-0">
            <Heading id={`source-${source.id}`} tabIndex={-1} className="text-label-lg font-semibold wrap-anywhere">
              {isOpen ? (
                <bdi>{name}</bdi>
              ) : (
                <Link to={sourcePath(area.id, base.id, source.id)} className="underline-offset-2 hover:underline">
                  <bdi>{name}</bdi>
                </Link>
              )}
            </Heading>
            {name !== about && (
              <p className="text-label text-secondary wrap-anywhere">
                <bdi>{about}</bdi>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p id={`source-${source.id}-state`} data-state={tone} className="flex items-center gap-2 text-label">
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${DOTS[tone]}`} />
            {text}
          </p>
          <Button
            aria-label={t('bases.sources.read.of', { site: name })}
            disabled={act.isBusy}
            // the keyboard stays on it while the site is read, and what follows is not cut off by it
            aria-disabled={source.open !== null || undefined}
            aria-describedby={source.open ? `source-${source.id}-state` : undefined}
            className="aria-disabled:cursor-default aria-disabled:opacity-50"
            onClick={() => source.open === null && void act.run(() => client('knowledge_bases.read_source', { params }), { isDone: (all) => readingsOf(sourceIn(all, source.id)) > readingsOf(source), said: t('bases.sources.read.said') })}
          >
            {t('bases.sources.read')}
          </Button>
          {source.pausedAt ? (
            <Button aria-label={t('bases.sources.resume.of', { site: name })} disabled={act.isBusy} onClick={() => void act.run(() => client('knowledge_bases.resume_source', { params }), { isDone: (all) => sourceIn(all, source.id)?.pausedAt === null, said: t('bases.sources.resume.said') })}>
              {t('bases.sources.resume')}
            </Button>
          ) : (
            <Button aria-label={t('bases.sources.pause.of', { site: name })} disabled={act.isBusy} onClick={() => void act.run(() => client('knowledge_bases.pause_source', { params }), { isDone: (all) => (sourceIn(all, source.id)?.pausedAt ?? null) !== null, said: t('bases.sources.pause.said') })}>
              {t('bases.sources.pause')}
            </Button>
          )}
        </div>
      </div>
      {act.trouble}
      {why !== null && (
        <Notice kind={source.last!.state === 'failed' ? 'bad' : 'info'}>
          <p>{why}</p>
          {source.last!.state === 'failed' && source.documents > 0 && <p>{t(isThere ? 'bases.sources.stays.there' : 'bases.sources.stays', { count: source.documents })}</p>}
          {source.failures > 1 && <p>{t('bases.sources.failures', { count: source.failures })}</p>}
        </Notice>
      )}
      {nothing !== null && <Notice kind="bad">{t(`bases.sources.nothing.${nothing}`)}</Notice>}
      {source.last?.isCut && !source.open && <Notice>{isWebsite(source) ? t('bases.sources.cut', { count: source.website.most }) : t('bases.sources.cut.there')}</Notice>}
      {isOpen && isThere && (
        <p className="text-label text-secondary wrap-anywhere">
          <bdi>{pathText(source.system.names)}</bdi> · {t('bases.sources.whoReads', { who: whoText(texts, source) })} · {repeatText(texts, source.repeats)}
          {source.system.url !== null && (
            <>
              {' · '}
              <a href={source.system.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {t('bases.sources.original', { system: systemCalled(source.kind).title })}
              </a>
            </>
          )}
        </p>
      )}
      {source.closed.length > 0 && (
        <Notice title={t('bases.sources.closed', { count: source.closed.reduce((sum, { count }) => sum + count, 0) })} data-closed="">
          <ul className={source.closed.length > 1 ? 'ms-4 list-disc' : ''}>
            {source.closed.map((one) => (
              <li key={one.why}>
                {source.closed.length > 1 && `${one.count}: `}
                {whyClosed(texts, one)}
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {isOpen && isWebsite(source) && (
        <p className="text-label text-secondary wrap-anywhere">
          {[
            t('bases.sources.what', { pages: takenText(texts, source.website) || t('bases.sources.take.every'), depth: source.website.depth, most: new Intl.NumberFormat(language).format(source.website.most) }), repeatText(texts, source.repeats),
            source.website.files && t('bases.sources.withFiles'), source.website.connection !== null && t('bases.sources.signsIn', { connection: visible(source.website.connection) }),
          ].filter(Boolean).join(' · ')}
        </p>
      )}
    </>
  )
}

/** What the last reading brought. Each number leads to its pages. */
/** `isReport`: the report stands below, so nothing has to lead to it. */
export function Counts({ area, base, source, isReport = false }: Pick<OfSource, 'area' | 'base' | 'source'> & { isReport?: boolean }) {
  const { t, language } = useTexts()
  const all = countsOf(source)
  if (source.last === null) return null
  const to = (asked: Parameters<typeof sourcePath>[3]): string => sourcePath(area.id, base.id, source.id, asked)
  return (
    <div className="flex flex-wrap items-center gap-2 text-label">
      <Link to={to({ show: 'all' })} className="inline-flex min-h-6 items-center rounded-2xl border px-2.5 py-0.5 font-medium hover:bg-fill-hover pointer-coarse:min-h-11">
        {t(isOfSystem(source) && !systemCalled(source.kind).isOfPages ? 'bases.sources.files.count' : 'bases.sources.pages', { count: source.documents })}
      </Link>
      {all.map(({ of, groups, count, tone }) => (
        <Link key={of} to={to(of === 'marked' ? { show: 'marked' } : { show: groups.join(',') })} className="inline-flex min-h-6 items-center rounded-2xl underline-offset-2 hover:underline pointer-coarse:min-h-11">
          <Pill tone={tone}>{t(`bases.sources.count.${of}`, { count })}</Pill>
        </Link>
      ))}
      {!isReport && (
        <Link to={to({ show: CHANGED.join(',') })} className="inline-flex min-h-6 items-center font-semibold text-accent underline-offset-2 hover:underline pointer-coarse:min-h-11">
          {t('bases.sources.see')}
        </Link>
      )}
      {source.nextAt && !source.open && <span className="text-secondary">{t('bases.sources.next', { at: momentIn(language, Date.parse(source.nextAt), base.timeZone) })}</span>}
    </div>
  )
}

export function SourceCard(of: OfSource & { source: WebsiteSource }) {
  const { source } = of
  return (
    <li>
      <section aria-labelledby={`source-${source.id}`} data-source={source.id} className="space-y-3 rounded-lg border bg-paper px-4 py-4">
        <SourceHead {...of} level="h3" isOpen={!source.may.set} />
        {source.may.set ? <SourceForm {...of} /> : <Counts {...of} />}
      </section>
    </li>
  )
}

/** What somebody changes at a website: until it is saved nothing of it holds. `isHidden`: whether a field stands behind something that has to be opened first. */
export function useSourceForm({ area, base, source, known }: OfSource & { source: WebsiteSource }, onHidden: (field: string) => void = () => {}) {
  const texts = useTexts()
  const { t } = texts
  const { client } = useConsole()
  /** What the person began with. */
  const [first, setFirst] = useState(source)
  const [written, setWritten] = useState<WrittenSource>(() => writtenOf(texts, source))
  const [wrong, setWrong] = useState<WrongSource>({})
  const [round, setRound] = useState(0)
  const form = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const act = useAct(known)
  const isWrong = Object.keys(wrongSource(written, { isNew: false })).length > 0
  const changed = isWrong ? null : changedSource(first, written)
  const isDirty = isWrong || changed !== null
  const takeNew = (): void => {
    setFirst(source)
    setWritten(writtenOf(texts, source))
    setWrong({})
    setRound(round + 1)
  }
  // this person has just changed it, or has not begun to: the card shows what holds
  if (first.seen !== source.seen && (!isDirty || (changed !== null && changedSource(source, written) === null))) takeNew()
  const fields = { written, wrong, onChange: (more: Partial<WrittenSource>) => setWritten({ ...written, ...more }) }
  const keep = (): void => {
    const found = wrongSource(written, { isNew: false })
    setWrong(found)
    const [field] = Object.keys(found)
    if (field !== undefined) {
      onHidden(field)
      return focusOn(() => form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select, textarea)`))
    }
    if (changed === null) return
    void act.run(() => client('knowledge_bases.set_source', { params: { area: area.id, base: base.id, source: source.id }, body: { ...changed, seen: first.seen } }), {
      isDone: ({ sources }) => sources.some((one) => one.id === source.id && isWebsite(one) && changedSource(one, written) === null),
      said: t(readsAnew(changed) ? 'bases.sources.kept.reads' : 'bases.sources.kept'),
    })
  }
  const trouble = act.trouble
  const isFaster = isDirty && first.seen !== source.seen
  return { form, fields, round, changed, isDirty, isFaster, isBusy: act.isBusy, keep, discard: takeNew, trouble }
}

/** To save what was changed, or to go back to what holds. */
export function KeepSource({ changed, isDirty, isBusy, keep, discard, trouble }: Pick<ReturnType<typeof useSourceForm>, 'changed' | 'isDirty' | 'isBusy' | 'keep' | 'discard' | 'trouble'>) {
  const { t } = useTexts()
  const id = useId()
  return (
    <>
      {isDirty && (
        <div className="flex flex-wrap items-center gap-3">
          <Button look="main" disabled={isBusy} aria-describedby={id} onClick={keep}>
            {t('bases.sources.keep')}
          </Button>
          <Button disabled={isBusy} onClick={discard}>
            {t('bases.sources.discard')}
          </Button>
          <p id={id} className="min-w-0 flex-1 basis-48 text-label text-secondary">
            {readsAnew(changed) && t('bases.sources.keep.reads')}
          </p>
        </div>
      )}
      {trouble}
    </>
  )
}
export function FasterThanYou() {
  const { t } = useTexts()
  return (
    <div role="alert">
      <Notice title={t('bases.sources.faster')}>{t('bases.sources.faster.more')}</Notice>
    </div>
  )
}

function SourceForm(of: OfSource & { source: WebsiteSource }) {
  const { area, base, source } = of
  const { t } = useTexts()
  const [isMore, setMore] = useState(false)
  const { form, fields, round, isDirty, isFaster, ...rest } = useSourceForm(of, (field) => ['start', 'title'].includes(field) && setMore(true))
  return (
    <div ref={form} className="space-y-3">
      <MainFields key={round} {...fields} />
      {!isDirty && <Counts {...of} />}
      {isFaster && <FasterThanYou />}
      <p className="text-label">
        <span className="text-secondary">{t('bases.sources.way')}:</span> {t(`bases.sources.way.${source.website.read}`)} ·{' '}
        <Link to={sourcePath(area.id, base.id, source.id)} aria-label={t('bases.sources.way.change.of', { site: visible(nameOf(source)) })} className="inline-flex min-h-6 items-center underline underline-offset-2 pointer-coarse:min-h-11">
          {t('bases.sources.way.change')}
        </Link>
      </p>
      <details open={isMore} onToggle={(event) => setMore(event.currentTarget.open)}>
        <summary className="min-h-6 cursor-pointer text-label font-medium pointer-coarse:min-h-11">{t('bases.sources.more')}</summary>
        {isMore && (
          <div className="mt-3 max-w-2xl space-y-4">
            <StartField {...fields} />
            <MoreFields area={area} {...fields} />
            <DeleteSource {...of} />
          </div>
        )}
      </details>
      <KeepSource isDirty={isDirty} {...rest} />
    </div>
  )
}

const WAYS = ['stay', 'go'] as const

export function DeleteSource({ area, base, source, known }: OfSource) {
  const { t } = useTexts()
  const { client } = useConsole()
  const leadOn = useWayOn()
  // nobody would ask any more who may read them there, so they cannot stay
  const isBound = source.system?.rights === 'there'
  const usual = isBound ? 'go' : 'stay'
  const [way, setWay] = useState<(typeof WAYS)[number]>(usual)
  return (
    <ReasonDialog
      label={t('bases.sources.delete')}
      confirmLook="danger"
      title={t('bases.sources.delete.title', { site: visible(nameOf(source)) })}
      confirm={t('bases.sources.delete.go')}
      reasonLabel={null}
      isForm
      onOpen={() => setWay(usual)}
      send={() => client('knowledge_bases.delete_source', { params: { area: area.id, base: base.id, source: source.id }, query: { documents: way } })}
      failed={(failure) => <Refused failure={failure} />}
      refresh={() => void known.refresh()}
      at={known.at}
      hasArrived={() => known.data !== undefined && sourceIn(known.data, source.id) === undefined}
      said={() => t('bases.sources.delete.said')}
      onDone={() => {
        void known.refresh()
        // on the page of the source alone there is nothing left
        leadOn(basePath(area.id, base.id, 'sources'))
      }}
      goesAway
    >
      {source.documents === 0 ? (
        <p className="text-label">{t('bases.sources.delete.none')}</p>
      ) : isBound ? (
        <div className="space-y-2 text-label">
          <p>{t('bases.sources.delete.bound', { count: source.documents, system: systemCalled(source.kind).title })}</p>
          <p>{t(base.needsApproval && !base.may.approve ? 'bases.sources.delete.takeOut.waits' : 'bases.sources.delete.takeOut.more')}</p>
        </div>
      ) : (
        <fieldset className="space-y-2 text-label">
          <legend className="mb-2">{t('bases.sources.delete.more', { count: source.documents })}</legend>
          {WAYS.map((one) => (
            <label key={one} className="flex min-h-8 items-start gap-2 pointer-coarse:min-h-11">
              <input type="radio" name="documents" checked={way === one} onChange={() => setWay(one)} className="mt-0.5 size-4 shrink-0" />
              <span>
                <span className="block font-medium">{t(one === 'go' ? 'bases.sources.delete.takeOut' : 'bases.sources.delete.stay')}</span>
                <span className="block text-secondary">{t(one === 'stay' ? 'bases.sources.delete.stay.more' : base.needsApproval && !base.may.approve ? 'bases.sources.delete.takeOut.waits' : 'bases.sources.delete.takeOut.more')}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </ReasonDialog>
  )
}
