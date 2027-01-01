/** What the person has to know about their changes, above the picture: what is saved, what is not, and what only they can decide. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { LoaderCircle, Redo2, Undo2, X } from 'lucide-react'
import { lookAt } from '@nexgile/agent-spec/files'
import { nameOfStep, pictureOf } from '@nexgile/agent-picture'
import { SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { navigateShell } from '../../shell/router'
import { FOCUS, LINK, SaidHere } from '../changes/parts'
import { DecideFile } from '../code/Decide'
import { KeptDrafts, LINE, Refused, SecretsDialog } from '../code/notes'
import { stepAtLine } from '../code/step-at-line'
import { notNow } from '../not-now'
import { studioProjectPath } from '../paths'
import { saveStateOf } from './edit-store'
import type { Editing } from './use-editing'

const TOOL = `inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md px-2 text-label-sm font-medium text-foreground hover:bg-fill-hover aria-disabled:opacity-50 ${FOCUS}`

/** They come and go by themselves with each change. The place is as wide as the longest of them, or the bar gets a second line for a moment and what is below it jumps. */
const PASSING = ['saved', 'saving', 'waiting'] as const

/** Undo and redo, and in a few words whether everything is saved. */
export function EditTools({ editing: { now, isLocked, undo, redo, store } }: { editing: Editing }) {
  const { t } = useTranslation()
  const state = saveStateOf(now, isLocked)
  const [undoWords, redoWords] = [now.undo ? t('studio.edit.undo.what', { what: now.undo }) : t('studio.edit.undo.nothing'), now.redo ? t('studio.edit.redo.what', { what: now.redo }) : t('studio.edit.redo.nothing')]
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1" role="group" aria-label={t('studio.edit.tools')}>
      <button type="button" className={TOOL} aria-label={undoWords} title={undoWords} {...notNow(now.undo === null || isLocked, undo)} data-undo=""><Undo2 aria-hidden="true" className="size-4 rtl:-scale-x-100" /></button>
      <button type="button" className={TOOL} aria-label={redoWords} title={redoWords} {...notNow(now.redo === null || isLocked, redo)} data-redo=""><Redo2 aria-hidden="true" className="size-4 rtl:-scale-x-100" /></button>
      <span className="grid px-1 text-label-sm text-secondary">
        <span role="status" className="flex items-center gap-1.5" data-save-state={state}>
          {state === 'saving' && <LoaderCircle aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />}
          {t(`studio.edit.state.${state}`)}
        </span>
        {PASSING.map((one) => <span key={one} aria-hidden="true" data-word={t(`studio.edit.state.${one}`)} className={`invisible block h-0 overflow-hidden whitespace-nowrap before:content-[attr(data-word)] ${one === 'saving' ? 'ps-5' : ''}`} />)}
      </span>
      {state === 'notSaved' && <button type="button" onClick={() => store.save()} className={`${LINK} rounded-sm ${FOCUS}`} data-save-now="">{t('studio.edit.saveNow')}</button>}
    </div>
  )
}

/** One place after the other where two people wrote something else. */
function ToDecide({ editing: { store, now, files } }: { editing: Editing }) {
  const { t } = useTranslation()
  const id = useId()
  const [path, about] = [...now.code.toDecide].sort(([a], [b]) => (a < b ? -1 : 1))[0]!
  const count = [...now.code.toDecide.values()].reduce((sum, one) => sum + (one.kind === 'file' ? 1 : one.places.length), 0)
  if (about.kind === 'file') {
    return (
      <div data-to-decide={count}>
        <p className={`${LINE} font-mono`} dir="ltr">{path}</p>
        <DecideFile deleted={about.theirs === null ? 'they' : now.code.changes.get(path) === null ? 'i' : null} onDecide={(takeTheirs) => store.decideFile(path, takeTheirs)} />
      </div>
    )
  }
  const { from, to, theirs } = about.places[0]!
  const text = new TextDecoder().decode(files.get(path))
  const line = text.slice(0, from).split('\n').length
  const step = stepOnLine(files, path, line)
  const both = [{ name: 'mine', said: text.slice(from, to), takeTheirs: false }, { name: 'theirs', said: theirs, takeTheirs: true }] as const
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-2 border-b border-border bg-fill-selected px-3 py-2 text-label-sm sm:px-4" data-to-decide={count}>
      <h2 id={`${id}-title`} className="font-medium">{t('studio.edit.both.title', { count })}</h2>
      <p className="wrap-anywhere">{step ? t('studio.edit.both.inStep', { title: step, file: path, line }) : t('studio.canvas.place', { file: path, line })}</p>
      <div className="grid min-w-0 gap-3 min-[50rem]:grid-cols-2">
        {both.map(({ name, said, takeTheirs }) => (
          <div key={name} className="flex min-w-0 flex-col items-start gap-1">
            <h3 id={`${id}-${name}`} className="text-secondary">{t(`studio.edit.both.${name}`)}</h3>
            {said === ''
              ? <p>{t('studio.edit.both.gone')}</p>
              : <pre dir="ltr" tabIndex={0} role="group" aria-labelledby={`${id}-${name}`} className={`max-h-40 w-full min-w-0 overflow-auto rounded-md border border-border bg-background px-3 py-2 font-mono whitespace-pre-wrap wrap-anywhere ${FOCUS}`}>{said}</pre>}
            <SecondaryButton onClick={() => store.decidePlace(path, 0, takeTheirs)} {...{ [takeTheirs ? 'data-take-theirs' : 'data-keep-mine']: '' }}>{t(takeTheirs ? 'studio.code.decide.takeTheirs' : 'studio.code.decide.keepMine')}</SecondaryButton>
          </div>
        ))}
      </div>
    </section>
  )
}

