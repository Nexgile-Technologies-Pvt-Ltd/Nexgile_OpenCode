/** What of a chat goes along into the cloud (CLI-5) or to this computer (CLI-6), what stays, and the keys that the person decides about. */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Check, X } from 'lucide-react'
import { formatFileSize } from '@nexgile/ui'
import type { KeyDecision, MoveFolderLook, MoveFolderStays, MoveKeyFinding, MoveLook } from '@nexgile/shared/chat-moves/types'
import { Button } from '@/components/ui/button'
import { TypedTextTrans } from '@/components/ui/typed-text-trans'
import { BLOCK_WORDS, FILE_WORDS, LEFT_WORDS, STAYS_WORDS } from './words'

const CODE = { code: <code className="break-all font-mono text-label-sm" /> }
/** More names than this are said as a number. */
const NAMES = 4

type Kind = 'goes' | 'stays' | 'asks'
const ICONS = { goes: Check, stays: X, asks: AlertTriangle } as const
/** Where the chat goes: what stays, stays on this computer or in the workspace. */
type Way = keyof typeof LEFT_WORDS
const WayContext = React.createContext<Way>('toCloud')

function Line({ kind, children, actions }: { kind: Kind; children: React.ReactNode; actions?: React.ReactNode }) {
  const { t } = useTranslation()
  const way = React.useContext(WayContext)
  const Icon = ICONS[kind]
  return (
    <li data-kind={kind} className="flex flex-wrap items-start gap-x-2 gap-y-1.5 border-b border-subtle py-2 last:border-b-0">
      <Icon aria-hidden className={`mt-0.5 size-4 shrink-0 ${kind === 'goes' ? 'text-accent' : kind === 'asks' ? 'text-info' : 'text-tertiary'}`} />
      <span className={`min-w-0 flex-1 basis-40 break-words text-label ${kind === 'stays' ? 'text-secondary' : 'text-foreground'}`}>
        <span className="sr-only">{t(kind === 'stays' ? LEFT_WORDS[way].stays : `chat.toCloud.kind.${kind}`)} </span>
        {children}
      </span>
      {actions && <span className="flex shrink-0 gap-1.5">{actions}</span>}
    </li>
  )
}

function useList(): (parts: readonly string[]) => string {
  const { i18n } = useTranslation()
  return React.useCallback(parts => new Intl.ListFormat(i18n.resolvedLanguage || 'en', { type: 'conjunction' }).format(parts), [i18n.resolvedLanguage])
}

/** "`.env`, `node_modules`", and how many more. */
function Names({ names, count, of }: { names: readonly string[]; count: number; of: 'ignored' | 'hidden' | 'nested' }) {
  const shown = names.slice(0, NAMES)
  const more = count - shown.length
  const { t } = useTranslation()
  const way = React.useContext(WayContext)
  return (
    <>
      {shown.map((name, index) => <React.Fragment key={name}>{index > 0 && ', '}<code className="break-all font-mono text-label-sm">{name.replace(/\/$/, '')}</code></React.Fragment>)}
      {more > 0 && ` ${t('chat.toCloud.andMore', { count: more })}`}
      {': '}{t(LEFT_WORDS[way][of])}
    </>
  )
}

function Folder({ look, isNamed }: { look: MoveFolderLook; isNamed: boolean }) {
  const { t } = useTranslation()
  const way = React.useContext(WayContext)
  if (look.blocked) {
    return <Line kind="asks"><TypedTextTrans i18nKey={BLOCK_WORDS[look.blocked]} values={{ folder: look.name }} components={CODE} /></Line>
  }
  const state = look.branch !== null ? 'branch' : look.commit !== null ? 'commit' : 'empty'
  return (
    <>
      {look.kind === 'repository' && (
        <Line kind="goes">
          <TypedTextTrans i18nKey={`chat.toCloud.${state}${isNamed ? 'Of' : ''}`} values={{ branch: look.branch ?? '', commit: look.commit ?? '', folder: look.at ?? look.name }} components={CODE} />
          {', '}{look.commits > 0 ? t('chat.toCloud.commits', { count: look.commits }) : t('chat.toCloud.allPushed')}
          {look.commitTitles.length > 0 && (
            <details className="mt-1 text-label-sm text-secondary">
              <summary className="cursor-default">{t('chat.toCloud.showCommits')}</summary>
              <ul className="mt-1 list-disc pl-4">{look.commitTitles.map((title, index) => <li key={index} className="break-words">{title}</li>)}</ul>
            </details>
          )}
        </Line>
      )}
      {look.fileCount > 0 && (
        <Line kind="goes">
          {look.kind === 'folder'
            ? <TypedTextTrans i18nKey={look.fileCount === 1 ? 'chat.toCloud.folderFilesOne' : 'chat.toCloud.folderFiles'} values={{ folder: look.name, count: String(look.fileCount) }} components={CODE} />
            : t('chat.toCloud.changedFiles', { count: look.fileCount })}
          <details className="mt-1 text-label-sm text-secondary">
            <summary className="cursor-default">{t('chat.toCloud.showFiles')}</summary>
            <ul className="mt-1 max-h-48 overflow-auto" tabIndex={0} aria-label={t('chat.toCloud.showFiles')}>
              {look.files.map(file => (
                <li key={file.path} className="flex gap-2 py-0.5">
                  <code className="min-w-0 flex-1 break-all font-mono text-caption">{file.path}</code>
                  <span className="shrink-0 text-tertiary">{look.kind === 'folder' ? formatFileSize(file.bytes) : t(FILE_WORDS[file.what])}</span>
                </li>
              ))}
              {look.fileCount > look.files.length && <li className="py-0.5">{t('chat.toCloud.andMore', { count: look.fileCount - look.files.length })}</li>}
            </ul>
          </details>
        </Line>
      )}
      {look.ignored.length > 0 && <Line kind="stays"><Names names={look.ignored} count={look.ignoredCount} of="ignored" /></Line>}
      {look.hidden.length > 0 && <Line kind="stays"><Names names={look.hidden} count={look.hidden.length} of="hidden" /></Line>}
      {look.nested.length > 0 && <Line kind="stays"><Names names={look.nested} count={look.nested.length} of="nested" /></Line>}
      {look.stashes > 0 && <Line kind="stays">{t(LEFT_WORDS[way].stashes, { count: look.stashes })}</Line>}
    </>
  )
}

