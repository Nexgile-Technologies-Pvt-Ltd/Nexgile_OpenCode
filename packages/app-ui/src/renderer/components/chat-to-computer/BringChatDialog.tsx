/**
 * "Go on on my computer" in the desktop app (CLI-6, docs/cloud/move-a-chat.md): what comes from the workspace, in which folder it goes on, and then how
 * far it is. A link from any page may open it; only its button brings something. The work goes on when it is closed, and when the app is.
 */
import * as React from 'react'
import { useAtomValue } from 'jotai'
import { useTranslation } from 'react-i18next'
import { Check, FolderOpen } from 'lucide-react'
import { formatFileSize, Spinner } from '@nexgile/ui'
import type { CloudChat, ComingChat, ComingStep, FolderAnswer, PlaceHere, ToComputerLook } from '@nexgile/shared/chat-moves/to-computer'
import { chatsToComputerAtom, comingOf, isComing } from '@/atoms/chats-to-computer'
import { Again, messageOf, Note, SignIn, useAnswer, Waiting } from '@/components/chat-to-cloud/parts'
import { WhatComesAlong } from '@/components/chat-to-cloud/WhatGoesAlong'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { useActiveWorkspace } from '@/context/AppShellContext'
import { useRegisterModal } from '@/context/ModalContext'
import { openCome } from '@/hooks/useChatsToComputer'
import { useHomeFolder, withTilde } from '@/hooks/useHomeFolder'
import { cn } from '@/lib/utils'
import { BLOCK_WORDS, FOLDER_WORDS, PLACE_WORDS, PROBLEM_WORDS, STEP_WORDS } from './words'

const CODE = { code: <code className="break-all font-mono text-label-sm" /> }
/** While the workspace wakes up. */
const ASK_AGAIN_MS = 3_000

export default function BringChatDialog({ chat, onClose }: { chat: CloudChat; onClose: () => void }) {
  const { t } = useTranslation()
  useRegisterModal(true, onClose)
  const last = comingOf(useAtomValue(chatsToComputerAtom), chat)
  // One that is here since long ago is no answer to this question; one that stopped is, until the person looks again
  const [asked, setAsked] = React.useState<ComingChat | null>(null)
  const [passed, setPassed] = React.useState<string | null>(null)
  const isUnderWay = !!last && isComing(last)
  React.useEffect(() => { if (last && isUnderWay) setAsked(last) }, [last, isUnderWay])
  const own = asked && last?.id === asked.id ? last : asked
  const shown = own && own.step !== 'stopped' && own.id !== passed ? own : last?.step === 'failed' && last.id !== passed ? last : null
  const lookAgain = () => {
    setPassed(shown?.id ?? null)
    setAsked(null)
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[560px]" data-testid="chat-to-computer">
        {shown
          ? <Progress coming={shown} onAgain={lookAgain} onClose={onClose} />
          : <Question chat={chat} onAsked={setAsked} onClose={onClose} />}
        <span className="sr-only" role="status">{shown && shown.step !== 'failed' && shown.step !== 'stopped' ? t(STEP_WORDS[shown.step]) : ''}</span>
      </DialogContent>
    </Dialog>
  )
}

function Head({ name, workspace, organisation }: { name?: string; workspace?: string; organisation?: string }) {
  const { t } = useTranslation()
  return (
    <DialogHeader>
      <DialogTitle>{t('chat.toComputer.title')}</DialogTitle>
      <DialogDescription className="break-words">
        {name !== undefined && workspace !== undefined && organisation !== undefined ? t('chat.toComputer.which', { name, workspace, organisation }) : t('chat.toComputer.about')}
      </DialogDescription>
    </DialogHeader>
  )
}

// ── before it comes ─────────────────────────────────────────────────────────

interface QuestionProps { chat: CloudChat; onAsked: (coming: ComingChat) => void; onClose: () => void }

function Question({ chat, onAsked, onClose }: QuestionProps) {
  const { t } = useTranslation()
  const [answer, lookAgain] = useAnswer(React.useCallback(() => window.electronAPI.lookAtCloudChat(chat), [chat]))
  const said = answer.state === 'ready' ? answer.value : null
  React.useEffect(() => {
    if (said?.state !== 'starting') return
    const timer = setTimeout(lookAgain, ASK_AGAIN_MS)
    return () => clearTimeout(timer)
  }, [said, lookAgain])

  if (said?.state === 'ready') return <Form look={said.look} chat={chat} onAsked={onAsked} onClose={onClose} />
  const problem = answer.state === 'failed' ? 'failed' : said?.state === 'problem' ? said.problem : null
  return (
    <>
      <Head />
      {problem
        ? <Note>{t(PROBLEM_WORDS[problem])}{problem === 'needs_sign_in' ? <SignIn onSignedIn={lookAgain} /> : <Again onClick={lookAgain} />}</Note>
        : said?.state === 'other_address'
          ? <Note><TypedTextTrans i18nKey="chat.toComputer.otherAddress" values={{ there: chat.address, here: said.here }} components={CODE} /></Note>
          : <Waiting>{t(said?.state === 'starting' ? 'chat.toComputer.wakes' : 'chat.toComputer.looking')}</Waiting>}
      <DialogFooter><Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button></DialogFooter>
    </>
  )
}

