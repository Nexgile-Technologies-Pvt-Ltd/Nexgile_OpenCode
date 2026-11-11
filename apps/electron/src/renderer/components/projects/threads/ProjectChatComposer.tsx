/**
 * THR-03: the project chat's message box. Enter sends, Shift+Enter starts a new line;
 * **Attach files** adds files to the message, `@` mentions a file or folder of the project's
 * folder, and `/` lists the project's command files (`/name args` runs one: the coordinator reads
 * its text with the message).
 */

import * as React from 'react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, FileText, Paperclip, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { InlineMentionMenu, useInlineMention, type MentionItem } from '@/components/ui/mention-menu'
import { INLINE_MENU_ITEM, INLINE_MENU_ITEM_SELECTED, INLINE_MENU_LIST, INLINE_MENU_SECTION_LABEL, INLINE_MENU_SURFACE } from '@/components/ui/inline-menu-styles'
import { useSlashMenuSources } from '@/hooks/useSlashMenuSources'
import { cn } from '@/lib/utils'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import { parseBtwQuestion } from '@nexgile/shared/threads/chat-edits'
import type { LoadedSkill, LoadedSource } from '../../../../shared/types'

const NO_SKILLS: LoadedSkill[] = []
const NO_SOURCES: LoadedSource[] = []

/** The last part of a path, for a file's chip. */
export function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

/**
 * The command files the `/` menu offers for what is typed: only while the message is `/` and the
 * start of a name (no space yet), the used ones whose name starts with it, then those containing it.
 */
export function commandMatches(text: string, commands: readonly SlashInvocation[]): SlashInvocation[] | null {
  const typed = /^\/([\w.-]*)$/.exec(text)
  if (!typed) return null
  const query = typed[1]!.toLowerCase()
  const usable = commands.filter(c => c.kind === 'file' && !c.commandFile?.unused)
  const starts = usable.filter(c => c.name.toLowerCase().startsWith(query))
  const contains = usable.filter(c => !starts.includes(c) && c.name.toLowerCase().includes(query))
  return [...starts, ...contains]
}

export function ProjectChatComposer({ workspaceId, projectSlug, folder, folderTrusted, onSideQuestion, paused, runningElsewhere }: {
  workspaceId: string
  projectSlug: string
  folder: string | null
  folderTrusted: boolean | null
  /** THR-09: `/btw <question>` is asked in the side pane (a bare `/btw` opens it); it never reaches the coordinator. */
  onSideQuestion?: (question: string) => void
  /** THR-24: the project is paused: the box takes no message until Resume. */
  paused?: boolean
  /** THR-23: another window runs the project: nothing typed here is sent until that window closes. */
  runningElsewhere?: boolean
}) {
  const { t } = useTranslation()
  const locked = !!paused || !!runningElsewhere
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
  const matched = commandsDismissed ? null : commandMatches(text, invocations)
  // THR-09: `/btw` is offered first while what is typed could be it.
  const btwTyped = !commandsDismissed && !!onSideQuestion && /^\/([\w.-]*)$/.exec(text)?.[1] !== undefined && 'btw'.startsWith(text.slice(1).toLowerCase())
  const commands = matched || btwTyped
    ? [
        ...(btwTyped ? [{ name: 'btw', kind: 'file', description: t('threads.side.command'), argumentHint: t('threads.side.commandHint') } as unknown as SlashInvocation] : []),
        ...(matched ?? []).filter(c => c.name !== 'btw'),
      ]
    : null
  const commandsOpen = !!commands && commands.length > 0

  const change = (value: string, cursor: number) => {
    setText(value)
    setCommandIndex(0)
    if (!value.startsWith('/')) setCommandsDismissed(false)
    mention.handleInputChange(value, cursor)
  }
  const placeCaret = (position: number) => {
    setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(position, position)
    }, 0)
  }
  const pickCommand = (command: SlashInvocation) => {
    const value = `/${command.name} `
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
        pickCommand(commands[Math.min(commandIndex, commands.length - 1)]!)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setCommandsDismissed(true)
        return
      }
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
        <div className={cn(INLINE_MENU_SURFACE, 'absolute bottom-full left-0 z-dropdown mb-1 w-80 max-w-full')} role="listbox" aria-label={t('threads.chat.commands')} data-testid="project-chat-commands">
          <div className={cn(INLINE_MENU_SECTION_LABEL, 'px-3')}>{t('threads.chat.commands')}</div>
          <div className={cn(INLINE_MENU_LIST, 'pt-0')}>
            {commands.map((command, index) => (
              <div
                key={command.name}
                role="option"
                aria-selected={index === commandIndex}
                className={cn(INLINE_MENU_ITEM, index === commandIndex && INLINE_MENU_ITEM_SELECTED)}
                onMouseEnter={() => setCommandIndex(index)}
                onMouseDown={(event) => { event.preventDefault(); pickCommand(command) }}
                data-command={command.name}
              >
                <span className="shrink-0 font-medium">/{command.name}</span>
                {command.argumentHint && <span className="shrink-0 text-tertiary">{command.argumentHint}</span>}
                {command.description && <span className="min-w-0 truncate text-secondary">{command.description}</span>}
              </div>
            ))}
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
      <div className="flex items-end gap-2">
        <Button type="button" size="icon" variant="ghost" onClick={() => void attach()} disabled={locked} aria-label={t('threads.chat.attachFiles')} title={t('threads.chat.attachFiles')} data-testid="project-chat-attach">
          <Paperclip className="size-4" aria-hidden="true" />
        </Button>
        <Textarea
          ref={inputRef}
          value={text}
          onChange={(event) => change(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onKeyDown={onKeyDown}
          placeholder={runningElsewhere ? t('threads.windows.placeholder') : paused ? t('threads.pause.placeholder') : t('threads.chat.placeholder')}
          aria-label={t('threads.chat.placeholder')}
          disabled={locked}
          rows={2}
          className="min-h-11 flex-1 resize-none"
          data-testid="project-chat-input"
        />
        <Button type="submit" size="icon" disabled={!text.trim() || sending || locked} aria-label={t('threads.chat.send')} title={t('threads.chat.send')} data-testid="project-chat-send">
          <ArrowUp className="size-4" aria-hidden="true" />
        </Button>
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
