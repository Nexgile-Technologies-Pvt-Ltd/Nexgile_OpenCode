/**
 * What would be different in the newer version of a ready skill for a copy that somebody has (BLD-6), in the library (`/o/:orgSlug/studio/skills/:textId/ready`) or in a project
 * (`/skills/ready/:readyId/in/:projectId/:name`): file by file, against the version that the copy is of. What people changed themselves stays, and where both changed the same
 * place, a person says whose words count.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_PROJECT_LIMITS, type StudioReadyNewer, type StudioReadyTakeNewer, type StudioReadyTakeNewerIn } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PAGE_TITLE, PROJECT_BACK } from '../../../pages/page-headings'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { reasonOf } from '../../../shell/errors'
import { LoadingRows } from '../../../shell/LoadingState'
import { useCurrentOrg } from '../../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../../shell/page-heading'
import { platform } from '../../../shell/platform'
import { navigateShell, useShellSearch } from '../../../shell/router'
import { ShellLink } from '../../../shell/ShellLink'
import { FileChooser } from '../../changes/InFiles'
import { Problem } from '../../changes/parts'
import { useRead } from '../../changes/use-read'
import type { StudioClient } from '../../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../../layout'
import { useOnce } from '../../once'
import { studioNewerReadyPath, studioProjectPath, studioReadySkillPath, studioSkillPath, type ReadyCopyAt } from '../../paths'
import { textOf } from '../../project/name'
import { LABEL, useStep, WordsField } from '../../release/parts'
import { useUnsentText } from '../../unsent'
import { useWhileOn } from '../../while-on'
import { noteFor, OneNewer, ownWords, pairsOf, useSides } from '../from/OneNewer'
import { Refused } from '../parts'
import { inProjectProblem, skillProblem } from '../skill-words'
import { useEntryTitle } from '../../project/title'

/** The page of the copy. */
const placeOf = (slug: string, at: ReadyCopyAt): string => (at.in === 'library' ? studioSkillPath(slug, at.textId) : studioProjectPath(slug, at.projectId))
const keyOf = (at: ReadyCopyAt): string => (at.in === 'library' ? at.textId : `${at.projectId} ${at.name}`)
const problemOf = (at: ReadyCopyAt) => (at.in === 'library' ? skillProblem : inProjectProblem)

function Newer({ client, at, next, onAgain }: { client: StudioClient; at: ReadyCopyAt; next: StudioReadyNewer; onAgain(): void }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const query = new URLSearchParams(useShellSearch())
  const { readyId, version, newest, changes, base, files, own } = next
  const { sides, setSide, against, open, choices } = useSides(files)
  const [note, setNote] = useUnsentText(`skills.ready.${keyOf(at)}.${newest}`)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, problemOf(at))
  const isBusy = busy !== null
  const take = () => void run('take', async ({ isThere }) => {
    if (at.in === 'library') {
      const [params, body] = [{ orgId, textId: at.textId }, { newest, base, choices, note: textOf(note) } satisfies StudioReadyTakeNewer]
      await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.readySkills.takeNewer', { params, body }, { idempotencyKey }))
    } else {
      const words = textOf(note) || startOf(t('studio.skills.ready.next.message', { name: at.name, version: newest }), STUDIO_PROJECT_LIMITS.message)
      const [params, body] = [{ orgId, projectId: at.projectId, name: at.name }, { newest, base, choices, message: words } satisfies StudioReadyTakeNewerIn]
      await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.readySkills.takeNewerIn', { params, body }, { idempotencyKey }))
    }
    setNote('')
    if (isThere()) navigateShell(placeOf(slug, at))
  })
  const isOvertaken = ['newer_ready', 'newer_version', 'no_newer', 'own_changes', 'no_copy'].includes(reasonOf(error) ?? '')
  return (
    <>
      <section aria-labelledby="ready-newer-files" className={CARD} data-newer={newest} data-newer-of={version} data-newer-own={own}>
        <h2 id="ready-newer-files" className={SECTION_TITLE}>{t('studio.skills.from.next.files')}</h2>
        <p className="text-label-sm text-secondary wrap-anywhere">{t('studio.skills.ready.next.place', { newest, version })}</p>
        <ul role="list" className="flex min-w-0 flex-col gap-1 text-label" data-newer-changes={changes.length}>{changes.map((one) => <li key={one.version} className="wrap-anywhere"><span className="font-medium tabular-nums">{one.version}</span> {one.what}</li>)}</ul>
        <p className="text-label" data-newer-own-words="">{ownWords(t, own, against.length)}</p>
        <FileChooser files={pairsOf(files)} file={query.get('file')} pathOf={({ file }) => studioNewerReadyPath(slug, readyId, at, { file: file ?? null })} noteOf={noteFor(t, files, sides)}>
          {({ path }) => <OneNewer key={path} file={files.find((one) => one.path === path)!} side={sides.get(path)} disabled={isBusy} onSide={(side) => setSide(path, side)} />}
        </FileChooser>
      </section>
      <section aria-labelledby="ready-newer-take" className={CARD}>
        <h2 id="ready-newer-take" className={SECTION_TITLE}>{t('studio.skills.ready.next.take')}</h2>
        <p className="text-label-sm text-secondary">{t(at.in === 'library' ? 'studio.skills.ready.next.aboutLibrary' : 'studio.skills.ready.next.aboutProject')}</p>
        <div className="flex min-w-0 max-w-2xl flex-col gap-1">
          <WordsField name="ready-newer-note" label={t('studio.skills.from.next.note')} hint={t(at.in === 'library' ? 'studio.skills.from.next.noteHint' : 'studio.skills.ready.next.noteHint')} value={note} maxLength={STUDIO_PROJECT_LIMITS.message} disabled={isBusy} onChange={setNote} />
        </div>
        <Refused error={error} problemOf={problemOf(at)} />
        {isOvertaken && <SecondaryButton onClick={onAgain} className="self-start" data-newer-again="">{t('common.retry')}</SecondaryButton>}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          <PrimaryButton onClick={take} disabled={isBusy || open > 0} aria-busy={isBusy} aria-describedby={open > 0 ? 'ready-newer-open' : undefined} data-newer-take="">{t(at.in === 'library' ? 'studio.skills.from.next.take' : 'studio.skills.ready.next.intoProject')}</PrimaryButton>
          {open > 0 && <p id="ready-newer-open" className={LABEL} data-newer-open={open}>{t('studio.skills.from.next.sideOpen', { count: open, number: formatNumber(open) })}</p>}
        </div>
      </section>
    </>
  )
}

