/**
 * The scanners of an organisation, `/o/:orgSlug/agents/security/scanners` (SCN-3, docs/cloud/other-scanners.md): which ones are read, when they were
 * read last, what is wrong with them, and which repository each of their projects is.
 */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Pause, Play, Plus, RefreshCw } from 'lucide-react'
import type { FindingSource, FindingSources } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { KeptInCode } from '../../settings/kept-in-code/KeptInCode'
import { FeatureDisabledPage } from '../../shell/FlagGate'
import { flagsStore } from '../../shell/flags'
import { LoadingRows } from '../../shell/LoadingState'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { ShellLink } from '../../shell/ShellLink'
import { wholeList } from '../../shell/whole-list'
import { type RepositoryChoice, repositoriesOf } from '../repositories'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { WeakCodeGuide } from '../WeakCodeGuide'
import { AddScanner, ChangeScanner } from './AddScanner'
import { securityPath } from './asked'
import { CARD, LINK, NotRead, Refused } from './parts'
import { scannerProblem, securityProblem } from './problems'
import { holdsWords, isByRepository, problemWord, readWords, SCANNER_KEYS, whereWords } from './scanner-words'
import { ScannerProjects } from './ScannerProjects'
import type { SecurityClient } from './use-findings'

const REFRESH_MS = 60_000
const REFRESH_READS_MS = 3_000

