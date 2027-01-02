/**
 * THR-03: the project chat's message box. Enter sends, Shift+Enter starts a new line;
 * **Attach files** adds files to the message, `@` mentions a file or folder of the project's
 * folder, and `/` lists the project chat's own commands (`PROJECT_COMMANDS`: `/btw`, `/goal`,
 * `/batch`, `/context`, `/model`, … each runs in the app, only `/batch` reaches the coordinator),
 * then the project's command files (`/name args` runs one: the coordinator reads its text with the
 * message). While the coordinator answers, Send becomes **Stop** (the box empty)
 * and Esc twice stops it, as in a chat (the first says "Press Esc again"). It is the chat's box
 * (ComposerCard): the row under it has the project's folder and the coordinator's profile and effort.
 * A reply shows "Replying to …" at the top of the box (X or Esc cancels it) and goes with the next
 * message sent to the coordinator. What is typed and not sent is kept as a chat's is, so it is still
 * there after another screen, another project or a reload.
 */

import * as React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Trans, useTranslation } from 'react-i18next'
import { FileText, X } from 'lucide-react'
import { toast } from 'sonner'
import { useAtom } from 'jotai'
import { ReplyComposerBar } from '@nexgile/ui'
import { copiedFiles } from '@nexgile/ui/copied-files'
import { replyDraftsAtom, withReplyDraft } from '@/atoms/reply-drafts'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { ComposerAttachButton, ComposerCard, ComposerTextarea } from '@/components/app-shell/input/ComposerCard'
import { SendButton } from '@/components/app-shell/input/SendButton'
import { NoConnectionNotice } from '@/components/app-shell/input/NoConnectionNotice'
import { ChatPromptHint } from '@/components/app-shell/input/ChatPromptHint'
import { OwnAsks } from '@/components/look-back/OwnAsks'
import { withoutEmptyFormLines } from '@/components/app-shell/input/PromptHintLine'
import { useOptionalAppShellContext } from '@/context/AppShellContext'
import { useEscapeInterrupt } from '@/context/EscapeInterruptContext'
import { CoworkSpecsLine } from '@/components/app-shell/input/CoworkSpecsLine'
import { useCoworkSpecs } from '@/hooks/useCoworkSpecs'
import { InlineMentionMenu, useInlineMention, type MentionItem } from '@/components/ui/mention-menu'
import { INLINE_MENU_ITEM, INLINE_MENU_ITEM_SELECTED, INLINE_MENU_LIST, INLINE_MENU_SECTION_LABEL, INLINE_MENU_SURFACE } from '@/components/ui/inline-menu-styles'
import { useMessageBox } from '@/hooks/useMessageBox'
import { useSlashMenuSources } from '@/hooks/useSlashMenuSources'
import { cn } from '@/lib/utils'
import { parseBtwQuestion } from '@nexgile/shared/threads/chat-edits'
import { parseProjectCommand, projectCommandSends, type ParsedProjectCommand } from '@nexgile/shared/threads/project-commands'
import { attachedFileName } from './attached-file-name'
import { listenForInserts, withInserted, type ComposerInserts } from './composer-inserts'
import { PROJECT_COMMAND_TEXT, projectChatMenu, type ProjectChatMenuItem } from './project-chat-menu'
import { DRAFTS_LOADED_EVENT } from '@/lib/drafts'
import { FEATURE_DISABLED_KEY, isFeatureDisabled, isForbiddenRole } from '@/lib/feature-disabled'
import type { FileAttachment, LoadedSkill, LoadedSource } from '../../../../shared/types'
import { ownUseOfHost, useRoleAllows } from '@/host'
import { NoStartRight } from '@/components/NoStartRight'
import { askedByRules, MessageRuleBeforeSend } from '@/components/app-shell/input/structured/MessageRuleRequest'
import { DEFAULT_MAX_MESSAGE_BYTES, maxAttachmentBytes, type AboutRules } from '@nexgile/shared/protocol'