const keyOf = (place: PlaceHere): string => `${place.kind}:${place.at}`
const firstFree = (places: readonly PlaceHere[]): string | null => { const free = places.find(place => !place.blocked); return free ? keyOf(free) : null }

function Form({ look, chat, onAsked, onClose }: QuestionProps & { look: ToComputerLook }) {
  const { t } = useTranslation()
  const [found, setFound] = React.useState<PlaceHere[]>([])
  const places = [...found, ...look.places.filter(place => !found.some(one => keyOf(one) === keyOf(place)))]
  const [chosen, setChosen] = React.useState<string | null>(() => firstFree(look.places))
  // The workspace of this window, where it is one of this computer; otherwise the one used last
  const current = useActiveWorkspace()?.id
  const [spaceId, setSpaceId] = React.useState(() => (look.spaces.find(space => space.id === current) ?? look.spaces[0])?.id ?? '')
  const [isBusy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const place = places.find(one => keyOf(one) === chosen && !one.blocked)
  const isBlocked = look.folders.some(folder => folder.blocked)
  const reason = isBlocked ? t('chat.toComputer.why.blocked') : look.folders.length > 0 && !place ? t('chat.toComputer.why.folder') : look.spaces.length === 0 ? t(PROBLEM_WORDS.no_space) : null
  const reasonId = React.useId()
  const spaceLabel = React.useId()

  const bring = async () => {
    setBusy(true)
    setFailed(null)
    try {
      onAsked(await window.electronAPI.bringCloudChat({ chat, spaceId, place: place ? { kind: place.kind, at: place.at } : null }))
    } catch (error) {
      setFailed(messageOf(error))
      setBusy(false)
    }
  }

  return (
    <>
      <Head name={look.chat.name} workspace={look.workspace} organisation={look.organisation} />
      <div className="flex flex-col gap-3">
        {look.comesAs.kind !== 'new' && <p className="break-words text-label text-foreground" data-testid="chat-to-computer-joins">{look.comesAs.name === look.chat.name && look.comesAs.kind === 'first' ? t('chat.toComputer.goesOnHere') : t(look.comesAs.kind === 'first' ? 'chat.toComputer.goesOnIn' : 'chat.toComputer.comesBeside', { name: look.comesAs.name })}</p>}
        {look.isWorking && <Note>{t('chat.toComputer.works')}</Note>}
        <section className="flex flex-col gap-1">
          <h3 className="text-label font-medium text-foreground">{t('chat.toComputer.along')}</h3>
          <WhatComesAlong chat={look.chat} folders={look.folders} stays={look.stays} />
        </section>
        {look.folders.length > 0 && (
          <Places
            places={places} chosen={chosen} onChoose={setChosen} isBusy={isBusy} chat={chat}
            onFound={more => { setFound(more); setChosen(firstFree(more)) }}
          />
        )}
        {look.spaces.length > 1 && (
          <div className="flex flex-col gap-1.5">
            <span id={spaceLabel} className="text-label font-medium text-foreground">{t('chat.toComputer.space')}</span>
            <Select value={spaceId} onValueChange={setSpaceId} disabled={isBusy}>
              <SelectTrigger aria-labelledby={spaceLabel} data-testid="chat-to-computer-space"><SelectValue /></SelectTrigger>
              <SelectContent>{look.spaces.map(space => <SelectItem key={space.id} value={space.id}>{space.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <p className="text-label-sm text-secondary">{t('chat.toComputer.staysThere')}</p>
        {reason && <p id={reasonId} className="text-label-sm text-secondary">{reason}</p>}
        {failed && <Note isAlert>{failed}</Note>}
      </div>
      <DialogFooter className="items-center">
        <span className="mr-auto text-label text-secondary" data-testid="chat-to-computer-size">{formatFileSize(look.bytes)}</span>
        <Button type="button" variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button type="button" variant="primary" disabled={isBusy || reason !== null} aria-describedby={reason ? reasonId : undefined} onClick={() => void bring()} data-testid="chat-to-computer-bring">
          {isBusy && <Spinner className="text-caption" />}{t('chat.toComputer.title')}
        </Button>
      </DialogFooter>
    </>
  )
}

function Places({ places, chosen, onChoose, onFound, isBusy, chat }: {
  places: readonly PlaceHere[]
  chosen: string | null
  onChoose: (key: string) => void
  /** The places of a folder that the person chose. */
  onFound: (places: PlaceHere[]) => void
  isBusy: boolean
  chat: CloudChat
}) {
  const { t } = useTranslation()
  const name = React.useId()
  const home = useHomeFolder()
  const [looksIn, setLooksIn] = React.useState(false)
  const [problem, setProblem] = React.useState<{ text: string; folder: string } | null>(null)
  const choose = async () => {
    setLooksIn(true)
    setProblem(null)
    let folder: string | null = null
    try {
      folder = await window.electronAPI.openFolderDialog()
      if (!folder) return
      const answer: FolderAnswer = await window.electronAPI.lookInFolderForCloudChat(chat, folder)
      if ('problem' in answer) setProblem({ text: FOLDER_WORDS[answer.problem], folder: withTilde(folder, home) })
      else onFound(answer.places)
    } catch {
      setProblem({ text: 'chat.toComputer.folder.failed', folder: withTilde(folder ?? '', home) })
    } finally {
      setLooksIn(false)
    }
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5" disabled={isBusy}>
      <legend className="mb-1.5 text-label font-medium text-foreground">{t('chat.toCloud.where')}</legend>
      {places.map(place => {
        const key = keyOf(place)
        const hint = `${name}-${key}`
        return (
          <label
            key={key} data-testid="chat-to-computer-place" data-kind={place.kind} data-blocked={place.blocked}
            className={cn('flex items-start gap-2.5 rounded-md border px-3 py-2', chosen === key ? 'border-accent bg-accent-tint' : 'border-subtle', place.blocked ? 'cursor-default' : 'cursor-pointer')}
          >
            <input type="radio" name={name} value={key} checked={chosen === key} disabled={!!place.blocked} aria-describedby={hint} onChange={() => onChoose(key)} className="mt-1 accent-accent-solid" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={cn('text-label', place.blocked ? 'text-secondary' : 'text-foreground')}>{t(PLACE_WORDS[place.kind])}</span>
              <span id={hint} className="break-words text-label-sm text-secondary">
                <code className="break-all font-mono text-label-sm">{place.shown}</code>
                {'. '}
                {place.kind === 'beside' && place.beside && <><TypedTextTrans i18nKey="chat.toComputer.place.untouched" values={{ folder: place.beside }} components={CODE} />{' '}</>}
                {place.kind === 'in' && !place.blocked && place.branch && place.branchNow && place.branchNow !== place.branch && <><TypedTextTrans i18nKey="chat.toComputer.place.changesBranch" values={{ now: place.branchNow, branch: place.branch }} components={CODE} />{' '}</>}
                {[...(place.isOfFirstChat ? [t('chat.toComputer.place.ofFirst')] : []), ...(place.blocked ? [t(BLOCK_WORDS[place.blocked])] : [])].join(' ')}
              </span>
            </span>
          </label>
        )
      })}
      {problem && <p role="alert" className="break-words text-label-sm text-info"><TypedTextTrans i18nKey={problem.text} values={{ folder: problem.folder }} components={CODE} /></p>}
      <div>
        <Button type="button" size="sm" variant="secondary" disabled={looksIn || isBusy} onClick={() => void choose()}>
          {looksIn ? <Spinner className="text-caption" /> : <FolderOpen aria-hidden className="size-3.5" />}{t('chat.toComputer.otherFolder')}
        </Button>
      </div>
    </fieldset>
  )
}

// ── on its way ──────────────────────────────────────────────────────────────

const STEPS = ['waking', 'packing', 'loading', 'placing'] as const satisfies readonly ComingStep[]

function Progress({ coming, onAgain, onClose }: { coming: ComingChat; onAgain: () => void; onClose: () => void }) {
  const { t } = useTranslation()
  const home = useHomeFolder()
  const workspaceId = useActiveWorkspace()?.id
  const [isBusy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(null)
    try {
      await work()
    } catch (error) {
      setFailed(messageOf(error))
    } finally {
      setBusy(false)
    }
  }
  const { here, step } = coming
  const head = coming.name ? <Head name={coming.name} workspace={coming.workspace} organisation={coming.organisation} /> : <Head />
  const problem = failed && <Note isAlert>{failed}</Note>

  if (step === 'done' && here) {
    return (
      <>
        {head}
        <div className="flex flex-col gap-2" data-testid="chat-to-computer-here">
          <p className="flex items-start gap-2 text-label text-foreground"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" />{t(here.comesAs === 'first' ? 'chat.toComputer.here.first' : here.comesAs === 'beside' ? 'chat.toComputer.here.beside' : 'chat.toComputer.here.new')}</p>
          {here.folder && <p className="break-words text-label-sm text-secondary"><TypedTextTrans i18nKey={here.branch ? 'chat.toComputer.here.folder' : 'chat.toComputer.here.folderOnly'} values={{ folder: withTilde(here.folder, home), branch: here.branch ?? '' }} components={CODE} /></p>}
          {here.differs > 0 && <p className="text-label-sm text-secondary">{t('chat.toComputer.here.differs', { count: here.differs })}</p>}
          {problem}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          <Button type="button" variant="primary" autoFocus disabled={isBusy} onClick={() => void run(async () => { await openCome(here, workspaceId); onClose() })}>{t('chat.toComputer.openIt')}</Button>
        </DialogFooter>
      </>
    )
  }

  const stop = () => run(() => window.electronAPI.stopCloudChat(coming.id))
  const goOn = () => run(() => window.electronAPI.goOnWithCloudChat(coming.id))
  if (step === 'failed') {
    const why = coming.problem ?? 'failed'
    return (
      <>
        {head}
        <Note isAlert>{t(PROBLEM_WORDS[why])}{why === 'needs_sign_in' && <SignIn onSignedIn={() => void goOn()} />}</Note>
        {problem}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={isBusy} onClick={() => void stop().then(onAgain)}>{t('chat.toCloud.stop')}</Button>
          {coming.canGoOn
            ? why !== 'needs_sign_in' && <Button type="button" variant="primary" disabled={isBusy} onClick={() => void goOn()}>{t('chat.toCloud.tryAgain')}</Button>
            : <Button type="button" variant="primary" disabled={isBusy} onClick={() => void stop().then(onAgain)}>{t('chat.toCloud.lookAgain')}</Button>}
        </DialogFooter>
      </>
    )
  }

  // The agent ends its step after the workspace is awake and before the file is made
  const at = step === 'ending_step' ? 1 : STEPS.indexOf(step as typeof STEPS[number])
  const percent = coming.bytes ? Math.floor((coming.loadedBytes / coming.bytes) * 100) : 0
  return (
    <>
      {head}
      <div className="flex flex-col gap-3">
        <ol className="flex flex-col gap-2" data-testid="chat-to-computer-steps" data-step={step}>
          {STEPS.map((one, index) => (
            <li key={one} aria-current={index === at ? 'step' : undefined} className={cn('flex items-center gap-2 text-label', index === at ? 'text-foreground' : 'text-tertiary')}>
              {index < at ? <Check aria-hidden className="size-4 shrink-0 text-accent" /> : index === at ? <span className="flex size-4 shrink-0 items-center justify-center"><Spinner className="text-caption" /></span> : <span aria-hidden className="size-4 shrink-0" />}
              <span className="min-w-0 flex-1">{t(STEP_WORDS[index === at ? step as Exclude<ComingStep, 'failed' | 'stopped'> : one])}</span>
              {step === 'ending_step' && index === at && <Button type="button" size="sm" variant="secondary" disabled={isBusy} onClick={() => void run(() => window.electronAPI.stopStepOfCloudChat(coming.id))}>{t('chat.toComputer.stopNow')}</Button>}
              {one === 'loading' && index === at && <span className="shrink-0 text-label-sm text-secondary tabular-nums">{t('chat.toCloud.sentOf', { sent: formatFileSize(coming.loadedBytes), all: formatFileSize(coming.bytes) })}</span>}
            </li>
          ))}
        </ol>
        {step === 'loading' && (
          <div className="h-1 overflow-hidden rounded-full bg-fill-pressed" role="progressbar" aria-label={t(STEP_WORDS.loading)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <div className="h-full bg-accent-solid" style={{ width: `${percent}%` }} />
          </div>
        )}
        {coming.isCutOff && <Note>{t('chat.toCloud.cutOff')}</Note>}
        <p className="text-label-sm text-secondary">{t('chat.toComputer.goesOnClosed')}</p>
        {problem}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" disabled={isBusy} onClick={() => void stop()}>{t('chat.toCloud.stop')}</Button>
        <Button type="button" variant="secondary" onClick={onClose}>{t('common.close')}</Button>
      </DialogFooter>
    </>
  )
}
