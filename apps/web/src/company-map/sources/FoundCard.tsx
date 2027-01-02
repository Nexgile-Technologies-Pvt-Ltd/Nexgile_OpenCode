/**
 * What waits for a word of whoever looks after the databases (CMP-3): a database that seems to be the same system as a source that is there, and one that a Runtime
 * tells of and nobody has taken in. Nothing of it happens by itself, because a Runtime in a house of its own can tell anything.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { withoutStrange } from '@nexgile/agent-spec/signs'
import { createIdempotencyKey, type CompanySourceFound, type CompanySourceSide, type CompanySourceWayRef } from '@nexgile/platform-client'
import { NotRead, Refused } from '../../cloud/data/parts'
import { CARD, LINK } from '../../cloud/looks'
import { useAnswer } from '../../cloud/use-answer'
import { useStep } from '../../cloud/use-step'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { codeOf, reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { sourcesPath } from '../paths'
import { foundWords, sideKey, sourceProblem, titleOfSystem } from './words'

const FIRST = 5
const SMALL = 'min-h-8 px-3 pointer-coarse:min-h-11'
type Fitting = CompanySourceFound & { fits: NonNullable<CompanySourceFound['fits']> }
const isFitting = (one: CompanySourceFound): one is Fitting => one.fits !== null
const isWay = (side: CompanySourceSide): side is CompanySourceWayRef => side.kind !== 'source'
/** A name of somewhere else has signs in it that nobody can see, or is there already. */
const NAMES_TRIED = 9
const cleanName = (name: string): string => startOf(withoutStrange(name.replace(/\p{Cc}+/gu, '')).trim(), 190) || 'Source'

/** "They are one": the one becomes a part of the source that is there, or both begin a new one. The answer: its key. */
async function makeOne(orgId: string, { side, fits }: Fitting): Promise<string> {
  const [into, other] = fits.side.kind === 'source' ? [fits.side, side] : side.kind === 'source' ? [side, fits.side] : [null, side]
  if (into) {
    const params = { orgId, source: into.key }
    const { source } = await platform.call('companySources.get', { params })
    return (await platform.call('companySources.join', { params, body: { expectedVersion: source.version ?? 1, with: other } }, { idempotencyKey: createIdempotencyKey() })).source.key
  }
  const ways = [fits.side, side].filter(isWay)
  const name = cleanName(fits.name)
  for (let n = 1; ; n++) {
    try {
      return (await platform.call('companySources.create', { params: { orgId }, body: { name: n === 1 ? name : `${name} (${n})`, ways } }, { idempotencyKey: createIdempotencyKey() })).source.key
    } catch (error) {
      if (codeOf(error) !== 'conflict' || reasonOf(error) !== 'name_taken' || n >= NAMES_TRIED) throw error
    }
  }
}

interface Done {
  words: string
  /** The source that there is now. */
  key: string | null
}