const NO_SKILLS: LoadedSkill[] = []

const NO_SOURCES: LoadedSource[] = []

/** A pasted file's contents as base64 (without the data URL's prefix). */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('The pasted file could not be read'))
    reader.readAsDataURL(file)
  })
}

/** A file of the box as a draft keeps it: by its place. */
const draftFile = (path: string): FileAttachment => ({ type: 'unknown', path, name: attachedFileName(path), mimeType: '', size: 0 })

export function ProjectChatComposer({ workspaceId, projectSlug, folder, folderTrusted, onSideQuestion, onCommand, paused, runningElsewhere, leading, toolbar, working, isThreadWorking, onStop, onSent, replyKey, browserDockId, coordinatorSessionId, isFirst }: {
  workspaceId: string
  projectSlug: string
  folder: string | null
  folderTrusted: boolean | null
  /** The left of the row under the box, where the chat's folder chip sits (the project's folder). */
  leading?: React.ReactNode
  /** The right of the row under the box, where the chat's model sits (the coordinator's profile and effort). */
  toolbar?: React.ReactNode
  /** The coordinator is answering: Send becomes Stop while the box is empty, and Esc stops it, as in a chat. */
  working?: boolean
  /** A thread of the workstream is at work and does not wait for anything: what it spends is gone from the same budget once it ends or waits. */
  isThreadWorking?: boolean
  onStop?: () => void
  /** A message is in the chat. */
  onSent?: () => void
  /** THR-09: `/btw <question>` is asked in the side pane (a bare `/btw` opens it); it never reaches the coordinator. */
  onSideQuestion?: (question: string) => void
  /**
   * The project chat's own commands (`/goal`, `/context`, `/model`, …) run here, never sent;
   * without it only `/btw` and the command files are offered.
   */
  onCommand?: (command: ParsedProjectCommand) => void
  /** THR-24: the project is paused: the box takes no message until Resume. */
  paused?: boolean
  /** THR-23: another window runs the project: nothing typed here is sent until that window closes. */
  runningElsewhere?: boolean
  /** Where this box's reply and its unsent text are kept (`projectReplyKey`); neither without it. */
  replyKey?: string
  /** The workstream's Browser panel and its coordinator's chat: what is sent to chat from the panel comes into this box. */
  browserDockId?: string
  coordinatorSessionId?: string
  /** Nothing was said in the workstream yet: what is written now is its first message (EVR-6's hint) */
  isFirst?: boolean
}) {
  const { t } = useTranslation()
  const OwnUseSign = ownUseOfHost()?.Sign
  const mayWrite = useRoleAllows('threads:sendMessage')
  const locked = !!paused || !!runningElsewhere
  const { showEscapeOverlay, handleEscapePress } = useEscapeInterrupt()
  const app = useOptionalAppShellContext()
  const getDraft = app?.getDraft
  const keepDraft = app?.onInputChange
  const [text, showText] = useState(() => (replyKey && getDraft?.(replyKey)) || '')
  const getDraftFiles = app?.getDraftAttachmentRefs
  const keepDraftFiles = app?.onAttachmentsChange
  const [files, showFiles] = useState<string[]>(() => (replyKey && getDraftFiles?.(replyKey).map(ref => ref.path)) || [])
  const [shownKey, setShownKey] = useState(replyKey)
  if (shownKey !== replyKey) {
    // The same box, another project: its own words, never the ones of the project before
    setShownKey(replyKey)
    showText((replyKey && getDraft?.(replyKey)) || '')
    showFiles((replyKey && getDraftFiles?.(replyKey).map(ref => ref.path)) || [])
  }
  const setText = (value: string) => {
    showText(value)
    if (replyKey) keepDraft?.(replyKey, value)
  }
  // The files are kept with the words: both are there again after another page, another project and a reload
  const filesRef = useRef(files)
  filesRef.current = files
  const setFiles = (change: (current: string[]) => string[]) => {
    filesRef.current = change(filesRef.current)
    showFiles(filesRef.current)
    if (replyKey) keepDraftFiles?.(replyKey, filesRef.current.map(draftFile))
  }
  const addFiles = (paths: string[]) => setFiles(current => [...current, ...paths.filter(p => !current.includes(p))])
  /** Which project's box is on the screen: a large file arrives minutes after it was chosen, and goes to the box it was chosen for. */
  const shownBox = useRef<string | null | undefined>(null)
  useLayoutEffect(() => {
    shownBox.current = replyKey
    return () => { shownBox.current = null }
  }, [replyKey])
  const addFilesTo = useRef<(key: string | undefined, paths: string[]) => void>(() => {})
  useEffect(() => {
    addFilesTo.current = (key, paths) => {
      if (paths.length === 0) return
      if (shownBox.current === key) addFiles(paths)
      else if (key) window.dispatchEvent(new CustomEvent('craft:attach-to-chat', { detail: { sessionId: key, attachments: paths.map(draftFile) } }))
    }
  })
  // After a reload the drafts come a moment after the screen
  useEffect(() => {
    const loaded = () => {
      showText(current => current || (replyKey && getDraft?.(replyKey)) || '')
      showFiles(current => (current.length > 0 || !replyKey ? current : getDraftFiles?.(replyKey).map(ref => ref.path) ?? current))
    }
    window.addEventListener(DRAFTS_LOADED_EVENT, loaded)
    return () => window.removeEventListener(DRAFTS_LOADED_EVENT, loaded)
  }, [getDraft, getDraftFiles, replyKey])
  const [commandIndex, setCommandIndex] = useState(0)
  const [commandsDismissed, setCommandsDismissed] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const { sends, typed, spellCheck } = useMessageBox()
  const [replyDrafts, setReplyDrafts] = useAtom(replyDraftsAtom)
  const replyTo = replyKey ? replyDrafts[replyKey] : undefined
  const cancelReply = () => {
    if (replyKey) setReplyDrafts(drafts => withReplyDraft(drafts, replyKey, null))
  }
  // The Browser panel's "Send to chat": its words after what is typed already, its picture saved in the project first
  const onInserts = useRef<ComposerInserts | null>(null)
  useEffect(() => {
    onInserts.current = {
      onText: inserted => {
        setText(withInserted(text, inserted))
        inputRef.current?.focus()
      },
      onFiles: attachments => { void attachContents(attachments.flatMap(a => (a.base64 ? [{ name: a.name, base64: a.base64 }] : []))) },
    }
  })
  useEffect(() => {
    const insertsFor = [browserDockId, coordinatorSessionId]
    return listenForInserts(window, insertsFor, {
      onText: inserted => onInserts.current?.onText(inserted),
      onFiles: attachments => onInserts.current?.onFiles(attachments),
    })
  }, [browserDockId, coordinatorSessionId])
  // A new reply puts the caret in the box, ready for the answer
  useEffect(() => {
    if (replyTo) inputRef.current?.focus()
  }, [replyTo])
  // `@` mentions files and folders of a trusted folder only (the coordinator cannot read others).
  const basePath = folder && folderTrusted ? folder : undefined
  // The specs of the project's repository (CWK-1), as in every chat
  const coworkSpecs = useCoworkSpecs(workspaceId, coordinatorSessionId, folder, folderTrusted)
  const mention = useInlineMention({ inputRef, skills: NO_SKILLS, sources: NO_SOURCES, basePath, onSelect: () => {}, workspaceId, findSpecs: coworkSpecs.find })
  const { invocations } = useSlashMenuSources(workspaceId, basePath, folderTrusted ?? undefined)
  const commands = commandsDismissed ? null : projectChatMenu(text, invocations, { sideQuestions: !!onSideQuestion, commands: !!onCommand })
  const commandsOpen = !!commands && commands.length > 0
  // Arrow keys keep the chosen row in view (the list scrolls past its first rows)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (commandsOpen) menuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [commandIndex, commandsOpen])
  // A built-in's words in the menu (literal keys keep the translation check effective)
  const describe = (item: ProjectChatMenuItem): { hint?: string; description?: string } => {
    if (item.kind === 'file') return { hint: item.invocation.argumentHint, description: item.invocation.description }
    const texts = PROJECT_COMMAND_TEXT[item.command.name]
    return { hint: texts.hint ? t(texts.hint) : undefined, description: t(texts.description) }
  }

  const change = (value: string, cursor: number) => {
    setText(value)
    setCommandIndex(0)
    if (!value.startsWith('/')) setCommandsDismissed(false)
    mention.handleInputChange(value, cursor)
  }
  // Where the caret goes once the text a pick wrote is in the box. Placed as the box updates, not on a
  // timer: Chromium reads keys before timers, so a key typed at once would land before a late caret.
  const caretRequest = useRef<number | null>(null)
  const [caretRequests, setCaretRequests] = useState(0)
  useLayoutEffect(() => {
    const position = caretRequest.current
    if (position === null) return
    caretRequest.current = null
    inputRef.current?.focus()
    inputRef.current?.setSelectionRange(position, position)
  }, [text, caretRequests])
  const placeCaret = (position: number) => {
    caretRequest.current = position
    setCaretRequests(n => n + 1)
  }
  const pickCommand = (item: ProjectChatMenuItem) => {
    // One that takes no words runs at once, as Claude's menu does; the others wait for them.
    if (item.kind === 'project' && item.command.takes === 'none') {
      setText('')
      setCommandsDismissed(false)
      onCommand?.({ command: item.command, args: '' })
      return
    }
    const value = `/${item.name} `
    setText(value)
    setCommandsDismissed(true)
    placeCaret(value.length)
  }
  const pickMention = (item: MentionItem) => {
    const { value, cursorPosition } = mention.handleSelect(item)
    setText(value)
    placeCaret(cursorPosition)
  }
  const attach = async () => {
    try {
      addFilesTo.current(replyKey, await window.electronAPI.openFileDialog())
    } catch (err) {
      toast.error(t('threads.chat.attachFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  /** Files without a path of their own are saved in the project, so the coordinator can read them. */
  const attachContents = async (contents: ReadonlyArray<{ name: string; base64: string }>) => {
    for (const { name, base64 } of contents) {
      try {
        addFilesTo.current(replyKey, [await window.electronAPI.threads.savePastedFile(workspaceId, projectSlug, name, base64)])
      } catch (err) {
        toast.error(t('threads.chat.attachFailed'), { description: err instanceof Error ? err.message : String(err) })
      }
    }
  }
  // A pasted or dropped file is attached, as in a chat: one copied in the file manager by its own path, a
  // screenshot (no path) saved in the project first. Text pastes go in as usual.
  const takeFiles = async (given: readonly File[]) => {
    let image = 1
    for (const file of given) {
      try {
        const path = await pathOf(file, () => `pasted-image-${image++}.${file.type.split('/')[1] || 'png'}`)
        // each one when it is there: the next may take minutes
        if (path) addFilesTo.current(replyKey, [path])
      } catch (err) {
        toast.error(t('threads.chat.attachFailed'), { description: err instanceof Error ? err.message : String(err) })
      }
    }
  }
  const pathOf = async (file: File, pictureName: () => string): Promise<string | null> => {
    const own = window.electronAPI.getFilePath(file)
    if (own) return own
    // one that is too large for a message goes in parts, and a notice says how far it is
    if (file.size > maxAttachmentBytes(DEFAULT_MAX_MESSAGE_BYTES)) {
      const path = await window.electronAPI.uploadLargeFile?.(file)
      if (path !== undefined) return path
    }
    const generic = !file.name || file.name === 'image.png' || file.name === 'image.jpg' || file.name === 'blob'
    return window.electronAPI.threads.savePastedFile(workspaceId, projectSlug, generic ? pictureName() : file.name, await readAsBase64(file))
  }
  const pasteFiles = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = copiedFiles(event.clipboardData)
    if (pasted.length === 0 || locked) return
    event.preventDefault()
    void takeFiles(pasted)
  }
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const dragFiles = {
    onDragOver: (event: React.DragEvent) => {
      if (locked || !event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      setIsDraggingOver(true)
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDraggingOver(false)
    },
    onDrop: (event: React.DragEvent) => {
      setIsDraggingOver(false)
      if (locked || !event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      void takeFiles([...event.dataTransfer.files])
    },
  }
  // A refused send: back into its own workstream's box, whichever is on the screen by then
  type PutBack = (key: string | undefined, message: string, sent: string[], reply: typeof replyTo) => void
  const putBack = useRef<PutBack>(() => {})
  useEffect(() => {
    putBack.current = (key, message, sent, reply) => {
      const before = (typed: string) => (message && typed.trim() ? `${message}\n\n${typed}` : message || typed)
      if (reply && key) setReplyDrafts(drafts => (drafts[key] ? drafts : withReplyDraft(drafts, key, reply)))
      if (key !== replyKey) {
        if (key) keepDraft?.(key, before(getDraft?.(key) ?? ''))
        addFilesTo.current(key, sent)
        return
      }
      // At once: a key typed before React got to it would otherwise write its own text over the message
      flushSync(() => {
        setText(before(inputRef.current?.value ?? text))
        setFiles(current => [...sent, ...current.filter(file => !sent.includes(file))])
      })
    }
  })
  // CTL-13: a rule for messages asks first. The words are back in the box, and the answer sends what stands there
  const [askedBy, setAskedBy] = useState<ReturnType<typeof askedByRules>>(null)
  const send = async (said?: AboutRules) => {
    const message = withoutEmptyFormLines(text).trim()
    if (!message && files.length === 0) return
    // THR-09: a side question goes to the side pane; the attached files stay with the draft.
    const question = parseBtwQuestion(message)
    if (question !== undefined && onSideQuestion) {
      onSideQuestion(question)
      setText('')
      setCommandsDismissed(false)
      return
    }
    // The chat's own commands run here; `/batch` (with what to do) goes to the coordinator, and
    // `/goal <condition>` to the server, which starts a thread that works until it is met.
    const parsed = onCommand ? parseProjectCommand(message) : undefined
    if (parsed && parsed.command.name !== 'btw') {
      if (parsed.command.takes === 'required' && !parsed.args) {
        toast.info(t('threads.commands.needsWords', { name: parsed.command.name }), { description: t(PROJECT_COMMAND_TEXT[parsed.command.name].description) })
        return
      }
      if (!projectCommandSends(parsed)) {
        onCommand!(parsed)
        setText('')
        setCommandsDismissed(false)
        return
      }
    }
    // The box is empty at once, so what is typed next is the next message and not a part of this one. A refused
    // send puts the words, the files and the reply back, before what was typed meanwhile.
    const sentFiles = files
    const reply = replyTo
    setText('')
    setFiles(() => [])
    setCommandsDismissed(false)
    if (reply) cancelReply()
    setAskedBy(null)
    try {
      await window.electronAPI.threads.sendMessage(workspaceId, projectSlug, message, sentFiles, reply, said)
      onSent?.()
    } catch (err) {
      putBack.current(replyKey, message, sentFiles, reply)
      const asked = askedByRules(err)
      if (asked) return setAskedBy(asked)
      // Turned off in the cloud (WEB-05): said as such; the text and files stay in the box either way. A viewer's
      // send refused by the runner: the web host already said so (cloud.workspace.viewOnlyRefused)
      if (isForbiddenRole(err)) return
      if (isFeatureDisabled(err)) toast.error(t(FEATURE_DISABLED_KEY))
      else toast.error(t('threads.chat.sendFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return
    if (mention.isOpen) {
      const showing = mention.sections.some(s => s.items.length > 0) || mention.isSearching
      // The mention menu handles these keys itself.
      if (showing && ['Enter', 'Tab', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        mention.close()
        return
      }
    }
    if (commandsOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setCommandIndex(i => (i + step + commands.length) % commands.length)
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        const picked = commands[Math.min(commandIndex, commands.length - 1)]!
        // `/goal` typed whole runs as it is (shows the goal); Tab still completes it for words
        if (event.key === 'Enter' && picked.kind === 'project' && picked.command.takes === 'optional' && text.slice(1).toLowerCase() === picked.name) {
          void send()
          return
        }
        pickCommand(picked)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setCommandsDismissed(true)
        return
      }
    }
    // Esc takes a reply away first, as in the chat's box
    if (event.key === 'Escape' && replyTo) {
      event.preventDefault()
      event.stopPropagation()
      cancelReply()
      return
    }
    // As in a chat: Esc twice stops the reply (menus above took it first).
    if (event.key === 'Escape' && working && onStop) {
      event.preventDefault()
      // The app's own Esc stops the chat open in the session view: not this one.
      event.stopPropagation()
      if (handleEscapePress()) onStop()
      return
    }
    if (sends(event)) {
      event.preventDefault()
      void send()
    }
  }

  if (!mayWrite) return <NoStartRight unsent={text} />
  return (
    <form
      ref={formRef}
      className="relative space-y-1.5"
      onSubmit={(event) => { event.preventDefault(); void send() }}
      {...dragFiles}
      data-testid="project-chat-composer"
      data-print-hide=""
    >
      {commandsOpen && (
        <div ref={menuRef} className={cn(INLINE_MENU_SURFACE, 'absolute bottom-full left-0 z-dropdown mb-1 w-[26rem] max-w-full')} role="listbox" aria-label={t('threads.chat.commands')} data-testid="project-chat-commands">
          <div className={cn(INLINE_MENU_SECTION_LABEL, 'px-3')}>{t('threads.chat.commands')}</div>
          <div className={cn(INLINE_MENU_LIST, 'pt-0')}>
            {commands.map((command, index) => {
              const { hint, description } = describe(command)
              return (
                <div
                  key={`${command.kind}:${command.name}`}
                  role="option"
                  aria-selected={index === commandIndex}
                  className={cn(INLINE_MENU_ITEM, 'h-auto py-1.5', index === commandIndex && INLINE_MENU_ITEM_SELECTED)}
                  // A move, not an enter: a menu opening under a resting pointer keeps the first row
                  onMouseMove={() => { if (commandIndex !== index) setCommandIndex(index) }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pickCommand(command)}
                  data-command={command.name}
                  data-command-kind={command.kind}
                >
                  {/* As the chat's menu: the name and its words, then what it does under them */}
                  <span className="flex min-w-0 flex-col">
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className="shrink-0 font-medium">/{command.name}</span>
                      {hint && <span className="min-w-0 truncate font-mono text-label-sm text-tertiary">{hint}</span>}
                    </span>
                    {description && <span className="min-w-0 truncate text-label-sm text-secondary">{description}</span>}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      )}
      <CoworkSpecsLine specs={coworkSpecs.specs} workspaceId={workspaceId} onSwitch={coworkSpecs.switchOn} className="mb-2" />
      {/* The chat's message box (shared ComposerCard): "+" · the message · Send in the card, the
          project's folder and the coordinator's profile and effort on the row under it. While the
          coordinator answers and the box is empty, Send is Stop. */}
      <ComposerCard
        className={cn(isDraggingOver && 'rounded-2xl ring-2 ring-focus')}
        leading={<ComposerAttachButton label={t('threads.chat.attachFiles')} onClick={() => void attach()} disabled={locked} testId="project-chat-attach" />}
        trailing={
          <SendButton
            isProcessing={!!working && !!onStop && !text.trim()}
            disabled={(!text.trim() && files.length === 0) || locked}
            onStop={() => onStop?.()}
            sendLabel={t('threads.chat.send')}
            stopLabel={t('threads.chat.stop')}
            stopTitle={t('threads.chat.stopHint')}
            sendTestId="project-chat-send"
            stopTestId="project-chat-stop"
          />
        }
        hint={isFirst && (
          <>
            <ChatPromptHint
              key={replyKey}
              text={text}
              isWanted={!locked && !working && !replyTo}
              files={files.length}
              box={formRef}
              onInsert={(value, caret) => { setText(value); placeCaret(caret) }}
              onFocusBox={() => inputRef.current?.focus()}
              className="px-1.5"
            />
            <OwnAsks workspaceId={workspaceId} isWanted={!locked && !working && !replyTo} className="px-1.5" />
          </>
        )}
        toolbarStart={leading}
        toolbarEnd={OwnUseSign ? <><OwnUseSign work="thread" isWorking={working || isThreadWorking} />{toolbar}</> : toolbar}
        toolbarOverlay={working && showEscapeOverlay && (
          // The chat's "Press Esc again to interrupt", over the row (ToolbarStatusSlot's look)
          <div className="absolute inset-0 z-10 flex items-center justify-center overflow-hidden rounded-b-xl bg-raised" data-testid="project-chat-escape-hint">
            <span aria-hidden="true" className="absolute inset-0 bg-info-tint" />
            <span className="relative flex items-center gap-1.5 text-label font-medium text-info">
              <Trans i18nKey="toolbar.escapeToInterrupt" components={{ kbd: <Kbd /> }} />
            </span>
          </div>
        )}
      >
        {/* A cloud workspace without an AI connection: the coordinator needs one (WEB-06) */}
        <NoConnectionNotice className="mx-1.5 mt-1.5" />
        {askedBy && (
          <div className="px-1.5 pt-1.5">
            <MessageRuleBeforeSend asked={askedBy} onAnswer={(said) => void send(said)} onCancel={() => { setAskedBy(null); inputRef.current?.focus() }} />
          </div>
        )}
        {replyTo && (
          <div className="px-1.5 pt-2.5">
            <ReplyComposerBar replyTo={replyTo} onCancel={cancelReply} />
          </div>
        )}
        {/* Attached files above the message, in the card, as the chat's attachments */}
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 px-1.5 pt-2.5" aria-label={t('threads.chat.attachedFiles')} data-testid="project-chat-files">
            {files.map(file => (
              <li key={file} className="flex max-w-60 items-center gap-1 rounded-md bg-fill-hover py-0.5 pr-0.5 pl-2 text-label-sm" title={file} data-file={file}>
                <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
                <span className="min-w-0 truncate">{attachedFileName(file)}</span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-5"
                  aria-label={t('threads.chat.removeFile', { name: attachedFileName(file) })}
                  onClick={() => setFiles(current => current.filter(f => f !== file))}
                >
                  <X className="size-3" aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <ComposerTextarea
          ref={inputRef}
          value={text}
          onChange={(event) => change(typed(event), event.target.selectionStart ?? event.target.value.length)}
          spellCheck={spellCheck}
          onKeyDown={onKeyDown}
          onPaste={pasteFiles}
          placeholder={runningElsewhere ? t('threads.windows.placeholder') : paused ? t('threads.pause.placeholder') : t('threads.chat.placeholder')}
          aria-label={t('threads.chat.placeholder')}
          disabled={locked}
          data-testid="project-chat-input"
        />
      </ComposerCard>
      <InlineMentionMenu
        open={mention.isOpen}
        onOpenChange={(open) => { if (!open) mention.close() }}
        sections={mention.sections}
        onSelect={pickMention}
        filter={mention.filter}
        position={mention.position}
        workspaceId={workspaceId}
        maxWidth={coworkSpecs.find ? 360 : 280}
        isSearching={mention.isSearching}
        withSpecs={!!coworkSpecs.find}
      />
    </form>
  )
}
