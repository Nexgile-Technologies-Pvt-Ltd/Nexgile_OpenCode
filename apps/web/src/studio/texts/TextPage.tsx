/**
 * One shared text (#1771): what it says, which projects have which version of it, and what it said before. Whoever may change packages writes
 * the next version here. No project has it before somebody takes it there.
 */
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { memberAllows, type StudioText, type StudioTextAt } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PAGE_DESCRIPTION, PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { detailNumber, reasonOf } from '../../shell/errors'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import { FOCUS, LINK, Problem, Reading, SaidHere } from '../changes/parts'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { CARD, SECTION_TITLE, STUDIO_PAGE } from '../layout'
import { usePress } from '../meanwhile'
import { MoreNotSeen, WhoKeeps } from '../not-seen'
import { useOnce } from '../once'
import { studioProjectPath, studioTextPath, studioTextsPath } from '../paths'
import { useStep } from '../release/parts'
import { untilGone } from '../studio-errors'
import { Belongs, mayOnThing, UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { keepUnsent } from '../unsent'
import { useWhileOn } from '../while-on'
import { EMPTY, fieldsOf, isSame, keptOf, placeOf, type Fields } from './fields'
import { Refused, VersionMark } from './parts'
import { textProblem } from './text-words'
import { TextForm } from './TextForm'
import { useEntryTitle } from '../project/title'

const Words = ({ children }: { children: string }) => <pre dir="auto" tabIndex={0} className={`max-h-[32rem] min-w-0 overflow-auto rounded-lg border border-border bg-sunken p-3 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere ${FOCUS}`} data-text-words="">{written(children)}</pre>

function Back({ orgSlug }: { orgSlug: string }) {
  const { t } = useTranslation()
  return <ShellLink href={studioTextsPath(orgSlug)} className={`${PROJECT_BACK} self-start`}><ArrowLeft aria-hidden="true" className="size-4 text-accent rtl:rotate-180" />{t('studio.texts.back')}</ShellLink>
}

/** Writes the next version. When somebody else was faster, what the person wrote stays, and they see what the other one wrote. */
function Change({ client, now, onWritten }: { client: StudioClient; now: StudioText; onWritten(next: StudioText): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { id, version } = now.text
  const newest = fieldsOf(now)
  const [kept] = useState(() => keptOf(id))
  const [fields, setFields] = useState<Fields>(kept ?? newest)
  const [base, setBase] = useState(Number(kept?.base ?? version))
  const [said, setSaid] = useState<string | null>(null)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, textProblem)
  const isBehind = base < version
  const change = (next: Fields) => {
    setFields(next)
    setSaid(null)
    keepUnsent(placeOf(id), isSame(next, newest) && next.note === '' ? null : { ...next, base: String(base) })
  }
  const start = (from: StudioText) => {
    setFields(fieldsOf(from))
    setBase(from.text.version)
    keepUnsent(placeOf(id), null)
  }
  const send = (sent: Fields, on: number) => void run('write', async () => {
    if (!isBehind && isSame(sent, newest)) return setSaid(t('studio.texts.nothingNew'))
    const body = { ...sent, base: on }
    try {
      const next = await once(body, (idempotencyKey) => client.call('studio.texts.write', { params: { orgId, textId: id }, body }, { idempotencyKey }))
      onWritten(next)
      start(next)
      setSaid(t('studio.texts.saved', { version: next.text.version }))
    } catch (caught) {
      if (reasonOf(caught) !== 'newer_version' || detailNumber(caught, 'currentVersion') === undefined) throw caught
      onWritten(await client.call('studio.texts.get', { params: { orgId, textId: id } }))
    }
  })
  return (
    <TextForm value={fields} onChange={change} onSend={(sent) => send(sent, isBehind ? version : base)} busy={busy !== null} hasNote isStored={isSame(fields, newest) && fields.note === ''}>
      {isBehind && (
        <Notice tone="info">
          <p data-text-behind={version}>{t('studio.texts.behind', { version, name: now.text.writtenBy?.name ?? t('studio.changes.maker.nobody') })}</p>
          <details className="mt-2 min-w-0"><summary className={`cursor-pointer font-medium ${FOCUS}`}>{t('studio.texts.behindShow', { version })}</summary><div className="mt-2"><Words>{now.body}</Words></div></details>
        </Notice>
      )}
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <PrimaryButton type="submit" disabled={busy !== null} data-text-save="">{isBehind ? t('studio.texts.saveOver', { version: version + 1 }) : t('studio.texts.save', { version: version + 1 })}</PrimaryButton>
        {(isBehind || !isSame(fields, newest)) && <SecondaryButton onClick={() => { start(now); setSaid(null) }} disabled={busy !== null} data-text-undo="">{t('studio.texts.undo')}</SecondaryButton>}
        <SaidHere isResult>{said && <p className="text-label-sm" data-text-said="">{said}</p>}</SaidHere>
      </div>
    </TextForm>
  )
}

function Uses({ now: { text, uses, unseen }, orgSlug }: { now: StudioText; orgSlug: string }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="text-uses" className={CARD} data-text-uses={uses.length}>
      <h2 id="text-uses" className={SECTION_TITLE}>{t('studio.texts.uses')}</h2>
      {(uses.length > 0 || unseen === 0) && <p className="text-label-sm text-secondary">{uses.length === 0 ? t('studio.texts.usesNone') : t('studio.texts.usesAbout')}</p>}
      {uses.length > 0 && (
        <ul role="list" className="flex max-h-96 min-w-0 flex-col divide-y divide-border overflow-y-auto">
          {uses.map((use) => (
            <li key={use.project.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2" data-text-use={use.project.id}>
              <ShellLink href={studioProjectPath(orgSlug, use.project.id)} dir="auto" className={`${LINK} inline-flex min-h-6 min-w-0 items-center wrap-anywhere`}>{written(use.project.title)}</ShellLink>
              <VersionMark has={use} newest={text.version} />
            </li>
          ))}
        </ul>
      )}
      <MoreNotSeen unseen={unseen} seen={uses.length} />
    </section>
  )
}

function Versions({ client, now: { text, versions } }: { client: StudioClient; now: StudioText }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [shown, setShown] = useState<number | null>(null)
  const read = useCallback((signal: AbortSignal): Promise<StudioTextAt> => client.call('studio.texts.version', { params: { orgId, textId: text.id, version: shown! } }, { signal }), [client, orgId, text.id, shown])
  const { value, error, again } = useRead(shown === null ? null : read)
  return (
    <section aria-labelledby="text-versions" className={CARD} data-text-versions={versions.length}>
      <h2 id="text-versions" className={SECTION_TITLE}>{t('studio.texts.versions')}</h2>
      <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
        {versions.map(({ version, note, writtenBy, writtenAt }) => (
          <li key={version} className="flex min-w-0 flex-col gap-2 py-2" data-text-at={version}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-label-sm font-medium wrap-anywhere">{t('studio.texts.versionAt', { version, time: formatDateTime(writtenAt), name: writtenBy?.name ?? t('studio.changes.maker.nobody') })}</p>
                {note && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{written(note)}</p>}
              </div>
              <SecondaryButton onClick={() => setShown(shown === version ? null : version)} aria-expanded={shown === version} aria-label={shown === version ? t('studio.texts.hideOf', { version }) : t('studio.texts.showOf', { version })} data-text-show={version}>{shown === version ? t('studio.texts.hide') : t('studio.texts.show')}</SecondaryButton>
            </div>
            {shown === version && (error === null ? value ? (
              <div className="flex min-w-0 flex-col gap-2" data-text-shown={version}>
                <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{t('studio.texts.form.when')}</span> {written(value.description)}</p>
                <Words>{value.body}</Words>
              </div>
            ) : <Reading text={t('studio.texts.loading')} /> : <Problem error={error} onRetry={again} />)}
          </li>
        ))}
      </ul>
    </section>
  )
}

function OpenText({ textId, client }: { textId: string; client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const press = usePress()
  const params = { orgId: org.orgId, textId }
  const read = useCallback((signal: AbortSignal) => client.call('studio.texts.get', { params: { orgId: org.orgId, textId } }, { signal }), [client, org.orgId, textId])
  const { value, error, reading, again } = useRead(read)
  /** What the last save answered: newer than what was read. */
  const [after, setAfter] = useState<StudioText | null>(null)
  useEntryTitle((after ?? value)?.text.title, t('studio.texts.title'))
  const [isDeleting, setIsDeleting] = useState(false)
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const now = after ?? value
  const mayEdit = memberAllows(org, 'studio.package.edit') && now !== null && mayOnThing(now.text, 'change')
  return (
    <div className={STUDIO_PAGE} data-studio-text={textId} data-ready={now ? '' : undefined}>
      <header className="flex min-w-0 flex-col items-start gap-3">
        <Back orgSlug={org.slug} />
        <div className="flex min-w-0 max-w-5xl flex-col gap-1">
          <h1 ref={heading} tabIndex={-1} dir="auto" className={`${PAGE_TITLE} wrap-anywhere`}>{now ? written(now.text.title) : t('studio.texts.title')}</h1>
          {now && <p className={PAGE_DESCRIPTION}>{t('studio.texts.about', { version: now.text.version, name: now.text.name })}</p>}
        </div>
        {now && <Belongs client={client} what="text" id={textId} name={now.text.title} unit={now.text.unit} mayPlace={mayEdit} onPlaced={() => { setAfter(null); again() }} />}
      </header>
      {error !== null && !now && (textProblem(t, error).isRefusal ? <Refused error={error} /> : <Problem error={error} reading={reading} onRetry={again} />)}
      {!now && error === null && <LoadingRows label={t('studio.texts.loadingOne')} />}
      {now && (
        <div className="grid min-w-0 items-start gap-4 sm:gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <section aria-labelledby="text-words" className={CARD}>
            <h2 id="text-words" className={SECTION_TITLE}>{t('studio.texts.form.body')}</h2>
            {mayEdit ? <Change client={client} now={now} onWritten={setAfter} /> : (
              <>
                <p dir="auto" className="text-label-sm wrap-anywhere"><span className="font-medium">{t('studio.texts.form.when')}</span> {written(now.text.description)}</p>
                <Words>{now.body}</Words>
              </>
            )}
          </section>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <Uses now={now} orgSlug={org.slug} />
            <Versions client={client} now={now} />
            {mayEdit && <DangerButton onClick={() => setIsDeleting(true)} className="self-start" data-text-delete="">{t('studio.texts.remove')}</DangerButton>}
          </div>
        </div>
      )}
      {isDeleting && now && (
        <ConfirmDialog
          name="studio-delete-text" title={t('studio.texts.removeTitle', { name: written(now.text.title) })} description={<WhoKeeps text={now} />}
          confirmLabel={t('studio.texts.removeButton')} busyLabel={t('studio.texts.removing')} danger describe={(caught) => textProblem(t, caught)} onClose={() => setIsDeleting(false)}
          onConfirm={() => {
            const now = press()
            return now.watch((async () => {
              await untilGone(client.call('studio.texts.delete', { params }))
              keepUnsent(placeOf(textId), null)
              setIsDeleting(false)
              now.go(studioTextsPath(org.slug))
            })())
          }}
        />
      )}
    </div>
  )
}

export function TextPage({ textId, client = platform }: { textId: string; client?: StudioClient }) {
  return <OpenText key={`${useCurrentOrg().orgId} ${textId}`} textId={textId} client={client} />
}

export function NewTextPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  useShellTitle('studio.texts.new')
  const [fields, setFields] = useState<Fields>(() => keptOf(null) ?? EMPTY)
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, textProblem)
  const off = useWhileOn(error, org.orgId)
  if (off) return off
  const mayEdit = memberAllows(org, 'studio.package.edit')
  const change = (next: Fields) => {
    setFields(next)
    keepUnsent(placeOf(null), isSame(next, EMPTY) ? null : { ...next, base: '0' })
  }
  return (
    <div className={STUDIO_PAGE} data-studio-text="new" data-ready="">
      <header className="flex min-w-0 flex-col items-start gap-3">
        <Back orgSlug={org.slug} />
        <h1 ref={heading} tabIndex={-1} className={PAGE_TITLE}>{t('studio.texts.new')}</h1>
      </header>
      {!mayEdit && <Notice tone="info">{t('studio.errors.notAllowed')}</Notice>}
      {mayEdit && (
        <section aria-label={t('studio.texts.new')} className={`${CARD} max-w-5xl`}>
          <TextForm
            value={fields} onChange={change} busy={busy !== null} hasNote={false}
            onSend={(sent) => void run('create', async ({ isThere }) => {
              const body = { ...sent, ...(unitId !== undefined && { unitId }) }
              const made = await once(body, (idempotencyKey) => client.call('studio.texts.create', { params: { orgId: org.orgId }, body }, { idempotencyKey }))
              keepUnsent(placeOf(null), null)
              if (isThere()) navigateShell(studioTextPath(org.slug, made.text.id))
            })}
          >
            <UnitField client={client} value={unitId} onChange={setUnitId} disabled={busy !== null} hint={t('studio.unit.place.text.text')} />
            <Refused error={error} />
            <div className="flex flex-wrap items-center gap-3"><PrimaryButton type="submit" disabled={busy !== null} data-text-save="">{t('studio.texts.make')}</PrimaryButton></div>
          </TextForm>
        </section>
      )}
    </div>
  )
}
