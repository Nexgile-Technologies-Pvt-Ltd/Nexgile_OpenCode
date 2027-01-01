/**
 * From a hosted Runtime to an own one, `/o/:orgSlug/studio/runtimes/hosted/move` (RDY-7, docs/agents/hosted-runtime.md#move-to-an-own-runtime): everything of it as one file at any time, while it works on; how the file gets
 * into an own Runtime; and the end of this one, whose last file has everything until then.
 */
import { type ReactNode, useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Download, KeyRound } from 'lucide-react'
import type { StudioHostedCopies, StudioHostedKeys, StudioHostedLook } from '@nexgile/platform-client'
import { formatBytes, formatDateTime, formatNumber } from '../../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ToldValue, ToldValues } from '../../../settings/components/ToldValues'
import { statusOf } from '../../../shell/errors'
import { FeatureDisabledPage } from '../../../shell/FlagGate'
import { useFlagOffByDefault } from '../../../shell/flags'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { useShellTitle } from '../../../shell/titles'
import { LINK, Problem } from '../../changes/parts'
import { useKeptAnswer, useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { useOnce } from '../../once'
import { studioHostedPath } from '../../paths'
import { useStep } from '../../release/parts'
import { goThere, type GoTo, KeysDialog, LeaveDialog } from '../real/EndCard'
import { Refused } from '../real/form'
import { useCopies } from './CopiesColumn'
import { copiesProblem } from './words'

const FLAG = 'studio.gaps.hst'
export const MOVE_GUIDE_URL = 'https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/agents/hosted-runtime.md#move-to-an-own-runtime'

function Step({ name, title, children }: { name: string; title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className={`${CARD} text-label`} data-hosted-move={name}>
      <h2 id={id} className={SECTION_TITLE}>{title}</h2>
      {children}
    </section>
  )
}

export interface MoveViewProps {
  client: StudioClient
  orgId: string
  orgSlug: string
  look: StudioHostedLook | null
  copies: StudioHostedCopies | null
  error: unknown
  onRetry(): void
  onLook(look: StudioHostedLook): void
  onCopies(copies: StudioHostedCopies): void
  goTo?: GoTo
}

export function MoveView({ client, orgId, orgSlug, look, copies, error, onRetry, onLook, onCopies, goTo = goThere }: MoveViewProps) {
  const { t } = useTranslation()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.hosted.leave.title')
  const [keys, setKeys] = useState<StudioHostedKeys | null>(null)
  const [isLeaving, setIsLeaving] = useState(false)
  const { busy, error: refused, run } = useStep(undefined, (_, caught) => copiesProblem(caught))
  const hosted = look?.hosted ?? null
  const file = copies?.export ?? null
  const mayOrder = look?.may.order === true
  const works = hosted?.state === 'ready'
  const isNone = error !== null && statusOf(error) === 404
  const params = { orgId }
  const once = useOnce()
  const make = () => void run('make', async () => onCopies(await once('make', (idempotencyKey) => client.call('studio.hosted.makeExport', { params, body: { hostedId: copies!.hostedId } }, { idempotencyKey }))))
  return (
    <div className={STUDIO_PAGE} data-studio-hosted-move={file?.state ?? 'none'} data-ready={copies || isNone ? '' : undefined}>
      <header className="flex min-w-0 max-w-5xl flex-col items-start gap-3">
        <ShellLink href={studioHostedPath(orgSlug)} className={PROJECT_BACK}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.hosted.title')}</ShellLink>
        <div className="flex min-w-0 flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.hosted.leave.title')}</h1>
          <p className={PAGE_DESCRIPTION}>{t('studio.hosted.move.intro')}</p>
        </div>
      </header>
      {isNone ? <Notice tone="info">{t('studio.hosted.watch.noRuntime')}</Notice> : error !== null && <Problem error={error} onRetry={onRetry} />}
      {(!look || !copies) && error === null && <LoadingRows label={t('studio.hosted.loading')} />}
      {look && copies && hosted && (
        <div className="flex min-w-0 max-w-3xl flex-col gap-4">
          <Step name="file" title={t('studio.hosted.move.file')}>
            <p>{t('studio.hosted.move.fileText')}</p>
            <div role="status" className="flex min-w-0 flex-col gap-1" data-hosted-export={file?.state ?? 'none'}>
              {file?.state === 'making' && <p className="font-medium">{t('studio.hosted.move.making')}</p>}
              {file?.state === 'failed' && <p className="font-medium text-destructive">{t('studio.hosted.move.failed')}</p>}
              {file?.state === 'made' && (
                <>
                  <p className="font-medium">{t('studio.hosted.leave.made', { size: formatBytes(file.bytes!), count: file.files!, formatted: formatNumber(file.files!), time: formatDateTime(file.madeAt!) })}</p>
                  <p className="text-label-sm text-secondary">{t('studio.hosted.move.deletes', { time: formatDateTime(file.deletesAt!) })}</p>
                </>
              )}
            </div>
            {file?.state === 'made' && file.sha256 && <ToldValues><ToldValue name="sha256" label={t('studio.hosted.leave.sum')} value={file.sha256} copy /></ToldValues>}
            <Refused error={refused} words={copiesProblem} />
            {mayOrder ? (
              <div role="group" aria-label={t('studio.hosted.move.file')} className="flex min-w-0 flex-wrap gap-2">
                {file?.state === 'made' && (
                  <>
                    <PrimaryButton disabled={busy !== null} className="min-h-10 gap-2" data-hosted-action="export" onClick={() => void run('export', async () => goTo((await client.call('studio.hosted.takeExport', { params: { orgId, exportId: file.id } })).address))}>
                      <Download aria-hidden="true" className="size-4" />{busy === 'export' ? t('studio.runtimes.busy') : t('studio.hosted.leave.download')}
                    </PrimaryButton>
                    <SecondaryButton disabled={busy !== null} className="min-h-10 gap-2" data-hosted-action="keys" onClick={() => void run('keys', async () => setKeys(await client.call('studio.hosted.exportKeys', { params })))}>
                      <KeyRound aria-hidden="true" className="size-4" />{t('studio.hosted.leave.keys')}
                    </SecondaryButton>
                  </>
                )}
                {file?.state !== 'making' && works && <SecondaryButton disabled={busy !== null} onClick={make} className="min-h-10" data-hosted-action="make-export">{busy === 'make' ? t('studio.runtimes.busy') : t(file ? 'studio.hosted.move.again' : 'studio.hosted.move.make')}</SecondaryButton>}
              </div>
            ) : <p className="text-label-sm text-secondary">{t('studio.hosted.move.who')}</p>}
          </Step>
          <Step name="own" title={t('studio.hosted.move.own')}>
            <ol role="list" className="flex min-w-0 list-decimal flex-col gap-1.5 ps-5">
              <li>{hosted.version ? t('studio.hosted.move.install', { version: hosted.version }) : t('studio.hosted.move.installAny')}</li>
              <li>{t('studio.hosted.move.bring')}</li>
              <li>{t('studio.hosted.move.signIn')}</li>
              <li>{t('studio.hosted.move.compare')}</li>
              <li>{t('studio.hosted.move.connect')}</li>
            </ol>
            <a href={MOVE_GUIDE_URL} target="_blank" rel="noopener" className={`${LINK} self-start`}>{t('studio.hosted.move.guide')}<span className="sr-only"> {t('studio.trial.newTab')}</span></a>
          </Step>
          <Step name="end" title={t('studio.hosted.move.end')}>
            <p>{t('studio.hosted.move.endText')}</p>
            {mayOrder && (works || hosted.state === 'changing') && <DangerButton onClick={() => setIsLeaving(true)} className="min-h-10 self-start" data-hosted-action="leave">{t('studio.hosted.leave.do')}</DangerButton>}
            {hosted.state === 'leaving' && <ShellLink href={studioHostedPath(orgSlug)} className={`${LINK} self-start`}>{t('studio.hosted.move.isLeaving')}</ShellLink>}
          </Step>
        </div>
      )}
      {keys && <KeysDialog keys={keys} onClose={() => setKeys(null)} />}
      {isLeaving && hosted && <LeaveDialog client={client} orgId={orgId} hosted={hosted} onClose={() => setIsLeaving(false)} onLook={onLook} />}
    </div>
  )
}

function Move({ client }: { client: StudioClient }) {
  const { orgId, slug } = useCurrentOrg()
  const read = useCallback((signal: AbortSignal) => client.call('studio.hosted.get', { params: { orgId } }, { signal }), [client, orgId])
  const answer = useRead(read)
  const { value, error } = useKeptAnswer(answer)
  const { copies, error: copiesError, again, onCopies } = useCopies(client, orgId)
  return (
    <MoveView
      client={client} orgId={orgId} orgSlug={slug} look={value} copies={copies} error={copiesError ?? error} onCopies={onCopies}
      onRetry={() => {
        answer.again()
        again()
      }}
      // the last file and the days until the end are on the page of the Runtime
      onLook={(look) => (look.hosted?.state === 'leaving' ? navigateShell(studioHostedPath(slug)) : answer.again())}
    />
  )
}

export default function MovePage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const state = useFlagOffByDefault(FLAG, orgId)
  if (state === 'wait') return <LoadingRows className="p-4 sm:p-8" label={t('studio.hosted.loading')} />
  if (state !== 'on') return <FeatureDisabledPage flag={FLAG} />
  return <Move key={orgId} client={client} />
}
