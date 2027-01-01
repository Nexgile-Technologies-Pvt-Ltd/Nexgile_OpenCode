/**
 * The copy of a shared chat, drawn with the chat's own parts (SHW-4, docs/cloud/share-a-chat.md): messages, answers, steps with their changes, pictures and
 * creations. It loads with the first chat that somebody opens, and with it the styles of the app, because what opens over the page stands outside of it.
 */
import '@/index.css'
import { downloadBytes } from '@/lib/browser-download'
import { memo, startTransition, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, EyeOff, FileText, Film, ImageOff, Play } from 'lucide-react'
import type { SharedChatEntry, SharedChatFile } from '@nexgile/platform-client'
import { SystemMessage, TurnCard, UserMessageBubble, type ActivityItem } from '@nexgile/ui/chat'
import type { AssistantTurn, Turn } from '@nexgile/ui/chat/turn-utils'
import { PlatformProvider, ShikiThemeProvider, type PlatformActions } from '@nexgile/ui/context'
import { lazyPart } from '@nexgile/ui/lazy-part'
import { TooltipProvider } from '@nexgile/ui/tooltip'
import { formatBytes } from '../../format'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { shortName } from '../../shell/display'
import { FOCUS } from '../looks'
import { useThemeHere } from '../web-editor/page-theme'
import { attachedTo, SharedChatView, type Block, type BlockPart, type ShownCreation } from './entries-view'
import type { SharedChatFollow } from './follow'
import { dataUrlOf } from './file-bytes'
import type { Shown } from './SharedChatDetails'

const SharedChatDetails = lazyPart(() => import('./SharedChatDetails'))

const NO_FILE_KEYS: Record<NonNullable<SharedChatFile['why']>, string> = {
  coming: 'cloud.sharedChat.reader.file.coming', too_large: 'cloud.sharedChat.reader.file.tooLarge', too_many: 'cloud.sharedChat.reader.file.tooMany',
  no_room: 'cloud.sharedChat.reader.file.noRoom', gone: 'cloud.sharedChat.reader.file.gone', held: 'cloud.sharedChat.reader.file.held',
}
const LEFT_OUT_KEYS: Record<Extract<BlockPart, { kind: 'left_out' }>['why'], string> = {
  author: 'cloud.sharedChat.reader.leftOut.author', personal_data: 'cloud.sharedChat.reader.leftOut.personalData', both: 'cloud.sharedChat.reader.leftOut.both',
}

