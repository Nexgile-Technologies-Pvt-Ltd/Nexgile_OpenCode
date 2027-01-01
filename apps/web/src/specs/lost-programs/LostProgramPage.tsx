/**
 * A program whose source is lost, `/o/:orgSlug/specs/:projectKey/lost-programs/:programId` (DBR-10): the agent goes through its
 * test system, or a person describes its screens and adds pictures; a person accepts what was seen, answers what the screens do
 * not say, and has the feature document written.
 *
 * Everybody who reads the project sees it. A program that is gone, or another project's, is WEB-01's not-found page. While the
 * feature is turned off what is there stays readable, and can be deleted.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Pencil, Plus, Trash2 } from 'lucide-react'
import type { AttachmentSummary, LostProgram, ProgramNote, ProgramScreenJson, ProgramTryJson, SpecProjectDetail, WantedThingJson } from '@nexgile/platform-client'
import { unlessGone } from '../specs-errors'
import { formatDate, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { wayFromHere } from '../../shell/router'
import { useLastLook } from '../components/last-look'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { useQuietRead } from '../feature-rules/useQuietRead'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { insideLostProgram, insideLostScreen } from '../inside'
import { WithProject } from '../pages/WithProject'
import { featurePath, lostProgramsPath } from '../paths'
import { NoteDialog, ProgramDialog, ScreenDialog, TryDialog, type NoteDialogOf } from './dialogs'
import { lostProblem, readsAgain, type Words } from './model'
import { HEADING, LostProblemNotice, OffNotice, PANEL, QuestionsPanel, ScreenCard, SessionPanel, useChange, WantedPanel } from './parts'
import { PictureDialog } from './PictureDialog'

/** While the agent goes through the program, the page reads again this often. */
const POLL_MS = 3000

export default function LostProgramPage({ projectKey, programId, client = platform }: { projectKey: string; programId: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProgramOf org={org} project={project} programId={programId} client={client} />} />
}

type Dialog =
  | { kind: 'program' }
  | { kind: 'delete-program' }
  | { kind: 'screen'; screen: ProgramScreenJson | null; name?: string }
  | { kind: 'picture'; screen: ProgramScreenJson }
  | { kind: 'try'; screen: ProgramScreenJson; field?: string }
  | { kind: 'note'; of: NoteDialogOf }
  | { kind: 'delete-screen'; screen: ProgramScreenJson }
  | { kind: 'delete-try'; screen: ProgramScreenJson; one: ProgramTryJson }
  | { kind: 'delete-picture'; screen: ProgramScreenJson; picture: AttachmentSummary }
  | { kind: 'delete-note'; note: ProgramNote }
  | { kind: 'start' }

/** What the program is, where its test system opens, and which addresses belong to the real one. */
export function AboutPanel({ program, onChange, onDelete }: { program: LostProgram; onChange(): void; onDelete(): void }) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('specs.lostPrograms.program.title')} className={PANEL} data-lost-about="">
      <p>{t('specs.lostPrograms.sourceLost')}</p>
      {program.about && <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{program.about}</p>}
      <dl className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap gap-x-2">
          <dt className="text-foreground/70">{t('specs.lostPrograms.program.addressSaid')}</dt>
          <dd className="min-w-0 wrap-anywhere">
            {program.testAddress ? <bdi className="font-mono">{program.testAddress}</bdi> : t('specs.lostPrograms.program.noAddress')}
            {program.test && <span className="text-foreground/70"> {t(program.test.by?.name ? 'specs.lostPrograms.program.saidTestBy' : 'specs.lostPrograms.program.saidTest', { name: program.test.by?.name ?? '', date: formatDate(program.test.at) })}</span>}
          </dd>
        </div>
        {program.production.length > 0 && (
          <div className="flex min-w-0 flex-wrap gap-x-2">
            <dt className="text-foreground/70">{t('specs.lostPrograms.program.productionSaid')}</dt>
            <dd className="min-w-0 wrap-anywhere">{program.production.map((a, n) => <span key={a}>{n > 0 && ', '}<bdi className="font-mono">{a}</bdi></span>)}</dd>
          </div>
        )}
      </dl>
      {program.onProduction && <div data-lost-on-production=""><Notice tone="info">{t('specs.lostPrograms.program.onProduction')}</Notice></div>}
      {program.mayEdit && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {program.enabled && <SecondaryButton className="h-9 gap-1.5 px-2" onClick={onChange} data-lost-change-program=""><Pencil aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.program.change')}</SecondaryButton>}
          <SecondaryButton className="h-9 gap-1.5 px-2" onClick={onDelete} data-lost-delete-program=""><Trash2 aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.program.delete')}</SecondaryButton>
        </div>
      )}
    </section>
  )
}

