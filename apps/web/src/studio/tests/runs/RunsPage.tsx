/** A set of tests out of many real runs (EVA-6): each run with how it ended and whether that was right, what was replaced in them, and their way into the project. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioTestCase, StudioTestSet } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { SecondaryButton, SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { ShellLink } from '../../../shell/ShellLink'
import { MoreButton, Problem } from '../../changes/parts'
import { BADGE } from '../../judges/parts'
import { CARD } from '../../layout'
import type { TakeFocus } from '../../meanwhile'
import { studioProjectPath } from '../../paths'
import { useNameInTitle } from '../../project/title'
import { CaseLists, CaseSearch, DeleteSet, FEW, LockForm, type SetPageProps } from '../SetPage'
import { Refused, Section } from '../parts'
import { CASE_LISTS, type CaseList } from '../place'
import { useSaveSet } from '../SaveSet'
import { useCases, type Cases } from '../use-cases'
import { WithRelease } from '../WithRelease'
import { mainField } from './end'
import { IntoProject } from './IntoProject'
import { Replaced } from './Replaced'
import { RunRow, useRowMoves } from './RunRow'

/** Somebody goes through 300 runs with a key: the numbers of the page are read again when the keys rest. */
const REST = 700

export function RunsPage({ client, params, hrefOf, onMove, heading, set, list, search, onSearch, mayEdit, mayDecide, version, onShown, onChanged, onSay, onDeleted, onReload }: Omit<SetPageProps, 'fields' | 'testedTitle' | 'hasQuality'> & { onShown(): void; /** Reads the newest version of the project. */ onReload(): Promise<void> }) {
  const { t } = useTranslation()
  useNameInTitle(set.title)
  useEffect(onShown, [onShown])
  const { slug } = useCurrentOrg()
  const [isDeleting, setDeleting] = useState(false)
  const saved = useSaveSet(params, set)
  const runs = set.runs!
  const ofSet = useMemo(() => ({ ...params, setId: set.id }), [params, set.id])
  const lists = CASE_LISTS.filter((name) => name !== 'locked' || mayDecide)
  const counts: Record<CaseList, number> = { open: set.cases.open, ready: set.cases.ready, locked: set.locked, left_out: set.cases.leftOut }
  const shown = list && lists.includes(list) ? list : set.cases.open > 0 ? 'open' : 'ready'
  // the list that somebody goes through stays, also when its last run is decided
  const [first] = useState(shown)
  const open = list && lists.includes(list) ? list : first
  const total = set.cases.open + set.cases.ready + set.cases.leftOut + set.locked
  const tests = runs.from?.tests ?? total
  const [found, setFound] = useState<Cases['found']>(null)
  const project = useRef<HTMLHeadingElement>(null)

  const rest = useRef<ReturnType<typeof setTimeout>>()
  const readLater = useCallback(() => {
    clearTimeout(rest.current)
    rest.current = setTimeout(onChanged, REST)
  }, [onChanged])
  useEffect(() => () => clearTimeout(rest.current), [])

  return (
    <>
      <header className="flex min-w-0 flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 ref={heading} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{set.title}</h2>
            <span className={`${BADGE} bg-sunken text-secondary`} data-rows={total}>{t('studio.tests.runs.rows', { count: total, number: formatNumber(total) })}</span>
            {runs.counts.toLookAt > 0 && <span className={`${BADGE} bg-fill-selected text-foreground`} data-to-look-at={runs.counts.toLookAt}>{t('studio.tests.runs.toLookAt', { count: runs.counts.toLookAt, number: formatNumber(runs.counts.toLookAt) })}</span>}
          </div>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">
            {runs.from ? t('studio.tests.runs.from', { runtime: runs.from.runtime }) : t('studio.tests.runs.fromFile')} {set.owner ? t('studio.tests.sets.owner', { name: set.owner.name ?? t('studio.tests.somebody') }) : t('studio.tests.sets.noOwner')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {total > 0 && saved.buttons}
          {mayEdit && <ShellLink href={hrefOf({ set: set.id, page: 'saved' })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-take-in="">{t('studio.tests.saved.takeIn')}</ShellLink>}
          {mayDecide && <ShellLink href={hrefOf({ set: set.id, page: 'edit' })} onClick={onMove} className={SECONDARY_BUTTON_CLASS} data-edit-set="">{t('studio.tests.set.edit')}</ShellLink>}
          {mayDecide && <SecondaryButton onClick={() => setDeleting(true)} data-delete-set="">{t('studio.tests.set.delete')}</SecondaryButton>}
        </div>
      </header>
      <Refused error={saved.error} />
      {total < tests && <p className="text-label-sm text-secondary" data-not-all-came={total}>{t('studio.tests.runs.notAll', { count: tests, number: formatNumber(total), all: formatNumber(tests) })}</p>}
      {runs.asked && (
        <p className="lg:hidden">
          <button type="button" onClick={() => project.current?.focus()} className="rounded-sm text-label-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent" data-to-change="">{t('studio.tests.runs.waitsBelow')}</button>
        </p>
      )}
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          {(total >= FEW || search !== '') && <CaseSearch search={search} onSearch={onSearch} found={search === '' ? null : (found?.[open] ?? null)} notSearched={mayDecide ? 0 : set.locked} />}
          <CaseLists lists={lists} open={open} counts={counts} found={search === '' ? null : found} words={(one) => `studio.tests.runs.list.${one}`} hrefOf={(name) => hrefOf({ set: set.id, list: name, search })} onOpen={() => onSay(null)} />
          <Rows
            key={open} client={client} params={params} set={set} list={open} search={search} onFound={setFound} mayDecide={mayDecide} version={version} onChanged={readLater} onSay={onSay} heading={heading}
            codeHref={(path) => studioProjectPath(slug, params.projectId, 'code', { file: path })}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {runs.from && <Replaced client={client} params={ofSet} from={runs.from} cases={total} />}
          <IntoProject
            client={client} params={ofSet} set={set} mayEdit={mayEdit} heading={project} onRefused={onChanged}
            onDone={(words, isNew) => {
              onSay(words)
              onChanged()
              if (isNew) void onReload()
            }}
          />
          <WithRelease {...{ client, params, set, hrefOf, onMove, mayDecide }} hasQuality onSaid={onSay} />
          {mayDecide && set.cases.ready + set.locked > 0 && <LockForm client={client} params={params} set={set} onLocked={(words) => { onSay(words); onChanged() }} />}
        </div>
      </div>
      {isDeleting && <DeleteSet client={client} params={params} set={set} total={total} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </>
  )
}

function Rows({ client, params, heading, set, list, search, onFound, mayDecide, version, onChanged, onSay, codeHref }: Pick<SetPageProps, 'client' | 'params' | 'heading' | 'search' | 'mayDecide' | 'version' | 'onChanged' | 'onSay'> & {
  set: StudioTestSet
  list: CaseList
  onFound(found: Cases['found']): void
  codeHref(path: string): string
}) {
  const { t } = useTranslation()
  const { cases, more, found, choices, error, reading, next, again, put } = useCases(client, params, set.id, list, search, version)
  const ofSet = useMemo(() => ({ ...params, setId: set.id }), [params, set.id])
  useEffect(() => {
    if (!reading) onFound(found)
  }, [reading, found, onFound])
  const main = useMemo(() => mainField(cases ?? [], choices), [cases, choices])
  const { list: rows, move } = useRowMoves(cases?.length ?? 0, () => { if (more) next() })
  /** It stays where it is until the list is opened again, so that nothing jumps under their hands. */
  const changed = (one: StudioTestCase, words: string) => {
    put(one)
    onSay(words)
    onChanged()
  }
  const outdated = async (one: StudioTestCase, focus: TakeFocus) => {
    const now = await again()
    onChanged()
    if (now === null || now.some(({ id }) => id === one.id)) return
    onSay(t('studio.tests.decide.elsewhere'))
    focus(heading.current)
  }
  if (!cases) return error === null ? <p role="status" className="text-secondary">{t('studio.tests.reading')}</p> : <Problem error={error} onRetry={() => void again()} />
  if (cases.length === 0) return <Section title={t('studio.tests.runs.title')} name="runs"><p className="text-secondary" data-cases={list} data-ready={reading ? undefined : ''}>{t(search === '' ? `studio.tests.runs.none.${list}` : 'studio.tests.search.none')}</p></Section>
  return (
    <section aria-label={t('studio.tests.runs.title')} className={CARD} data-tests-part="runs" data-cases={list} data-ready={reading ? undefined : ''} aria-busy={reading}>
      <p className="text-label-sm text-secondary" data-run-keys="">{t(mayDecide ? 'studio.tests.runs.keys' : 'studio.tests.runs.keysOfReader')}</p>
      <div className="flex min-w-0 flex-col">
        <div aria-hidden="true" className="hidden min-w-0 gap-4 pb-2 text-label-sm text-secondary md:grid md:grid-cols-[minmax(0,2.4fr)_minmax(0,1.2fr)_minmax(10.5rem,1.2fr)]">
          <span dir="auto" className="ps-5.5">{main?.title ?? t('studio.tests.runs.column.input')}</span><span>{t('studio.tests.runs.column.result')}</span><span>{t('studio.tests.runs.column.right')}</span>
        </div>
        <ul ref={rows} role="list" className="flex min-w-0 flex-col">
          {cases.map((one, index) => (
            <RunRow
              key={one.id} client={client} params={ofSet} one={one} number={index + 1} choices={choices.find(({ workflow }) => workflow === one.run?.workflow)} main={main} mayDecide={mayDecide} codeHref={codeHref} onChanged={changed}
              onOutdated={(focus) => void outdated(one, focus)} onMove={(by) => move(index, by)}
            />
          ))}
        </ul>
        {error !== null && <Problem error={error} onRetry={more ? next : () => void again()} />}
        {more && <MoreButton onMore={next} reading={reading} className="mt-3 w-fit" data-more-cases="">{t(reading ? 'studio.tests.reading' : 'studio.tests.runs.more')}</MoreButton>}
      </div>
    </section>
  )
}
