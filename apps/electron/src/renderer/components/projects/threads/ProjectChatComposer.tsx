/**
 * THR-03: the project chat's message box. Enter sends, Shift+Enter starts a new line;
 * **Attach files** adds files to the message, `@` mentions a file or folder of the project's
 * folder, and `/` lists the project chat's own commands (`PROJECT_COMMANDS`: `/btw`, `/goal`,
 * `/batch`, `/context`, `/model`, … each runs in the app, only `/batch` reaches the coordinator),
 * then the project's command files (`/name args` runs one: the coordinator reads its text with the
 * message). While the coordinator answers, Send becomes **Stop** (the box empty)
 * and Esc twice stops it, as in a chat (the first says "Press Esc again"); the lower row has its
 * profile and effort.
 */

import * as React from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { ArrowUp, FileText, Plus, Square, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { useEscapeInterrupt } from '@/context/EscapeInterruptContext'
import { InlineMentionMenu, useInlineMention, type MentionItem } from '@/components/ui/mention-menu'
import { INLINE_MENU_ITEM, INLINE_MENU_ITEM_SELECTED, INLINE_MENU_LIST, INLINE_MENU_SECTION_LABEL, INLINE_MENU_SURFACE } from '@/components/ui/inline-menu-styles'
import { useSlashMenuSources } from '@/hooks/useSlashMenuSources'
import { cn } from '@/lib/utils'
import { parseBtwQuestion } from '@nexgile/shared/threads/chat-edits'
import { parseProjectCommand, projectCommandSends, type ParsedProjectCommand } from '@nexgile/shared/threads/project-commands'
import { PROJECT_COMMAND_TEXT, projectChatMenu, type ProjectChatMenuItem } from './project-chat-menu'
import type { LoadedSkill, LoadedSource } from '../../../../shared/types'

const NO_SKILLS: LoadedSkill[] = []

const NO_SOURCES: LoadedSource[] = []

/** The last part of a path, for a file's chip. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

/** A pasted file's contents as base64 (without the data URL's prefix). */
function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('The pasted file could not be read'))
    reader.readAsDataURL(file)
  })
}