/** The title of the step that stands on a line, for a person who does not read files. */
function stepOnLine(files: Editing['files'], file: string, line: number): string | null {
  const name = stepAtLine(files, file, line)
  const picture = name === null ? null : pictureOf(file, lookAt(files, file)?.value)
  return picture?.steps.find((step) => nameOfStep(picture, step) === name)?.title ?? null
}

export function EditNotes({ editing, projectId, onOpenStep }: { editing: Editing; projectId: string; onOpenStep(id: string): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { now, store, refusal, setRefusal, isLocked, said } = editing
  const { code, secrets } = now
  const toCode = (file: string, line?: number) => navigateShell(studioProjectPath(org.slug, projectId, 'code', { file, line: line === undefined ? null : String(line) }))
  const steps = [...new Map((refusal?.places ?? []).flatMap(({ step }) => (step ? [[step.id, step] as const] : []))).values()]
  return (
    <>
      <p role="status" className="sr-only" data-edit-said="">{said}</p>
      {code.changes.size === 0 && code.kept.length > 0 && <KeptDrafts kept={code.kept} onGoOn={(draft) => void store.goOnWith(draft)} onThrowAway={(draft) => void store.throwAway(draft)} />}
      <div role="alert" className="min-w-0 empty:hidden">
        {refusal && (
          <div className={`${LINE} items-start`} data-edit-refusal={refusal.code}>
            <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
              <p dir="auto" className="font-medium text-destructive wrap-anywhere">{refusal.message}</p>
              {steps.length > 0 && (
                <ul role="list" className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
                  {steps.map(({ id, title }) => <li key={id} className="min-w-0"><button type="button" onClick={() => onOpenStep(id)} className={`max-w-full rounded-sm text-start text-accent underline-offset-2 wrap-anywhere hover:underline ${FOCUS}`} dir="auto">{title || id}</button></li>)}
                </ul>
              )}
            </div>
            <button type="button" onClick={() => setRefusal(null)} aria-label={t('common.close')} title={t('common.close')} className={`${TOOL} text-secondary`} data-close-refusal=""><X aria-hidden="true" className="size-4" /></button>
          </div>
        )}
        {isLocked && <ToDecide editing={editing} />}
        {!now.isWaiting && <Refused code={code} versionsPath={studioProjectPath(org.slug, projectId, 'versions', { from: String(code.base.version), to: String(code.newer ?? code.base.version) })} copy={{ client: editing.client, project: editing.project, change: () => store.toSave() }} onOpen={toCode} />}
      </div>
      <SaidHere>{now.isWaiting && <p className={LINE} data-waiting="">{t(code.keeps ? 'studio.edit.waiting' : 'studio.edit.waitingNotKept')}</p>}</SaidHere>
      {secrets.length > 0 && (
        <SecretsDialog places={secrets} isSaving={false} onClose={() => store.leaveSecrets()} onSave={() => store.allowSecrets()} onShow={() => { store.leaveSecrets(); toCode(secrets[0]!.file, secrets[0]!.line) }} />
      )}
    </>
  )
}
