/**
 * Where an agent for a routine begins, `/o/:orgSlug/studio/start` (docs/cloud/home.md): with the procedure as it is written
 * down, or with a few words. The words of the first page (`home/draft.ts`) are in the box already. The project, its name
 * and its assistant's chat are made from them.
 */
import { ArrowRight, FileText, LoaderCircle, SlidersHorizontal, Upload, UserRound, UsersRound, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { memberAllows, STUDIO_ASSISTANT_LIMITS } from '@nexgile/platform-client'
import { takeDraft } from '../../home/draft'
import { StartLayout } from '../../home/StartLayout'
import { RequestError } from '../../notifications/RequestError'
import { AskForEditor } from '../../pages/AskForEditor'
import { codeOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { useTaken } from '../../shell/use-taken'
import { DOCUMENT_ACCEPT, documentProblem, pickProblem } from '../assistant/attached'
import { keepUnsentDocuments, keepUnsentText } from '../assistant/unsent'
import type { StudioClient } from '../home-store'
import { studioPath, studioProjectPath } from '../paths'
import { studioProblem, type StudioProblem } from '../studio-errors'
import { UnitField } from '../units/Belongs'
import type { UnitId } from '../units/unit-words'
import { AgentsHere } from './AgentsHere'
import { AgentStarter } from './start-agent'
import './start.css'

const EXAMPLES = [
  { name: 'studio.start.examples.refund', text: 'studio.start.examples.refundText' },
  { name: 'studio.start.examples.invoice', text: 'studio.start.examples.invoiceText' },
  { name: 'studio.start.examples.supplier', text: 'studio.start.examples.supplierText' },
] as const

const WHO = [
  { Icon: UserRound, name: 'studio.start.who.you', does: 'studio.start.who.youDo' },
  { Icon: UsersRound, name: 'studio.start.who.second', does: 'studio.start.who.secondDoes' },
  { Icon: SlidersHorizontal, name: 'studio.start.who.admin', does: 'studio.start.who.adminDoes' },
] as const

const hasFiles = (event: { dataTransfer: DataTransfer }) => event.dataTransfer.types.includes('Files')

interface GivenFiles {
  files: readonly File[]
  /** Why one of the last ones was left out. */
  refused: { name: string; problem: StudioProblem } | null
}

/** The files with the ones that were given now, as far as the assistant reads them. */
function withFiles(files: readonly File[], given: readonly File[]): GivenFiles {
  const wrong = given.map(file => ({ name: file.name, problem: pickProblem(file) })).find((one): one is { name: string; problem: StudioProblem } => one.problem !== null)
  const good = given.filter(file => pickProblem(file) === null)
  const next = [...files, ...good].slice(0, STUDIO_ASSISTANT_LIMITS.documents)
  const tooMany = files.length + good.length > next.length
  return { files: next, refused: wrong ?? (tooMany ? { name: '', problem: { key: 'studio.assistant.documents.errors.tooMany', values: { max: STUDIO_ASSISTANT_LIMITS.documents } } } : null) }
}

function Picture() {
  const { t } = useTranslation()
  return (
    <>
      <p>{t('studio.start.picture.line')}</p>
      <div className="studio-start-picture" aria-hidden="true">
        <div>
          <b>{t('studio.start.picture.heading')}</b>
          <p>{t('studio.start.picture.before')} <mark>{t('studio.start.picture.rule')}</mark> {t('studio.start.picture.after')}</p>
        </div>
        <ul>
          <li><b>{t('studio.start.picture.first')}</b><small>{t('studio.start.picture.firstDoes')}</small></li>
          <li data-on=""><b>{t('studio.start.picture.second')}</b><small>{t('studio.start.picture.secondDoes')}</small></li>
          <li><b>{t('studio.start.picture.third')}</b><small>{t('studio.start.picture.thirdDoes')}</small></li>
        </ul>
      </div>
    </>
  )
}

export default function StudioStartPage({ client = platform }: { client?: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const heading = usePageHeadingFocus()
  const mayCreate = memberAllows(org, 'studio.project.create')
  const starter = useMemo(() => new AgentStarter(client, org.orgId), [client, org.orgId])
  const draft = useTaken(`draft:studio:${org.slug}`, () => takeDraft('studio', org.slug))
  const [text, setText] = useState(draft?.text ?? '')
  const [{ files, refused }, setGiven] = useState<GivenFiles>(() => withFiles([], draft?.files ?? []))
  const [unitId, setUnitId] = useState<UnitId | undefined>(undefined)
  const [isOver, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const [isMissing, setMissing] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const picker = useRef<HTMLInputElement>(null)
  const choose = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])

  const give = (given: readonly File[]) => {
    setGiven(withFiles(files, given))
    setMissing(false)
  }

  async function start(event?: FormEvent) {
    event?.preventDefault()
    if (busy) return
    if (text.trim() === '' && files.length === 0) {
      setMissing(true)
      return box.current?.focus()
    }
    setBusy(true)
    setError(null)
    const wanted = { text, files, words: t('studio.start.fromFiles'), unitId }
    try {
      const { projectId, chatId } = await starter.start(wanted)
      if (here.current) navigateShell(studioProjectPath(org.slug, projectId, 'assistant', { chat: chatId }))
    } catch (caught) {
      if (!here.current) return
      const projectId = starter.project
      if (projectId !== null && codeOf(caught) === 'agent_not_ready') {
        // The assistant says there what it needs, and the words and the files wait in its box
        keepUnsentText(projectId, null, text.trim() || wanted.words)
        keepUnsentDocuments(projectId, null, starter.documents)
        return navigateShell(studioProjectPath(org.slug, projectId, 'assistant'))
      }
      setError(caught)
      setBusy(false)
    }
  }
  const problem = error === null ? null : documentProblem(error) ?? studioProblem(error)
  if (!mayCreate) {
    return (
      <StartLayout product="studio" title={t('studio.start.title')} line={t('studio.start.line')} heading={heading} aside={<Picture />} below={<AgentsHere client={client} />}>
        <div className="mt-7 grid gap-4">
          <AskForEditor orgId={org.orgId} title={t('studio.start.notAllowed')} />
          <ShellLink href={studioPath(org.slug)} className="w-fit text-label font-medium text-accent underline underline-offset-2">{t('studio.start.toStudio')}</ShellLink>
        </div>
      </StartLayout>
    )
  }
  return (
    <StartLayout
      product="studio" title={t('studio.start.title')} line={t('studio.start.line')} heading={heading} aside={<Picture />}
      below={<>
        <section className="start-panel studio-start-who" aria-label={t('studio.start.who.label')}>
          <ul>
            {WHO.map(({ Icon, name, does }) => (
              <li key={name}>
                <span aria-hidden="true"><Icon className="size-5" strokeWidth={1.75} /></span>
                <div><b>{t(name)}</b><p>{t(does)}</p></div>
              </li>
            ))}
          </ul>
        </section>
        <AgentsHere client={client} />
      </>}
    >
      <form
        className="start-box" onSubmit={event => void start(event)} aria-busy={busy} data-studio-start=""
        onDragOver={(event) => {
          if (busy || !hasFiles(event)) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setOver(true)
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => {
          setOver(false)
          if (busy || !hasFiles(event)) return
          event.preventDefault()
          give([...event.dataTransfer.files])
        }}
      >
        <div className="studio-start-drop" data-over={isOver || undefined}>
          <span aria-hidden="true"><Upload className="size-6" /></span>
          <div>
            <b>{t('studio.start.drop')}</b>
            <p>{t('studio.start.dropHint')}</p>
          </div>
          <button ref={choose} type="button" className="start-button" disabled={busy} onClick={() => picker.current?.click()} data-studio-start-choose="">{t('studio.start.choose')}</button>
          <input
            ref={picker} type="file" multiple accept={DOCUMENT_ACCEPT} hidden tabIndex={-1} data-studio-start-files=""
            onChange={({ target }) => {
              const given = [...(target.files ?? [])]
              // The same file can be chosen again
              target.value = ''
              give(given)
            }}
          />
        </div>
        {files.length > 0 && (
          <ul className="studio-start-files" aria-label={t('studio.start.files')}>
            {files.map((file, index) => (
              <li key={`${file.name}/${index}`}>
                <FileText aria-hidden="true" className="size-4 shrink-0" />
                <bdi className="min-w-0 flex-1 wrap-anywhere">{file.name}</bdi>
                <button
                  type="button" disabled={busy} aria-label={t('studio.start.takeOut', { name: file.name })}
                  onClick={() => {
                    setGiven({ files: files.filter((_, other) => other !== index), refused: null })
                    choose.current?.focus()
                  }}
                ><X aria-hidden="true" className="size-4" /></button>
              </li>
            ))}
          </ul>
        )}
        {refused && <p role="alert" className="px-6 pt-3 text-label-sm text-destructive wrap-anywhere">{refused.name && <bdi className="font-medium">{refused.name}: </bdi>}{t(refused.problem.key, refused.problem.values)}</p>}
        <label htmlFor={`${id}-words`} className="start-label block px-6 pt-5">{files.length > 0 ? t('studio.start.wordsWithFiles') : t('studio.start.words')}</label>
        <textarea
          ref={box} id={`${id}-words`} value={text} maxLength={STUDIO_ASSISTANT_LIMITS.messageChars} readOnly={busy} dir="auto" autoFocus={text !== ''}
          placeholder={t('studio.start.placeholder')} aria-invalid={isMissing || undefined} aria-describedby={isMissing ? `${id}-missing` : undefined}
          onChange={(event) => {
            setText(event.target.value)
            setMissing(false)
          }}
        />
        <div className="px-6 pt-4 empty:hidden"><UnitField client={client} value={unitId} onChange={setUnitId} disabled={busy || starter.project !== null} hint={t('studio.unit.belongs.hint')} /></div>
        <div className="start-foot">
          {isMissing && <p id={`${id}-missing`} role="alert" className="text-label-sm text-destructive">{t('studio.start.missing')}</p>}
          {problem && !problem.silent && <RequestError problem={problem} />}
          <div className="start-go">
            <p>{t('studio.start.nothingRuns')}</p>
            <button type="submit" className="start-button" disabled={busy} data-studio-start-go="">
              {busy ? t('studio.start.starting') : t('studio.start.go')}
              {busy ? <LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /> : <ArrowRight aria-hidden="true" className="size-4 rtl:rotate-180" />}
            </button>
          </div>
        </div>
      </form>
      <div className="start-examples">
        <span>{t('studio.start.examples.label')}</span>
        {EXAMPLES.map(({ name, text: words }) => (
          <button
            key={name} type="button" className="start-chip" disabled={busy}
            onClick={() => {
              setText(t(words))
              setMissing(false)
              box.current?.focus()
            }}
          >{t(name)}</button>
        ))}
      </div>
    </StartLayout>
  )
}
