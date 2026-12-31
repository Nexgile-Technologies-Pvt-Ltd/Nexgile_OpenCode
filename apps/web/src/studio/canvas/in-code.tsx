/**
 * The way from the picture to the text of a file (STU-6, "Show in code"). Only a page that shows the files as they are now offers it: in a
 * comparison of two versions, or in a draft of the assistant, a line of the file may be another one.
 */
import { createContext, useContext, type ReactNode } from 'react'
import { FileCode } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'

type HrefOfLine = (file: string, line?: number) => string
const InCodeContext = createContext<HrefOfLine | null>(null)
const RulesContext = createContext<string | null>(null)

/** `rules`: the step Rules of the project, where people approve what waits for them. */
export function InCode({ hrefOf, rules = null, children }: { hrefOf: HrefOfLine; rules?: string | null; children: ReactNode }) {
  return <InCodeContext.Provider value={hrefOf}><RulesContext.Provider value={rules}>{children}</RulesContext.Provider></InCodeContext.Provider>
}

export function ToRules() {
  const { t } = useTranslation()
  const rules = useContext(RulesContext)
  return rules && <ShellLink href={rules} className={`inline-flex min-h-9 shrink-0 items-center ${LINK}`} data-to-rules="">{t('studio.edit.thing.toMap')}</ShellLink>
}

/** Says where something is. With a way to the code, the words are the link to it. */
export function PlaceInCode({ file, line }: { file: string; line?: number }) {
  const { t } = useTranslation()
  const hrefOf = useContext(InCodeContext)
  const words = line === undefined ? file : t('studio.canvas.place', { file, line })
  return hrefOf ? <ShellLink href={hrefOf(file, line)} className="text-accent underline-offset-2 hover:underline" data-in-code={file}>{words}</ShellLink> : words
}

export function ShowInCode({ file, line, buttonClass }: { file: string; line: number; buttonClass?: string }) {
  const { t } = useTranslation()
  const hrefOf = useContext(InCodeContext)
  if (!hrefOf) return null
  return <ShellLink href={hrefOf(file, line)} aria-label={t('studio.canvas.showInCodeOf', { file, line })} className={buttonClass ?? `shrink-0 ${LINK}`} data-show-in-code={file}>
    {buttonClass && <FileCode aria-hidden="true" className="size-4 shrink-0" />}
    {t('studio.canvas.showInCode')}
  </ShellLink>
}
