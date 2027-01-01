/** The tab Drafts of the company map: what comes into the map as drafts from elsewhere. Today a model that the company has in another program (DRF-4). Behind its address `model` are the three steps. */
import { FileInput, PenLine } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, type CompanyModel } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatNumber } from '../../format'
import { Notice, PRIMARY_BUTTON_CLASS } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { CARD, ICON_TILE, SECTION_TITLE } from '../../studio/layout'
import { LINK, Problem } from '../../studio/ontology/parts'
import { mapPath } from '../paths'
import type { MapTabProps } from '../tabs'
import { beginAnother, BringModel } from './BringModel'
import { countWords, FORMATS, formatWord } from './model-words'
import { useSayCounts } from './say-counts'

const DRAFTS = 'drafts'
const MODEL = 'model'

export default function DraftsPage({ rest }: MapTabProps) {
  const { slug } = useCurrentOrg()
  const search = useShellSearch()
  if (rest === MODEL) return <BringModel again={new URLSearchParams(search).get('again')?.slice(0, 200) || null} backHref={mapPath(slug, DRAFTS)} />
  return rest === '' ? <Start /> : <NotFoundPage />
}

function Start() {
  const { t } = useTranslation()
  const id = useId()
  const org = useCurrentOrg()
  const { orgId, slug } = org
  const mayWrite = memberAllows(org, 'company_map.write')
  useSayCounts()
  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-5 p-4 text-label sm:p-6" data-map-drafts="">
      <section aria-labelledby={id} className={CARD}>
        <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
          <span className={ICON_TILE}><FileInput aria-hidden="true" className="size-5" /></span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h2 id={id} className={SECTION_TITLE}>{t('companyMap.model.title')}</h2>
            <p className="max-w-2xl text-secondary">{t('companyMap.model.about')}</p>
            <p className="text-label-sm text-secondary">{FORMATS.map((format) => formatWord(t, format)).join(' · ')}</p>
            {mayWrite
              ? <div><ShellLink href={mapPath(slug, `${DRAFTS}/${MODEL}`)} onClick={() => beginAnother(orgId)} className={PRIMARY_BUTTON_CLASS} data-model-open="">{t('companyMap.model.open')}</ShellLink></div>
              : <Notice tone="info">{t('companyMap.model.notAllowed')}</Notice>}
          </div>
        </div>
      </section>
      {mayWrite && <CameIn orgId={orgId} slug={slug} />}
      {mayWrite && (
        <section aria-labelledby={`${id}-hand`} className={CARD}>
          <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
            <span className={ICON_TILE}><PenLine aria-hidden="true" className="size-5" /></span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <h2 id={`${id}-hand`} className={SECTION_TITLE}>{t('companyMap.byHand.title')}</h2>
              <p className="max-w-2xl text-secondary">{t('companyMap.byHand.about')}</p>
              <p><ShellLink href={mapPath(slug, 'entries', 'page=new')} className={`${LINK} inline-flex min-h-7 items-center pointer-coarse:min-h-11`}>{t('companyMap.byHand.open')}</ShellLink></p>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

/** The models that came in, each with the way to a newer file. */
function CameIn({ orgId, slug }: { orgId: string; slug: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [read, setRead] = useState<{ models: CompanyModel[] } | { error: unknown } | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const stop = new AbortController()
    platform.call('companyMapModels.list', { params: { orgId } }, { signal: stop.signal }).then(({ models }) => { if (!stop.signal.aborted) setRead({ models }) }, (error: unknown) => { if (!stop.signal.aborted) setRead({ error }) })
    return () => stop.abort()
  }, [orgId, turn])
  const again = useCallback(() => { setRead(null); setTurn((now) => now + 1) }, [])
  if (read === null) return <LoadingRows label={t('companyMap.loading')} />
  if ('error' in read) return <Problem error={read.error} onRetry={again} />
  if (read.models.length === 0) return null
  return (
    <section aria-labelledby={id} className={CARD} data-models={read.models.length}>
      <h2 id={id} className={SECTION_TITLE}>{t('companyMap.model.before.title')}</h2>
      <ul role="list" className="flex min-w-0 flex-col">
        {read.models.map((model) => (
          <li key={model.name} className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-border py-2.5 first:border-t-0" data-model={model.name}>
            <div className="min-w-0 flex-[1_1_16rem]">
              <p className="font-medium wrap-anywhere"><bdi>{written(model.name)}</bdi></p>
              <p className="text-label-sm text-secondary wrap-anywhere">{[formatWord(t, model.format), countWords(t, 'numbers', model.numbers.taken), ...(model.numbers.left > 0 ? [t('companyMap.model.before.left', { count: model.numbers.left, number: formatNumber(model.numbers.left) })] : []), whereFrom(t, model), model.takenBy?.name ? t('companyMap.model.before.by', { name: model.takenBy.name, date: formatDate(model.takenAt) }) : formatDate(model.takenAt)].join(' · ')}</p>
            </div>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <ShellLink href={mapPath(slug, 'entries', new URLSearchParams({ source: `code ${model.name}` }).toString())} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`}>{t('companyMap.model.before.entries')}<span className="sr-only">: {written(model.name)}</span></ShellLink>
              <ShellLink href={mapPath(slug, `${DRAFTS}/${MODEL}`, new URLSearchParams({ again: model.name }).toString())} className={`${LINK} inline-flex min-h-7 items-center text-label-sm pointer-coarse:min-h-11`} data-model-newer="">{t('companyMap.model.before.newer')}<span className="sr-only">: {written(model.name)}</span></ShellLink>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function whereFrom(t: ReturnType<typeof useTranslation>['t'], { from }: CompanyModel): string {
  if (from.kind === 'files') return t('companyMap.model.before.files')
  return from.repository === null ? t('companyMap.model.before.hidden') : written([from.repository.name, from.repository.path].filter(Boolean).join('/'))
}