function OpenNewer({ client, at }: { client: StudioClient; at: ReadyCopyAt }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const [where, id, name] = at.in === 'library' ? ['library', at.textId, ''] as const : ['project', at.projectId, at.name] as const
  const read = useCallback((signal: AbortSignal) => (where === 'library'
    ? client.call('studio.readySkills.newer', { params: { orgId, textId: id } }, { signal })
    : client.call('studio.readySkills.newerIn', { params: { orgId, projectId: id, name } }, { signal })), [client, orgId, where, id, name])
  const { value, error, reading, again } = useRead(read)
  useEntryTitle(at.in === 'library' ? value?.title : at.name, t('studio.skills.from.next.short'))
  /** Another answer starts with new choices. */
  const [turn, setTurn] = useState(0)
  const off = useWhileOn(error, orgId)
  if (off) return off
  const problem = error === null ? null : problemOf(at)(t, error)
  const copy = value && (at.in === 'library' ? written(value.title) : t('studio.skills.ready.next.copyIn', { name: at.name, project: written(value.title) }))
  return (
    <div className={STUDIO_PAGE} data-ready-newer-page={at.in} data-ready={value ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <ShellLink href={placeOf(slug, at)} className={`${PROJECT_BACK} min-h-6`} data-newer-back=""><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t(at.in === 'library' ? 'studio.skills.from.next.back' : 'studio.skills.ready.next.backToProject')}</ShellLink>
        <h1 ref={heading} tabIndex={-1} dir="auto" className={PAGE_TITLE}>{copy === null ? t('studio.skills.from.next.short') : t('studio.skills.from.next.title', { title: copy })}</h1>
        {value && <ShellLink href={studioReadySkillPath(slug, value.readyId)} className="text-label-sm font-medium text-accent underline underline-offset-2">{t('studio.skills.ready.next.toReady')}</ShellLink>}
      </header>
      {problem && (problem.isRefusal ? <Refused error={error} problemOf={problemOf(at)} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {!value && error === null && <LoadingRows label={t('studio.skills.from.next.loading')} />}
      {value && <Newer key={`${value.newest} ${value.base} ${turn}`} client={client} at={at} next={value} onAgain={() => { setTurn(turn + 1); again() }} />}
    </div>
  )
}

export default function ReadyNewerPage({ at, client = platform }: { at: ReadyCopyAt; client?: StudioClient }) {
  return <OpenNewer key={`${useCurrentOrg().orgId} ${keyOf(at)}`} at={at} client={client} />
}