export function ProjectChatComposer({ workspaceId, projectSlug, folder, folderTrusted, onSideQuestion, onCommand, paused, runningElsewhere, leading, toolbar, working, onStop }: {
  workspaceId: string
  projectSlug: string
  folder: string | null
  folderTrusted: boolean | null
  /** Chips in the box's lower row after +, as the chat's folder chip sits (the project's folder). */
  leading?: React.ReactNode
  /** Choices in the box's lower row, before Send (the coordinator's profile and effort). */
  toolbar?: React.ReactNode
  /** The coordinator is answering: Send becomes Stop while the box is empty, and Esc stops it, as in a chat. */
  working?: boolean
  onStop?: () => void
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
}) {
  const { t } = useTranslation()
  const locked = !!paused || !!runningElsewhere
  const { showEscapeOverlay, handleEscapePress } = useEscapeInterrupt()
  const [text, setText] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const [commandIndex, setCommandIndex] = useState(0)
  const [commandsDismissed, setCommandsDismissed] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  // `@` mentions files and folders of a trusted folder only (the coordinator cannot read others).
  const basePath = folder && folderTrusted ? folder : undefined
  const mention = useInlineMention({ inputRef, skills: NO_SKILLS, sources: NO_SOURCES, basePath, onSelect: () => {}, workspaceId })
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
      const picked = await window.electronAPI.openFileDialog()
      if (picked.length > 0) setFiles(current => [...current, ...picked.filter(p => !current.includes(p))])
    } catch (err) {
      toast.error(t('threads.chat.attachFailed'), { description: err instanceof Error ? err.message : String(err) })
    }
  }
  // A pasted file is attached, as in a chat: one copied in the file manager by its own path, a
  // screenshot (no path) saved in the project first. Text pastes go in as usual.
  const pasteFiles = async (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData?.files ?? [])
    if (pasted.length === 0 || locked) return
    event.preventDefault()
    let image = 1
    const paths: string[] = []
    for (const file of pasted) {
      try {
        const own = window.electronAPI.getFilePath(file)
        if (own) {
          paths.push(own)
          continue
        }
        const generic = !file.name || file.name === 'image.png' || file.name === 'image.jpg' || file.name === 'blob'
        const name = generic ? `pasted-image-${image++}.${file.type.split('/')[1] || 'png'}` : file.name
        paths.push(await window.electronAPI.threads.savePastedFile(workspaceId, projectSlug, name, await readAsBase64(file)))
      } catch (err) {
        toast.error(t('threads.chat.attachFailed'), { description: err instanceof Error ? err.message : String(err) })
      }
    }
    if (paths.length > 0) setFiles(current => [...current, ...paths.filter(p => !current.includes(p))])
  }
  const send = async () => {
    const message = text.trim()
    if (!message || sending) return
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
    setSending(true)
    try {
      await window.electronAPI.threads.sendMessage(workspaceId, projectSlug, message, files)
      setText('')
      setFiles([])
      setCommandsDismissed(false)
    } catch (err) {
      toast.error(t('threads.chat.sendFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSending(false)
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
    // As in a chat: Esc twice stops the reply (menus above took it first).
    if (event.key === 'Escape' && working && onStop) {
      event.preventDefault()
      // The app's own Esc stops the chat open in the session view: not this one.
      event.stopPropagation()
      if (handleEscapePress()) onStop()
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void send()
    }
  }

  return (
    <form
      className="relative space-y-1.5"
      onSubmit={(event) => { event.preventDefault(); void send() }}
      data-testid="project-chat-composer"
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
                  onMouseDown={(event) => { event.preventDefault(); pickCommand(command) }}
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
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('threads.chat.attachedFiles')} data-testid="project-chat-files">
          {files.map(file => (
            <li key={file} className="flex max-w-60 items-center gap-1 rounded-md bg-fill-hover py-0.5 pr-0.5 pl-2 text-label-sm" title={file} data-file={file}>
              <FileText className="size-3.5 shrink-0 text-secondary" aria-hidden="true" />
              <span className="min-w-0 truncate">{fileName(file)}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-5"
                aria-label={t('threads.chat.removeFile', { name: fileName(file) })}
                onClick={() => setFiles(current => current.filter(f => f !== file))}
              >
                <X className="size-3" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {/* One card like the chat composer's: the message, then attach · choices · Send on a row
          under it. Longer messages grow upward. */}
      <div className="rounded-2xl border border-subtle bg-raised shadow-elev-0 focus-within:ring-1 focus-within:ring-focus/55">
        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => change(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onKeyDown={onKeyDown}
          onPaste={(event) => void pasteFiles(event)}
          placeholder={runningElsewhere ? t('threads.windows.placeholder') : paused ? t('threads.pause.placeholder') : t('threads.chat.placeholder')}
          aria-label={t('threads.chat.placeholder')}
          disabled={locked}
          rows={1}
          className="field-sizing-content block max-h-48 min-h-11 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-label text-foreground outline-none placeholder:text-tertiary disabled:cursor-not-allowed disabled:text-disabled"
          data-testid="project-chat-input"
        />
        <div className="relative flex items-center gap-1 px-1.5 pb-1.5">
          {/* The chat's "Press Esc again to interrupt", over the row. */}
          {working && showEscapeOverlay && (
            <div className="absolute inset-0 z-10 flex items-center justify-center overflow-hidden rounded-b-2xl bg-raised" data-testid="project-chat-escape-hint">
              <span aria-hidden="true" className="absolute inset-0 bg-info-tint" />
              <span className="relative flex items-center gap-1.5 text-label font-medium text-info">
                <Trans i18nKey="toolbar.escapeToInterrupt" components={{ kbd: <Kbd /> }} />
              </span>
            </div>
          )}
          <Button type="button" size="icon" variant="ghost" className="shrink-0 rounded-full" onClick={() => void attach()} disabled={locked} aria-label={t('threads.chat.attachFiles')} title={t('threads.chat.attachFiles')} data-testid="project-chat-attach">
            <Plus className="size-4" aria-hidden="true" />
          </Button>
          {leading && <div className="flex min-w-0 items-center gap-0.5">{leading}</div>}
          <div className="ml-auto flex min-w-0 items-center gap-0.5">{toolbar}</div>
          {working && onStop && !text.trim() ? (
            <Button type="button" variant="secondary" size="icon" className="shrink-0 rounded-full" onClick={onStop} aria-label={t('threads.chat.stop')} title={t('threads.chat.stopHint')} data-testid="project-chat-stop">
              <Square className="size-3 fill-current" aria-hidden="true" />
            </Button>
          ) : (
            <Button type="submit" variant="primary" size="icon" className="shrink-0 rounded-full" disabled={!text.trim() || sending || locked} aria-label={t('threads.chat.send')} title={t('threads.chat.send')} data-testid="project-chat-send">
              <ArrowUp className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
      <InlineMentionMenu
        open={mention.isOpen}
        onOpenChange={(open) => { if (!open) mention.close() }}
        sections={mention.sections}
        onSelect={pickMention}
        filter={mention.filter}
        position={mention.position}
        workspaceId={workspaceId}
        maxWidth={280}
        isSearching={mention.isSearching}
      />
    </form>
  )
}