function Key({ found, answer, onAnswer }: { found: MoveKeyFinding; answer: KeyDecision | undefined; onAnswer: (answer: KeyDecision) => void }) {
  const { t } = useTranslation()
  const id = React.useId()
  const place = found.line === null ? found.path : `${found.path}:${found.line}`
  return (
    <Line
      kind="asks"
      actions={(['leave', 'send'] as const).map(one => (
        <Button
          key={one} type="button" size="sm" variant="secondary" aria-pressed={answer === one} aria-describedby={id} onClick={() => onAnswer(one)}
          className="aria-pressed:bg-accent-tint aria-pressed:text-accent"
        >
          {answer === one && <Check aria-hidden className="size-3.5" />}
          {t(one === 'leave' ? 'chat.toCloud.leaveOut' : 'chat.toCloud.sendIt')}
        </Button>
      ))}
    >
      <span id={id} data-testid="chat-to-cloud-key">
        <TypedTextTrans i18nKey={`chat.toCloud.key.${found.line === null ? 'name' : found.place}`} values={{ path: place }} components={CODE} />
        {found.more > 0 && ` ${t('chat.toCloud.andMoreLines', { count: found.more })}`}
        {answer === 'leave' && found.place === 'commit' && <span className="block text-label-sm text-secondary">{t('chat.toCloud.key.leftCommit')}</span>}
      </span>
    </Line>
  )
}

/** "The chat with 48 steps and 2 pictures". */
function Chat({ chat }: { chat: { steps: number; pictures: number; files?: number } }) {
  const { t } = useTranslation()
  const list = useList()
  const parts = [
    ...(chat.steps ? [t('chat.toCloud.steps', { count: chat.steps })] : []),
    ...(chat.pictures ? [t('chat.toCloud.pictures', { count: chat.pictures })] : []),
    ...(chat.files ? [t('chat.toCloud.files', { count: chat.files })] : []),
  ]
  return <Line kind="goes">{parts.length ? t('chat.toCloud.chat', { parts: list(parts) }) : t('chat.toCloud.onlyChat')}</Line>
}

function Folders({ folders, stays }: { folders: readonly MoveFolderLook[]; stays: readonly MoveFolderStays[] }) {
  const way = React.useContext(WayContext)
  return (
    <>
      {folders.map(folder => <Folder key={folder.folder} look={folder} isNamed={folders.length > 1} />)}
      {stays.map(folder => <Line key={folder.folder} kind="stays"><TypedTextTrans i18nKey={way === 'toCloud' ? STAYS_WORDS[folder.why] : LEFT_WORDS.toComputer.folder} values={{ folder: folder.folder }} components={CODE} /></Line>)}
    </>
  )
}

/** The same for a chat that comes to this computer: the workspace asked about keys before they went there. */
export function WhatComesAlong({ chat, folders, stays }: { chat: { steps: number; pictures: number }; folders: readonly MoveFolderLook[]; stays: readonly MoveFolderStays[] }) {
  return (
    <WayContext.Provider value="toComputer">
      <ul className="flex flex-col" data-testid="chat-to-computer-along">
        <Chat chat={chat} />
        <Folders folders={folders} stays={stays} />
      </ul>
    </WayContext.Provider>
  )
}

export function WhatGoesAlong({ look, answers, onAnswer }: { look: MoveLook; answers: Readonly<Record<string, KeyDecision>>; onAnswer: (id: string, answer: KeyDecision) => void }) {
  const { t } = useTranslation()
  const { chat, lacks } = look
  const notes = [
    ...lacks.sources.map(source => t('chat.toCloud.lacks.source', { name: source.name })),
    ...(lacks.browser ? [t('chat.toCloud.lacks.browser')] : []),
    ...(lacks.computer ? [t('chat.toCloud.lacks.computer')] : []),
    t('chat.toCloud.nothingPushed'),
  ]
  return (
    <>
      <ul className="flex flex-col" data-testid="chat-to-cloud-along">
        <Chat chat={chat} />
        <Folders folders={look.folders} stays={look.stays} />
        {look.keys.map(found => <Key key={found.id} found={found} answer={answers[found.id]} onAnswer={answer => onAnswer(found.id, answer)} />)}
        {look.hiddenInChat > 0 && <Line kind="stays">{t('chat.toCloud.hiddenInChat', { count: look.hiddenInChat })}</Line>}
        {look.notSearched.map(path => <Line key={path} kind="asks"><TypedTextTrans i18nKey="chat.toCloud.notSearched" values={{ path }} components={CODE} /></Line>)}
      </ul>
      <p className="text-label-sm text-secondary">{notes.join(' ')}</p>
    </>
  )
}
