/**
 * The one box of the first page: a person writes what they want to get done, and the button leads to the product that fits
 * the words (`suggest-product.ts`). Enter starts, Shift+Enter is a new line. Files and the repository it is about can be
 * given here already. All of it travels in the tab's memory only (`draft.ts`).
 */
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowRight, GitBranch } from 'lucide-react'
import { withoutEmptyFormLines } from '@/components/app-shell/input/PromptHintLine'
import { useTranslation } from 'react-i18next'
import { MAP_ASK_LIMITS } from '@nexgile/platform-client'
import { AttachButton, AttachedFiles } from '../cloud/agents/ChatFiles'
import { CodePicker } from '../cloud/agents/CodePicker'
import { putText, WebPromptHint } from '../cloud/agents/WebPromptHint'
import type { ChatRepository } from '../cloud/agents/repository-search'
import type { ChatFiles } from '../cloud/agents/use-chat-files'
import { pasteQuestion } from '../specs/markdown-paste'
import { START_TEXT_MAX, type HomeDraft } from './draft'
import { PRODUCTS } from './products'
import { startAsk, startProduct } from './start-product'
import { isAboutOldSystem, type HomeProduct } from './suggest-product'
import { UseSign } from '../budgets/OwnUse'

export function StartBox({ orgId, orgSlug, draft, files, code, onText, product, slim, asks = null }: {
  orgId: string
  orgSlug: string
  draft: HomeDraft
  onText(text: string): void
  files: ChatFiles
  /** Where the repository is chosen; null while there is none to choose and the person may not connect one. */
  code: { orgId: string; userId: string; mayConnect: boolean; onChoose(repository: ChatRepository | null): void } | null
  /** The product that fits; null while there is nothing to start with. */
  product: HomeProduct | null
  /** One line high, below the things that wait. */
  slim: boolean
  /** Ask of the company map (USE-10). `may`: this person can ask for a number. `now`: these words do, and go there. `only`: this person can start nothing else. Null: it is not to be had. */
  asks?: 'may' | 'now' | 'only' | null
}) {
  const { t } = useTranslation()
  const id = useId()
  const box = useRef<HTMLTextAreaElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const { text } = draft
  const isAsk = asks === 'only' || asks === 'now'
  const words = product && !isAsk ? PRODUCTS[product] : null
  const reason = isAsk ? text.trim() !== '' && 'web.home.ask.reason' : product === 'specs' && isAboutOldSystem(text) ? 'web.home.products.specs.reasonOldSystem' : words?.reason
  const [isCodeOpen, setCodeOpen] = useState(false)
  useLayoutEffect(() => {
    // the box is as high as its words, up to ten lines
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    area.style.height = `${area.scrollHeight}px`
  }, [text, slim])

  const start = () => {
    if (isAsk && text.trim() !== '') return startAsk(orgSlug, text)
    if (product === null) return box.current?.focus()
    startProduct(orgSlug, product, { ...draft, text: withoutEmptyFormLines(text) })
  }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    start()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    start()
  }
  return (
    <div className="home-start">
      <form ref={form} onSubmit={onSubmit} className="home-box" data-slim={slim || undefined} data-home-box="" {...(slim || asks === 'only' ? {} : files.drop)}>
        <label htmlFor={id} className="sr-only">{t(asks === 'only' ? 'web.home.ask.label' : 'web.home.box.label')}</label>
        <textarea
          ref={box} id={id} rows={1} enterKeyHint="send" value={text} maxLength={asks === 'only' ? MAP_ASK_LIMITS.questionChars : START_TEXT_MAX} dir="auto"
          placeholder={t(asks === 'only' ? 'web.home.ask.label' : slim ? 'web.home.box.next' : 'web.home.box.placeholder')}
          aria-describedby={`${id}-reason`}
          onChange={event => onText(event.target.value)} onKeyDown={onKeyDown} onPaste={pasteQuestion}
        />
        {!slim && <AttachedFiles files={files} />}
        <div className="home-box-foot">
          {!slim && asks !== 'only' && (
            <div className="home-box-tools">
              <AttachButton files={files} />
              {code && (
                <button type="button" className="chat-tool" data-on={draft.repository ? '' : undefined} aria-expanded={isCodeOpen} aria-controls={`${id}-code`} onClick={() => setCodeOpen(now => !now)} data-home-code="">
                  <GitBranch aria-hidden="true" className="size-4" />
                  <span>{draft.repository?.fullName ?? t('cloud.start.code.add')}</span>
                </button>
              )}
            </div>
          )}
          <p id={`${id}-reason`} role="status" data-home-reason={isAsk ? 'map' : product ?? ''}>{reason ? t(reason) : slim ? '' : t(asks ? 'web.home.ask.hint' : 'web.home.box.hint')}</p>
          <UseSign orgId={orgId} slug={orgSlug} works={[product === 'specs' || product === 'studio' ? product : 'chat']} className="home-sign" />
          <button type="submit" className="home-button" data-area={isAsk ? 'map' : product ?? 'agents'} data-home-start="">
            {t(isAsk ? 'web.home.ask.start' : words ? words.start : 'web.home.box.start')}
            <ArrowRight aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />
          </button>
        </div>
        {!slim && code && (
          <div id={`${id}-code`} className="home-box-code" hidden={!isCodeOpen}>
            {isCodeOpen && <CodePicker orgId={code.orgId} orgSlug={orgSlug} userId={code.userId} value={draft.repository ?? null} onChange={code.onChoose} mayConnect={code.mayConnect} />}
          </div>
        )}
      </form>
      {/* Only a task for Cowork has a hint; the other products ask what they need themselves */}
      <WebPromptHint orgId={orgId} text={text} isWanted={product === 'agents' && !isAsk} files={files.files.length} box={form}
        code={!slim && code && !draft.repository ? { kind: 'repository', choose: () => setCodeOpen(true) } : undefined}
        onInsert={(value, caret) => putText(box.current, caret, () => onText(value))}
        onFocusBox={() => box.current?.focus()} />
    </div>
  )
}