function Scanner({ client, orgId, source, repositories, mayManage, mayRead, isFirst, onPut, onSaid, onAgain, onChange, onRemove }: {
  client: SecurityClient
  orgId: string
  source: FindingSource
  repositories: readonly RepositoryChoice[] | null
  mayManage: boolean
  mayRead: boolean
  /** Its projects stand open: it is the only one, or it waits for somebody to place them. */
  isFirst: boolean
  onPut(source: FindingSource): void
  onSaid(words: string): void
  onAgain(): void
  onChange(): void
  onRemove(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(isFirst)
  const step = useStep()
  const { projects, problem, toWrite, refused, isPaused, isReading } = source
  const name = written(source.name)
  const counted = (key: string, count: number) => t(key, { count, number: formatNumber(count) })
  const run = (work: () => Promise<FindingSource>, words: string) => step.run(async () => {
    try {
      onPut(await work())
      onSaid(words)
    } catch (error) {
      if (securityProblem(error).isOld) onAgain()
      throw error
    }
  })
  const params = { orgId, sourceId: source.id }
  return (
    <li aria-labelledby={`${id}-name`} className={`${CARD} flex flex-col gap-3 p-4 sm:p-5`} data-scanner={source.id} data-scanner-of={source.kind} data-scanner-reading={isReading ? '' : undefined}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-0.5">
          <h2 id={`${id}-name`} dir="auto" className="text-label-lg font-semibold wrap-anywhere">{name}</h2>
          <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{[name === t(SCANNER_KEYS[source.kind].name) ? null : t(SCANNER_KEYS[source.kind].name), whereWords(source)].filter(Boolean).join(' · ')}</p>
          <p className="text-label-sm" data-scanner-read={source.lastReadAt ?? ''}>{readWords(t, source)}</p>
          <p className="text-label-sm text-secondary" data-scanner-holds="">{holdsWords(t, source)}</p>
          <p className="text-label-sm text-secondary" data-scanner-directions={String(source.writesBack)}>{t(source.writesBack ? 'web.security.scanners.bothWays' : 'web.security.scanners.oneWay')}</p>
          {problem && <p role="alert" className="mt-1 text-label-sm text-destructive wrap-anywhere" data-scanner-problem={problem}>{problemWord(t, problem)} {source.lastReadAt && t('web.security.scanners.asBefore')}</p>}
          {projects.unplaced > 0 && <p className="mt-1 text-label-sm font-medium" data-unplaced={projects.unplaced}>{counted('web.security.scanners.unplaced', projects.unplaced)}</p>}
          {projects.troubled > 0 && <p className="mt-1 text-label-sm font-medium" data-troubled={projects.troubled}>{counted('web.security.scanners.troubled', projects.troubled)}</p>}
          {toWrite > 0 && <p className="text-label-sm text-secondary" data-to-write={toWrite}>{counted('web.security.scanners.toWrite', toWrite)}</p>}
          {refused > 0 && <p className="text-label-sm text-secondary" data-refused-there={refused}>{counted('web.security.scanners.refusedThere', refused)}</p>}
        </div>
        <div role="group" aria-labelledby={`${id}-name`} className="flex flex-wrap gap-2 empty:hidden">
          {mayRead && !isPaused && <SecondaryButton onClick={() => run(() => client.call('security.sources.read', { params }), t('web.security.scanners.saidReads', { name }))} disabled={step.busy || isReading} className="min-h-9 gap-2" data-read-scanner=""><RefreshCw aria-hidden="true" className={`size-4 ${isReading ? 'motion-safe:animate-spin' : ''}`} />{t('web.security.scanners.readNow')}</SecondaryButton>}
          {mayManage && (
            <>
              <SecondaryButton onClick={() => run(() => client.call('security.sources.change', { params, body: { version: source.version, isPaused: !isPaused } }), t(isPaused ? 'web.security.scanners.saidGoesOn' : 'web.security.scanners.saidPaused', { name }))} disabled={step.busy} className="min-h-9 gap-2" data-pause-scanner="">
                {isPaused ? <Play aria-hidden="true" className="size-4" /> : <Pause aria-hidden="true" className="size-4" />}{t(isPaused ? 'web.security.scanners.goOn' : 'web.security.scanners.pause')}
              </SecondaryButton>
              <SecondaryButton onClick={onChange} disabled={step.busy} className="min-h-9" aria-haspopup="dialog" data-change-scanner="">{t('web.security.scanners.change.button')}</SecondaryButton>
              <SecondaryButton onClick={onRemove} disabled={step.busy} className="min-h-9" aria-haspopup="dialog" data-remove-scanner="">{t('web.security.scanners.remove.button')}</SecondaryButton>
            </>
          )}
        </div>
      </div>
      <Refused error={step.error} />
      <button type="button" className={`${LINK} min-h-8 self-start`} aria-expanded={isOpen} aria-describedby={`${id}-name`} onClick={() => setOpen(!isOpen)} data-show-projects="">{t(isOpen ? 'web.security.scanners.hideProjects' : 'web.security.scanners.showProjects')}</button>
      {isOpen && <ScannerProjects client={client} orgId={orgId} source={source} repositories={repositories} mayManage={mayManage} onChanged={(words) => { onSaid(words); onAgain() }} />}
    </li>
  )
}

type Dialog = { kind: 'add' } | { kind: 'change' | 'remove'; id: string }

export function ScannersPage({ client, orgId, slug }: { client: SecurityClient; orgId: string; slug: string }) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  const read = useAnswer<FindingSources>(orgId, (signal) => client.call('security.sources.list', { params: { orgId } }, { signal }))
  const { value, again, put } = read
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState('')
  const mustPlace = (value?.mayManage && value.items.some(({ kind }) => !isByRepository(kind))) ?? false
  const repositories = useAnswer(mustPlace ? orgId : null, (signal) => repositoriesOf(client, orgId, signal, wholeList(orgId)))
  usePeriodicRefresh(again, value?.items.some(({ isReading }) => isReading) ? REFRESH_READS_MS : REFRESH_MS)
  const isOff = read.error !== null && securityProblem(read.error).isOff === true
  useEffect(() => {
    if (isOff) void flagsStore.load(orgId)
  }, [isOff, orgId])
  const take = useCallback((source: FindingSource) => {
    if (value) put({ ...value, items: value.items.some(({ id }) => id === source.id) ? value.items.map((one) => (one.id === source.id ? source : one)) : [...value.items, source] })
  }, [value, put])
  if (isOff) return <FeatureDisabledPage flag="cloud.findings" />

  const about = dialog && dialog.kind !== 'add' ? (value?.items.find(({ id }) => id === dialog.id) ?? null) : null
  const add = value?.mayManage && <PrimaryButton onClick={() => setDialog({ kind: 'add' })} className="min-h-10 gap-2" aria-haspopup="dialog" data-add-scanner=""><Plus aria-hidden="true" className="size-4" />{t('web.security.scanners.add.button')}</PrimaryButton>
  return (
    <div className="mx-auto flex w-full max-w-[64rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5" data-scanners-page="" data-ready={value ? '' : undefined}>
      <ShellLink href={securityPath(slug)} className={PROJECT_BACK} data-back-to-list=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.security.title')}</ShellLink>
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.security.scanners.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('web.security.scanners.intro')}</p>
        </div>
        {value && value.items.length > 0 && add}
      </header>
      <p role="status" className="sr-only" data-said="">{said}</p>
      <KeptInCode page="security" kinds={['security-sources', 'security-projects']} />
      {read.error !== null && <NotRead error={read.error} reading={read.reading} onRetry={again} />}
      {!value && read.error === null && <LoadingRows label={t('web.security.scanners.loading')} />}
      {value?.items.length === 0 && (
        <div className={`${CARD} flex flex-col items-start gap-3 px-5 py-8`} data-no-scanners="">
          <h2 className="text-label-lg font-semibold">{t('web.security.scanners.none.title')}</h2>
          <p className="max-w-3xl text-label text-secondary">{t(value.mayManage ? 'web.security.scanners.none.about' : 'web.security.scanners.none.aboutOthers')}</p>
          {add}
        </div>
      )}
      {value && value.items.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {value.items.map((source) => (
            <Scanner
              key={source.id} client={client} orgId={orgId} source={source} repositories={repositories.value} mayManage={value.mayManage} mayRead={value.mayRead} isFirst={value.items.length === 1}
              onPut={take} onSaid={setSaid} onAgain={again} onChange={() => setDialog({ kind: 'change', id: source.id })} onRemove={() => setDialog({ kind: 'remove', id: source.id })}
            />
          ))}
        </ul>
      )}
      {repositories.error !== null && <NotRead error={repositories.error} reading={repositories.reading} onRetry={repositories.again} />}
      <WeakCodeGuide part="scanners" />
      {dialog?.kind === 'add' && <AddScanner client={client} orgId={orgId} onClose={() => setDialog(null)} onAdded={(source) => { take(source); setDialog(null); setSaid(t('web.security.scanners.saidAdded', { name: written(source.name) })) }} />}
      {dialog?.kind === 'change' && about && <ChangeScanner client={client} orgId={orgId} source={about} onClose={() => setDialog(null)} onOld={again} onChanged={(source) => { take(source); setDialog(null); setSaid(t('web.security.scanners.saidChanged', { name: written(source.name) })) }} />}
      {dialog?.kind === 'remove' && about && (
        <ConfirmDialog
          name="remove-scanner" danger title={t('web.security.scanners.remove.title', { name: written(about.name) })} description={<p>{t('web.security.scanners.remove.about')}</p>} confirmLabel={t('web.security.scanners.remove.save')} busyLabel={t('web.security.scanners.remove.busy')}
          describe={(error) => scannerProblem(error, about.kind)} onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.call('security.sources.remove', { params: { orgId, sourceId: about.id } })
            if (value) put({ ...value, items: value.items.filter(({ id }) => id !== about.id) })
            setDialog(null)
            setSaid(t('web.security.scanners.saidRemoved', { name: written(about.name) }))
          }}
        />
      )}
    </div>
  )
}