/** Only addresses of the web, in a tab of their own that knows nothing of this one. */
function openAddress(url: string): void {
  if (/^(?:https?|mailto):/i.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
}

/**
 * So much of the end of the chat is drawn first, more than any window shows: whoever comes sees the newest answer at once. What is above it
 * follows as soon as that is on the page, and the page stays where its reader is.
 */
const BLOCKS_AT_ONCE = 20

export interface SharedChatTranscriptProps {
  follow: SharedChatFollow
  entries: readonly SharedChatEntry[]
  isWorking: boolean
  /** It is on the page: whoever comes sees the end of the chat. */
  onDrawn(): void
}

export default function SharedChatTranscript({ follow, entries, isWorking, onDrawn }: SharedChatTranscriptProps) {
  const { t, i18n } = useTranslation()
  useState(() => ensureWebFrames({ crash: webCrashReporter }))
  const [shown, setShown] = useState<Shown | null>(null)
  const view = useMemo(() => new SharedChatView({ wrote: (files) => (files.length === 1 ? t('cloud.sharedChat.reader.wroteOne', { file: files[0] }) : t('cloud.sharedChat.reader.wrote', { count: files.length })) }), [i18n.language]) // eslint-disable-line react-hooks/exhaustive-deps -- the words change with the language
  const blocks = view.of(entries, isWorking)
  // Code is coloured for the theme of the page, also when that changes while it is open
  const codeTheme = useThemeHere() === 'dark' ? 'github-dark' : 'github-light'
  const drawn = useRef(onDrawn)
  drawn.current = onDrawn
  const [isWhole, setIsWhole] = useState(blocks.length <= BLOCKS_AT_ONCE)
  useEffect(() => {
    drawn.current()
    startTransition(() => setIsWhole(true))
  }, [])
  return (
    <TooltipProvider>
      <ShikiThemeProvider shikiTheme={codeTheme}>
        <div className="flex min-w-0 flex-col gap-5" data-shared-transcript="">
          {(isWhole ? blocks : blocks.slice(-BLOCKS_AT_ONCE)).map((block) => <SharedBlock key={block.key} block={block} follow={follow} onShow={setShown} />)}
        </div>
      </ShikiThemeProvider>
      {shown && <Suspense fallback={null}><SharedChatDetails shown={shown} onClose={() => setShown(null)} /></Suspense>}
    </TooltipProvider>
  )
}

interface PartProps { follow: SharedChatFollow; onShow(shown: Shown): void }

const SharedBlock = memo(function SharedBlock({ block, follow, onShow }: PartProps & { block: Block }) {
  const { t } = useTranslation()
  const actions = useMemo<PlatformActions>(() => {
    const bytesOf = async (path: string): Promise<{ file: SharedChatFile; bytes: Uint8Array }> => {
      const file = block.named.get(path)
      if (!file?.key) throw new Error(t('cloud.sharedChat.reader.file.notShared'))
      return { file, bytes: await follow.file(file.key) }
    }
    const onReadFileDataUrl = async (path: string) => {
      const { file, bytes } = await bytesOf(path)
      return dataUrlOf(bytes, file.type)
    }
    return {
      onOpenUrl: openAddress,
      onCopyToClipboard: (text) => navigator.clipboard.writeText(text),
      onReadFile: async () => { throw new Error(t('cloud.sharedChat.reader.file.notShared')) },
      onReadFileBinary: async (path) => (await bytesOf(path)).bytes,
      onReadFileDataUrl,
      onOpenImages: (items, first) => onShow({ kind: 'pictures', items, first, read: async (src) => (/^(?:data|blob):/.test(src) ? src : onReadFileDataUrl(src)) }),
    }
  }, [block, follow, onShow, t])
  const entries = useMemo(() => new Map(block.entries.map((entry) => [entry.id, entry])), [block])
  return (
    <PlatformProvider actions={actions}>
      <div className="flex min-w-0 flex-col gap-3" data-shared-block={block.key}>
        {block.parts.map((part) => (part.kind === 'left_out'
          ? <LeftOut key={part.key} part={part} />
          : part.turns.map((turn, n) => <OneTurn key={`${part.key}:${n}`} turn={turn} entry={turn.type === 'assistant' ? undefined : entries.get(turn.message.id)} follow={follow} onShow={onShow} />)))}
        {block.missing.length > 0 && <Files files={block.missing} follow={follow} onShow={onShow} />}
        {block.creations.map((one) => <CreationCard key={one.creation.id} one={one} follow={follow} onShow={onShow} />)}
      </div>
    </PlatformProvider>
  )
})

function LeftOut({ part }: { part: Extract<BlockPart, { kind: 'left_out' }> }) {
  const { t } = useTranslation()
  return (
    <p className="flex min-w-0 items-center gap-2 py-1 text-label-sm text-tertiary" data-shared-left-out={part.count}>
      <EyeOff aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="min-w-0 wrap-anywhere">{t(LEFT_OUT_KEYS[part.why], { count: part.count })}</span>
    </p>
  )
}

function OneTurn({ turn, entry, follow, onShow }: PartProps & { turn: Turn; entry: SharedChatEntry | undefined }) {
  const { t } = useTranslation()
  if (turn.type === 'assistant') return <Answer turn={turn} onShow={onShow} />
  if (turn.type !== 'user') return <SystemMessage content={turn.message.content} type={turn.message.role === 'error' ? 'error' : 'info'} />
  const files = entry ? attachedTo(entry) : []
  return (
    <UserMessageBubble
      content={turn.message.content}
      author={turn.message.author?.name || undefined}
      timestamp={turn.message.timestamp || undefined}
      onUrlClick={openAddress}
      bubbleFooter={files.length > 0 || entry?.isCut ? (
        <>
          {entry?.isCut && <p className="mt-1 text-caption text-tertiary">{t('cloud.sharedChat.reader.cut')}</p>}
          {files.length > 0 && <Files files={files} follow={follow} onShow={onShow} />}
        </>
      ) : undefined}
    />
  )
}

function Answer({ turn, onShow }: Pick<PartProps, 'onShow'> & { turn: AssistantTurn }) {
  const changes = turn.activities.some(({ toolName }) => toolName === 'Edit' || toolName === 'Write')
  return (
    <TurnCard
      turnId={turn.turnId}
      activities={turn.activities}
      response={turn.response}
      intent={turn.intent}
      isStreaming={turn.isStreaming}
      isComplete={turn.isComplete}
      todos={turn.todos}
      onOpenUrl={openAddress}
      hasEditOrWriteActivities={changes}
      onOpenMultiFileDiff={changes ? (path) => onShow({ kind: 'changes', activities: turn.activities, path }) : undefined}
      onOpenActivityDetails={(activity: ActivityItem) => onShow({ kind: 'step', activity, activities: turn.activities })}
      showCommentary
      annotationInteractionMode="tooltip-only"
    />
  )
}

// ── files ───────────────────────────────────────────────────────────────────

function Files({ files, follow, onShow }: PartProps & { files: readonly SharedChatFile[] }) {
  return (
    <ul className="mt-2 flex min-w-0 flex-wrap gap-2" data-shared-files="">
      {files.map((file, n) => <li key={`${file.key ?? file.path ?? file.name} ${n}`} className="min-w-0"><OneFile file={file} follow={follow} onShow={onShow} /></li>)}
    </ul>
  )
}

function OneFile({ file, follow, onShow }: PartProps & { file: SharedChatFile }) {
  const { t, i18n } = useTranslation()
  const [src, setSrc] = useState<string | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const { key, kind, type } = file
  const isPicture = kind === 'picture' && key !== null
  useEffect(() => {
    if (!isPicture) return
    let isOver = false
    follow.file(key!).then((bytes) => { if (!isOver) setSrc(dataUrlOf(bytes, type)) }, () => { if (!isOver) setHasFailed(true) })
    return () => { isOver = true }
  }, [follow, isPicture, key, type])
  const name = shortName(file.name, 80)
  if (key === null) {
    return (
      <span className="flex max-w-full items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-label-sm text-tertiary" data-shared-no-file={file.why ?? 'gone'}>
        {kind === 'film' ? <Film aria-hidden="true" className="size-4 shrink-0" /> : kind === 'picture' ? <ImageOff aria-hidden="true" className="size-4 shrink-0" /> : <FileText aria-hidden="true" className="size-4 shrink-0" />}
        <span className="min-w-0 wrap-anywhere"><bdi>{name}</bdi>{'. '}{t(NO_FILE_KEYS[file.why ?? 'gone'])}</span>
      </span>
    )
  }
  if (src) {
    return (
      <button type="button" className={`block max-w-full overflow-hidden rounded-md border border-border ${FOCUS}`} onClick={() => onShow({ kind: 'pictures', items: [{ src, label: name }], first: 0, read: async (one) => one })} data-shared-picture={file.name}>
        <img src={src} alt={name} className="max-h-60 max-w-full object-contain" />
      </button>
    )
  }
  const save = () => {
    setHasFailed(false)
    follow.file(key).then((bytes) => { downloadBytes(bytes, file.name) }, () => setHasFailed(true))
  }
  return (
    <button type="button" className={`flex min-h-9 max-w-full items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-start text-label-sm hover:bg-foreground/5 ${FOCUS}`} onClick={save} data-shared-file={file.name}>
      <Download aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">
        <span className="sr-only">{t('cloud.sharedChat.reader.file.download')} </span><bdi>{name}</bdi>{' '}<span className="text-tertiary">{formatBytes(file.size, { locale: i18n.language || 'en' })}</span>
        {hasFailed && <span role="alert" className="block text-destructive">{t('cloud.sharedChat.reader.file.failed')}</span>}
      </span>
    </button>
  )
}

function CreationCard({ one: { creation, file }, follow, onShow }: PartProps & { one: ShownCreation }) {
  const { t } = useTranslation()
  const [state, setState] = useState<'closed' | 'loading' | 'failed'>('closed')
  const name = shortName(creation.name || t('cloud.sharedChat.reader.creation.unnamed'), 120)
  const open = () => {
    setState('loading')
    follow.file(file.key!).then((bytes) => {
      setState('closed')
      onShow({ kind: 'creation', name, version: creation.version, html: new TextDecoder().decode(bytes) })
    }, () => setState('failed'))
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-border bg-raised px-3 py-2.5" data-shared-creation={creation.id}>
      <span className="min-w-0 flex-1 basis-40">
        <span className="block text-label font-medium wrap-anywhere"><bdi>{name}</bdi></span>
        <span className="block text-label-sm text-tertiary">{file.key === null ? t(NO_FILE_KEYS[file.why ?? 'gone']) : t('cloud.sharedChat.reader.creation.version', { version: creation.version })}</span>
        {state === 'failed' && <span role="alert" className="block text-label-sm text-destructive">{t('cloud.sharedChat.reader.file.failed')}</span>}
      </span>
      {file.key !== null && (
        <button type="button" disabled={state === 'loading'} onClick={open} aria-label={t('cloud.sharedChat.reader.creation.openNamed', { name })} className={`inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-label-sm font-medium hover:bg-foreground/5 disabled:opacity-60 ${FOCUS}`}>
          <Play aria-hidden="true" className="size-3.5" />{state === 'loading' ? t('cloud.sharedChat.reader.creation.opening') : t('cloud.sharedChat.reader.creation.open')}
        </button>
      )}
    </div>
  )
}