export function FoundCard({ waiting, isShown, onChanged }: { waiting: number; isShown: boolean; onChanged(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const [done, setDone] = useState<Done | null>(null)
  const said = useRef<HTMLParagraphElement>(null)
  const read = useAnswer(waiting > 0 ? orgId : null, (signal) => platform.call('companySources.found', { params: { orgId } }, { signal }))
  // the number comes with the list, which is read again and again: another one means that there is something new
  const { again } = read
  useEffect(() => { if (isShown) again() }, [waiting, isShown, again])
  // what somebody pressed is gone with its button
  useEffect(() => { if (done) said.current?.focus() }, [done])
  const { busy, error, run } = useStep()
  const items = read.value?.items ?? []
  const fitting = items.filter(isFitting)
  const loose = items.filter((one) => one.fits === null)
  const change = (step: () => Promise<Done>) => run(async () => {
    try {
      setDone(await step())
    } finally {
      again()
      onChanged()
    }
  })
  const takeIn = (ways: readonly CompanySourceWayRef[]) => change(async () => {
    const { made } = await platform.call('companySources.takeIn', { params: { orgId }, body: { ways: [...ways] } }, { idempotencyKey: createIdempotencyKey() })
    return { words: t('companyMap.sources.done.takenIn', { count: made, number: formatNumber(made) }), key: null }
  })
  const ways = loose.map(({ side }) => side).filter(isWay)
  if (waiting === 0 && !done) return null
  return (
    <section aria-labelledby="sources-found" className={`${CARD} flex flex-col gap-3 p-4`} data-sources-found={waiting}>
      <h3 id="sources-found" className={waiting > 0 ? 'text-label-lg font-semibold' : 'sr-only'}>{t('companyMap.sources.found.title')}</h3>
      {done && (
        <p ref={said} tabIndex={-1} role="status" data-press-result="" className="rounded-md bg-success-tint px-3 py-2 text-label-sm wrap-anywhere outline-none" data-sources-done="">
          {done.words}{done.key !== null && <>{' '}<ShellLink href={sourcesPath(slug, done.key)} className={LINK}>{t('companyMap.sources.done.look')}</ShellLink></>}
        </p>
      )}
      <Refused error={error} describe={sourceProblem} />
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={again} describe={sourceProblem} />}
      {!read.value && waiting > 0 && read.error === null && <p role="status" className="text-label-sm text-secondary" data-answer-waits="">{t('companyMap.sources.loading')}</p>}
      {waiting > 0 && fitting.length > 0 && (
        <Group title={t('companyMap.sources.found.one')} items={fitting}>
          {(one) => {
            const [name, other] = [foundWords(one, t), foundWords(one.fits, t)]
            return (
              <li key={sideKey(one.side)} className="flex min-w-0 flex-col gap-2 border-t border-border py-3 first:border-t-0 first:pt-0" data-found={one.name} data-found-how={one.fits.how}>
                <p className="text-label wrap-anywhere">{t('companyMap.sources.found.same', { one: name, other, system: titleOfSystem(one.system) })}</p>
                <p className="text-label-sm text-secondary">{t(`companyMap.sources.found.how.${one.fits.how}`)}</p>
                <span className="flex flex-wrap gap-2">
                  <PrimaryButton className={SMALL} disabled={busy} aria-label={t('companyMap.sources.found.yesFor', { one: name, other })} onClick={() => change(async () => ({ key: await makeOne(orgId, one), words: t('companyMap.sources.done.one', { one: name, other }) }))} data-found-yes="">{t('companyMap.sources.found.yes')}</PrimaryButton>
                  <SecondaryButton
                    className={SMALL} disabled={busy} aria-label={t('companyMap.sources.found.noFor', { one: name, other })} data-found-no=""
                    onClick={() => change(async () => {
                      await platform.call('companySources.apart', { params: { orgId }, body: { one: one.side, other: one.fits.side } }, { idempotencyKey: createIdempotencyKey() })
                      return { key: null, words: t('companyMap.sources.done.two', { one: name, other }) }
                    })}
                  >
                    {t('companyMap.sources.found.no')}
                  </SecondaryButton>
                </span>
              </li>
            )
          }}
        </Group>
      )}
      {waiting > 0 && loose.length > 0 && (
        <Group
          title={t('companyMap.sources.found.loose')} items={loose}
          foot={ways.length > 1 && <SecondaryButton className={`${SMALL} self-start`} disabled={busy} onClick={() => takeIn(ways)} data-take-all="">{t('companyMap.sources.found.takeAll', { count: ways.length, number: formatNumber(ways.length) })}</SecondaryButton>}
        >
          {(one) => (
            <li key={sideKey(one.side)} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border py-2.5 first:border-t-0 first:pt-0" data-found={one.name}>
              <span className="flex min-w-0 flex-1 basis-40 flex-col"><span className="text-label wrap-anywhere">{foundWords(one, t)}</span><span className="text-label-sm text-secondary wrap-anywhere">{titleOfSystem(one.system)}</span></span>
              {isWay(one.side) && <SecondaryButton className={SMALL} disabled={busy} aria-label={t('companyMap.sources.found.takeFor', { name: foundWords(one, t) })} onClick={() => takeIn([one.side as CompanySourceWayRef])} data-take-in="">{t('companyMap.sources.found.take')}</SecondaryButton>}
            </li>
          )}
        </Group>
      )}
    </section>
  )
}

function Group<T>({ title, items, foot, children }: { title: string; items: readonly T[]; foot?: ReactNode; children(item: T): ReactNode }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useState(false)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h4 className="text-label font-semibold">{title}</h4>
      <ul className="flex min-w-0 flex-col">{(isAll ? items : items.slice(0, FIRST)).map(children)}</ul>
      {!isAll && items.length > FIRST && <button type="button" className={`${LINK} self-start pointer-coarse:min-h-11`} onClick={() => setAll(true)} data-all-found="">{t('companyMap.sources.found.all', { count: items.length, number: formatNumber(items.length) })}</button>}
      {foot}
    </div>
  )
}