/** The feature document: nothing to write yet, to be written, or written with new rules that wait. */
export function DocumentPanel({ program, href, busy, onWrite }: { program: Pick<LostProgram, 'document' | 'rules' | 'mayEdit' | 'enabled'>; href: string | null; busy: boolean; onWrite(): void }) {
  const { t } = useTranslation()
  const { document, rules } = program
  const waiting = document ? document.waiting : rules
  const words: Words =
    rules === 0 && !document
      ? { key: 'specs.lostPrograms.document.nothing' }
      : !document
        ? { key: 'specs.lostPrograms.document.rules', values: { count: rules, formatted: formatNumber(rules) } }
        : waiting > 0
          ? { key: 'specs.lostPrograms.document.waiting', values: { count: waiting, formatted: formatNumber(waiting) } }
          : { key: 'specs.lostPrograms.document.upToDate' }
  return (
    <section aria-labelledby="lost-document" className={PANEL} data-lost-document={document ? 'written' : 'none'} data-lost-rules={waiting}>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl flex-1 basis-64">
          <h2 id="lost-document" className={HEADING}>{t('specs.lostPrograms.document.title')}</h2>
          <p className="text-foreground/70">{t('specs.lostPrograms.document.text')}</p>
        </div>
        {program.mayEdit && program.enabled && waiting > 0 && <PrimaryButton className="gap-2" disabled={busy} aria-disabled={busy} onClick={onWrite} data-lost-write=""><FileText aria-hidden="true" className="size-4 shrink-0" />{t(document ? 'specs.lostPrograms.document.suggest' : 'specs.lostPrograms.document.write')}</PrimaryButton>}
      </div>
      <p>
        {t(words.key, words.values)}
        {document && href && <> <ShellLink href={href} className="rounded-sm underline underline-offset-2 wrap-anywhere focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-lost-open-document="">{t('specs.lostPrograms.document.open', { title: document.title })}</ShellLink></>}
      </p>
    </section>
  )
}

const HASH = /^#screen-([0-9a-f-]{36})$/i

function ProgramOf({ org, project, programId, client }: { org: CurrentOrg; project: SpecProjectDetail; programId: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const usesAi = useFlag('cloud.ai', org.orgId)
  const { orgId } = org
  const params = { orgId, projectId: project.id }
  const at = { ...params, programId }
  const read = useCallback((): Promise<LostProgram> => client.call('specs.lostPrograms.get', { params: { orgId, projectId: project.id, programId } }), [client, orgId, project.id, programId])
  const { state, reload } = useQuietRead(read, orgId, project.id)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [said, setSaid] = useState<Words | null>(null)
  const saidLine = useRef<HTMLParagraphElement>(null)
  /** The cards a person opened or closed; the others are open while they wait. */
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(() => {
    const from = HASH.exec(window.location.hash)?.[1]?.toLowerCase()
    return new Map(from ? [[from, true]] : [])
  })
  const fresh = useCallback(() => void reload(true), [reload])
  const { busy, problem, run } = useChange(fresh)
  const program = state.status === 'ready' ? state.value : null
  const again = program !== null && readsAgain(program)
  useEffect(() => {
    if (!again) return
    const timer = setInterval(fresh, POLL_MS)
    return () => clearInterval(timer)
  }, [again, fresh])
  // a link from a rule's source names the screen
  const ready = program !== null
  useEffect(() => {
    const id = ready ? HASH.exec(window.location.hash)?.[1] : undefined
    if (id) document.getElementById(`screen-${id.toLowerCase()}`)?.scrollIntoView({ block: 'start' })
  }, [ready])
  // an effect, because a dialog that is still open keeps the focus from the page behind it
  useEffect(() => {
    if (said) saidLine.current?.focus()
  }, [said])

  const readProblem = state.status === 'error' ? lostProblem(state.error) : null
  useShownAs(state.status === 'ready' ? state.value.name : null)
  if (readProblem?.gone) return <NotFoundPage />
  const close = () => setDialog(null)
  const done = (words: Words) => {
    setDialog(null)
    // a new object, so the same sentence is said twice when the same is done twice
    setSaid({ ...words })
    fresh()
  }
  const open = (id: string) => setOpened((now) => new Map(now).set(id, true))
  const change = (action: () => Promise<unknown>, words: Words) => void run(async () => {
    setSaid(null)
    await action()
    done(words)
  })
  const mayWrite = program?.enabled === true && program.mayEdit
  const mayTry = mayWrite && program.test !== null && !program.onProduction
  const dialogProps = { client, params, orgSlug: org.slug, onClose: close, onStale: fresh }

  const doWanted = (w: WantedThingJson) => {
    const screen = program!.screens.find((s) => s.id === w.screenId) ?? null
    if (w.kind === 'start') return setDialog({ kind: 'screen', screen: null })
    if (w.kind === 'screen') return setDialog({ kind: 'screen', screen: null, name: w.name ?? '' })
    if (!screen) return fresh()
    if (w.kind === 'leads') return setDialog({ kind: 'screen', screen })
    if (w.kind === 'picture') return setDialog({ kind: 'picture', screen })
    setDialog({ kind: 'try', screen, field: w.name ?? '' })
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={program ? <bdi className="wrap-anywhere">{program.name}</bdi> : t('specs.lostPrograms.title')}>
      <nav aria-label={t('specs.parity.backLabel')}>
        <ShellLink href={lostProgramsPath(org.slug, project.key)} className="text-label-sm text-foreground/70 hover:text-accent">{t('specs.lostPrograms.back')}</ShellLink>
      </nav>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.lostPrograms.loading')} />}
      <SpecsProblemNotice problem={readProblem} onRetry={() => void reload(false)} />
      {program && (
        <div className="flex min-w-0 flex-col gap-4" data-lost-program-page={program.id} aria-busy={busy}>
          {!program.enabled && <OffNotice />}
          <p ref={saidLine} role="status" data-press-result="" tabIndex={-1} className="rounded-md border border-border bg-foreground/[0.03] px-3 py-2 text-label-sm outline-none empty:sr-only" data-lost-said={said?.key ?? ''}>{said && t(said.key, said.values)}</p>
          <LostProblemNotice problem={problem} orgSlug={org.slug} />
          <AboutPanel program={program} onChange={() => setDialog({ kind: 'program' })} onDelete={() => setDialog({ kind: 'delete-program' })} />
          {((program.enabled && usesAi) || program.session) && (
            <SessionPanel
              projectId={project.id}
              program={program}
              busy={busy}
              onStart={() => setDialog({ kind: 'start' })}
              onChanged={() => void reload(false)}
              onStop={() => change(() => client.call('specs.lostPrograms.stopSession', { params: at, body: {} }), { key: 'specs.lostPrograms.said.stopped' })}
            />
          )}
          <WantedPanel
            program={{ ...program, mayEdit: mayWrite }}
            busy={busy}
            onDo={doWanted}
            onAside={(w, words) => setDialog({ kind: 'note', of: { kind: 'aside', key: w.key, words } })}
            onWish={() => setDialog({ kind: 'note', of: { kind: 'wish' } })}
            onNote={(note, isDone) => change(() => client.call('specs.lostPrograms.updateNote', { params: { ...at, noteId: note.id }, body: { done: isDone, seenDoneAt: note.doneAt } }), { key: isDone ? 'specs.lostPrograms.said.wishDone' : 'specs.lostPrograms.said.back' })}
            onBack={(note) => change(() => unlessGone(client.call('specs.lostPrograms.deleteNote', { params: { ...at, noteId: note.id } })), { key: 'specs.lostPrograms.said.back' })}
          />
          <section aria-labelledby="lost-screens" className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
              <h2 id="lost-screens" className={HEADING}>{t('specs.lostPrograms.screens', { count: program.screens.length, formatted: formatNumber(program.screens.length) })}</h2>
              {mayWrite && <SecondaryButton className="h-9 gap-1.5 px-2" disabled={busy} onClick={() => setDialog({ kind: 'screen', screen: null })} data-lost-add-screen=""><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.lostPrograms.screen.add')}</SecondaryButton>}
            </div>
            {program.screens.length > 0 && (
              <ul className="flex min-w-0 flex-col gap-3">
                {program.screens.map((screen) => (
                  <ScreenCard
                    key={screen.id}
                    screen={screen}
                    mayEdit={program.mayEdit}
                    mayWrite={mayWrite}
                    mayTry={mayTry}
                    busy={busy}
                    open={opened.get(screen.id) ?? (screen.waits && !screen.checking)}
                    onOpen={(isOpen) => setOpened((now) => new Map(now).set(screen.id, isOpen))}
                    actions={{
                      onAccept: (s) => {
                        // it stays open, to see what was accepted
                        open(s.id)
                        change(() => client.call('specs.lostPrograms.acceptScreen', { params: { ...at, screenId: s.id }, body: { version: s.version } }), { key: 'specs.lostPrograms.said.accepted', values: { screen: s.name } })
                      },
                      onChange: (s) => setDialog({ kind: 'screen', screen: s }),
                      onPicture: (s) => setDialog({ kind: 'picture', screen: s }),
                      onTry: (s) => setDialog({ kind: 'try', screen: s }),
                      onDelete: (s) => setDialog({ kind: 'delete-screen', screen: s }),
                      onDeleteTry: (s, one) => setDialog({ kind: 'delete-try', screen: s, one }),
                      onDeletePicture: (s, picture) => setDialog({ kind: 'delete-picture', screen: s, picture }),
                    }}
                  />
                ))}
              </ul>
            )}
          </section>
          <QuestionsPanel
            notes={program.notes}
            mayEdit={program.mayEdit}
            mayWrite={mayWrite}
            busy={busy}
            onAsk={() => setDialog({ kind: 'note', of: { kind: 'question' } })}
            onAnswer={(note) => setDialog({ kind: 'note', of: { kind: 'answer', note } })}
            onReopen={(note) => change(() => client.call('specs.lostPrograms.updateNote', { params: { ...at, noteId: note.id }, body: { done: false, seenDoneAt: note.doneAt } }), { key: 'specs.lostPrograms.said.reopened' })}
            onDelete={(note) => setDialog({ kind: 'delete-note', note })}
          />
          <DocumentPanel
            program={program}
            href={program.document && featurePath(org.slug, project.key, program.document.name)}
            busy={busy}
            onWrite={() =>
              void run(async () => {
                setSaid(null)
                const written = await client.call('specs.lostPrograms.writeDocument', { params: at, body: {} })
                done({ key: written.created ? 'specs.lostPrograms.said.written' : 'specs.lostPrograms.said.suggested', values: { count: written.rules, formatted: formatNumber(written.rules) } })
              })
            }
          />
        </div>
      )}
      {program && dialog?.kind === 'program' && <ProgramDialog {...dialogProps} program={program} onSaved={() => done({ key: 'specs.lostPrograms.said.saved' })} />}
      {program && dialog?.kind === 'screen' && (
        <ScreenDialog
          {...dialogProps}
          program={program}
          screen={program.screens.find((one) => one.id === dialog.screen?.id) ?? dialog.screen}
          name={dialog.name}
          onSaved={(_, screenId) => {
            if (screenId) open(screenId)
            done({ key: 'specs.lostPrograms.said.saved' })
          }}
        />
      )}
      {program && dialog?.kind === 'picture' && (
        <PictureDialog
          client={client}
          params={params}
          screen={dialog.screen}
          onClose={close}
          onSaved={() => {
            open(dialog.screen.id)
            done({ key: 'specs.lostPrograms.said.picture' })
          }}
        />
      )}
      {program && dialog?.kind === 'try' && (
        <TryDialog
          {...dialogProps}
          program={program}
          screen={dialog.screen}
          field={dialog.field}
          onSaved={() => {
            open(dialog.screen.id)
            done({ key: 'specs.lostPrograms.said.saved' })
          }}
        />
      )}
      {program && dialog?.kind === 'note' && <NoteDialog {...dialogProps} programId={programId} of={dialog.of} onSaved={() => done({ key: 'specs.lostPrograms.said.saved' })} />}
      {program && dialog?.kind === 'start' && (
        <ConfirmDialog
          name="lost-start"
          title={t('specs.lostPrograms.start.title')}
          description={
            <>
              <p>{t('specs.lostPrograms.start.text')}</p>
              <p className="font-mono wrap-anywhere"><bdi>{program.testAddress}</bdi></p>
              <p>{t('specs.lostPrograms.start.tries')}</p>
            </>
          }
          confirmLabel={t('specs.lostPrograms.session.start')}
          busyLabel={t('specs.lostPrograms.start.busy')}
          describe={lostProblem}
          onClose={close}
          onConfirm={async () => {
            await client.call('specs.lostPrograms.startSession', { params: at, body: {} })
            done({ key: 'specs.lostPrograms.said.started' })
          }}
        />
      )}
      {program && dialog && dialog.kind.startsWith('delete-') && (
        <DeleteDialog
          dialog={dialog}
          program={program}
          read={read}
          onClose={close}
          onDelete={async (look) => {
            const leadOn = wayFromHere()
            await look()
            if (dialog.kind === 'delete-program') {
              await unlessGone(client.call('specs.lostPrograms.delete', { params: at }))
              return leadOn(lostProgramsPath(org.slug, project.key), { isGone: true })
            }
            if (dialog.kind === 'delete-screen') await unlessGone(client.call('specs.lostPrograms.deleteScreen', { params: { ...at, screenId: dialog.screen.id } }))
            else if (dialog.kind === 'delete-try') await unlessGone(client.call('specs.lostPrograms.deleteTry', { params: { ...at, screenId: dialog.screen.id, tryId: dialog.one.id } }))
            else if (dialog.kind === 'delete-picture') await unlessGone(client.call('specs.attachments.delete', { params: { orgId, attachmentId: dialog.picture.id } }))
            else if (dialog.kind === 'delete-note') await unlessGone(client.call('specs.lostPrograms.deleteNote', { params: { ...at, noteId: dialog.note.id } }))
            done({ key: 'specs.lostPrograms.said.deleted' })
          }}
        />
      )}
    </ProjectFrame>
  )
}

/** Asks before something is deleted, and says what goes with it. */
function DeleteDialog({ dialog, program, read, onClose, onDelete }: { dialog: Dialog; program: LostProgram; read(): Promise<LostProgram>; onClose(): void; onDelete(look: () => Promise<void>): Promise<void> }) {
  const { t } = useTranslation()
  const screenIn = (of: LostProgram) => (dialog.kind === 'delete-screen' ? of.screens.find((s) => s.id === dialog.screen.id) : undefined)
  const readNow = async () => {
    const now = await read()
    return dialog.kind === 'delete-screen' && !screenIn(now) ? null : now
  }
  const { look, since } = useLastLook(program, readNow, (of) => {
    const screen = screenIn(of)
    // one value, picture or question is what it is
    return dialog.kind === 'delete-program' ? insideLostProgram(of) : screen ? insideLostScreen(screen) : { parts: {} }
  })
  const words: { title: Words; text: Words } | null =
    dialog.kind === 'delete-program'
      ? { title: { key: 'specs.lostPrograms.remove.program', values: { name: program.name } }, text: { key: program.document ? 'specs.lostPrograms.remove.programKept' : 'specs.lostPrograms.remove.programText' } }
      : dialog.kind === 'delete-screen'
        ? { title: { key: 'specs.lostPrograms.remove.screen', values: { name: dialog.screen.name } }, text: { key: 'specs.lostPrograms.remove.screenText' } }
        : dialog.kind === 'delete-try'
          ? { title: { key: 'specs.lostPrograms.remove.try', values: { field: dialog.one.field } }, text: { key: 'specs.lostPrograms.remove.tryText' } }
          : dialog.kind === 'delete-picture'
            ? { title: { key: 'specs.lostPrograms.remove.picture', values: { name: dialog.picture.name } }, text: { key: 'specs.lostPrograms.remove.pictureText' } }
            : dialog.kind === 'delete-note'
              ? { title: { key: 'specs.lostPrograms.remove.question' }, text: { key: 'specs.lostPrograms.remove.questionText' } }
              : null
  if (!words) return null
  return (
    <ConfirmDialog
      name="lost-delete"
      title={t(words.title.key, words.title.values)}
      description={<p>{t(words.text.key, words.text.values)}</p>}
      confirmLabel={t('specs.lostPrograms.delete')}
      busyLabel={t('specs.lostPrograms.remove.busy')}
      danger
      describe={lostProblem}
      onClose={onClose}
      onConfirm={() => onDelete(look)}
    >
      {since}
    </ConfirmDialog>
  )
}
