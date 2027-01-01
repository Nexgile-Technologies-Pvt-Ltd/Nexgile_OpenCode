/**
 * "Are we affected?", `/o/:orgSlug/agents/security/packages?q=…` (SCN-4, docs/cloud/are-we-affected.md): one question over the packages of all
 * repositories, which were read from their lock files after each push. No workspace is needed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import type { PackageHit } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { Notice, SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { usePeriodicRefresh } from '../../../settings/components/use-periodic-refresh'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { flagsStore } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { WeakCodeGuide } from '../../WeakCodeGuide'
import { packagesPath, questionOf, securityPath } from '../asked'
import { CARD, LINK, NotRead } from '../parts'
import { securityProblem } from '../problems'
import type { SecurityClient } from '../use-findings'
import { Answer } from './Answer'
import { Lists, News } from './Cards'
import { Question } from './Question'
import { RepairPackages } from './RepairPackages'
import { Repositories } from './Repositories'
import { useOverview, usePackageAnswer, useRepositories } from './use-packages'
import { answerWords } from './words'

const REFRESH_MS = 60_000
/** While repositories are read, or an agent works on one of them. */
const REFRESH_WORKS_MS = 5_000

export function PackagesPage({ client }: { client: SecurityClient }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const question = questionOf(useShellSearch())
  const overview = useOverview(client, orgId)
  const answer = usePackageAnswer(client, orgId, question)
  const [{ query, isUnread }, setFilter] = useState({ query: '', isUnread: false })
  const repositories = useRepositories(client, orgId, { query, isUnread })
  const [repairing, setRepairing] = useState<{ hits: readonly PackageHit[] | null } | null>(null)
  const [said, setSaid] = useState('')
  const [started, setStarted] = useState<{ question: string; count: number } | null>(null)
  const heading = usePageHeadingFocus()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLHeadingElement>(null)

  const [overviewAgain, answerAgain, repositoriesAgain] = [overview.again, answer.again, repositories.again]
  const refresh = useCallback(() => { overviewAgain(); repositoriesAgain(); if (question) answerAgain() }, [overviewAgain, answerAgain, repositoriesAgain, question])
  const isAtWork = (overview.value?.waiting ?? 0) > 0 || repositories.list?.items.some(({ places }) => places.some(({ isReading }) => isReading)) || answer.value?.items.some(({ finding }) => finding?.isGiven)
  usePeriodicRefresh(refresh, isAtWork ? REFRESH_WORKS_MS : REFRESH_MS)

  const isOff = [overview.error, answer.error, repositories.error].some((error) => error !== null && securityProblem(error).isOff === true)
  useEffect(() => {
    if (isOff) void flagsStore.load(orgId)
  }, [isOff, orgId])
  // what came as an answer is said once, for whoever does not see it appear
  const now = answer.isOther ? null : answer.value
  const spoken = useRef('')
  useEffect(() => {
    if (now === null || spoken.current === question) return
    spoken.current = question
    if (now.asked.kind !== 'unclear') setSaid(answerWords(t, now))
  }, [now, question, t])
  if (isOff) return <FeatureDisabledPage flag="cloud.findings" />

  const { value } = overview
  const look = (words: string) => {
    setStarted(null)
    if (words === question) answer.again()
    else navigateShell(packagesPath(slug, words))
  }
  const showUnread = () => {
    setFilter({ query: '', isUnread: true })
    list.current?.focus()
    list.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <div className="mx-auto flex w-full max-w-[100rem] min-w-0 flex-col gap-4 px-4 pt-4 pb-8 font-sans wrap-break-word text-foreground sm:px-8 sm:pt-5" data-packages-page="" data-ready={value && (question === '' || answer.error !== null || now) ? '' : undefined}>
      <ShellLink href={securityPath(slug)} className={PROJECT_BACK} data-back-to-list=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('web.security.title')}</ShellLink>
      <header className="flex min-w-0 flex-col gap-1">
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('web.security.packages.title')}</h1>
        <p className={PAGE_DESCRIPTION}>{t('web.security.packages.intro')}</p>
      </header>
      <p role="status" className="sr-only" data-said="">{said}</p>
      {value?.problem && (
        <Notice tone="info">
          {t(value.problem === 'not_linked' ? 'web.security.packages.notShown.notLinked' : 'web.security.packages.notShown.hostUnavailable')}
          {value.problem === 'not_linked' && <> <ShellLink href="/account/git-accounts" className={LINK} data-link-account="">{t('web.security.notShown.link')}</ShellLink></>}
        </Notice>
      )}
      {overview.error !== null && <NotRead error={overview.error} reading={overview.reading} onRetry={overview.again} />}
      {!value && overview.error === null && <LoadingRows label={t('web.security.packages.loading')} />}
      {value && value.repositories === 0 && (
        <div className={`${CARD} flex flex-col items-start gap-3 px-5 py-8`} data-no-repository="">
          <h2 className="text-label-lg font-semibold">{t('web.security.packages.empty.title')}</h2>
          <p className="max-w-3xl text-label text-secondary">{t(value.hasOthers ? 'web.security.packages.empty.others' : 'web.security.packages.empty.about')}</p>
          {value.mayMark && !value.hasOthers && <ShellLink href={`/o/${encodeURIComponent(slug)}/settings/git`} className={`${SECONDARY_BUTTON_CLASS} min-h-10`} data-connect="">{t('web.security.packages.empty.connect')}</ShellLink>}
        </div>
      )}
      {value && value.repositories > 0 && (
        <>
          <Question question={question} slug={slug} answer={now} isLooking={question !== '' && answer.reading && answer.isOther} input={input} onLook={look} />
          {started && started.question === question && (
            <Notice tone="info">
              <span data-started={started.count}>{t('web.security.packages.repair.started', { count: started.count, number: formatNumber(started.count) })} <ShellLink href={securityPath(slug)} className={LINK}>{t('web.security.packages.repair.watch')}</ShellLink></span>
            </Notice>
          )}
          {question !== '' && <Answer read={answer} overview={value} slug={slug} onRepair={(hits) => setRepairing({ hits })} onUnread={showUnread} />}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            <News overview={value} slug={slug} />
            <Lists client={client} orgId={orgId} answer={now} overview={value} rows={repositories.list?.items ?? []} onSaid={setSaid} />
          </div>
          <Repositories
            client={client} orgId={orgId} mayMark={value.mayMark} read={repositories} overview={value} query={query} isUnread={isUnread} heading={list} onSaid={setSaid}
            onQuery={(next) => setFilter((last) => ({ ...last, query: next }))} onUnread={(next) => setFilter((last) => ({ ...last, isUnread: next }))}
          />
        </>
      )}
      <WeakCodeGuide part="packages" />
      {repairing && now && (
        <RepairPackages
          client={client} orgId={orgId} question={question} answer={now} hits={repairing.hits} onClose={() => setRepairing(null)} onOld={answer.again}
          onStarted={({ pieces }) => {
            setRepairing(null)
            setStarted({ question, count: pieces.length })
            setSaid(t('web.security.packages.repair.started', { count: pieces.length, number: formatNumber(pieces.length) }))
            refresh()
          }}
        />
      )}
    </div>
  )
}
