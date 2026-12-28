/**
 * What stands around one connection: a page of its own, or a panel beside the list. Both say the same. In a panel the name stands in the head of the first
 * card, with what somebody can do with the connection as a whole, so a card asks here what its head is.
 */
import { type ComponentType, createContext, type ReactNode, useContext, useEffect, useRef } from 'react'
import { useConsole, useTexts } from '../../state/console.tsx'
import { KnownPart, Page, type PageProps } from '../../ui/Page.tsx'

export interface FrameProps extends Omit<PageProps, 'of' | 'actions'> {
  /** What it is, such as "Oracle". */
  about?: ReactNode
  actions?: ReactNode
  /** False: no card below takes the name into its head, so a panel says it itself. */
  hasCard: boolean
}

function OwnPage({ about, actions, hasCard: _, ...props }: FrameProps) {
  const { t } = useTexts()
  return <Page {...props} of={t('connections.title')} actions={<Beside {...{ about, actions }} />} />
}

const Beside = ({ about, actions }: Pick<FrameProps, 'about' | 'actions'>) => (
  <div className="flex flex-wrap items-center gap-2">
    {about && <span className="max-w-full rounded-2xl border bg-paper px-2.5 py-0.5 text-label wrap-anywhere">{about}</span>}
    {actions}
  </div>
)

interface Head extends Pick<FrameProps, 'title' | 'about' | 'actions'> {
  /** The first heading of this panel takes the keyboard. */
  isNew: { current: boolean }
}
const HeadOfPanel = createContext<Head | null>(null)

function Panel({ title, known, about, actions, hasCard, children }: FrameProps) {
  const isNew = useRef(true)
  const head = { title, about, actions, isNew }
  const isThere = hasCard && (known === undefined || (known.data !== undefined && !known.error))
  const content = isThere ? <HeadOfPanel.Provider value={head}>{children}</HeadOfPanel.Provider> : children
  return (
    <div className="min-w-0 space-y-4">
      {!isThere && (
        <div className="rounded-lg border bg-paper p-4">
          <PanelHead {...head} />
        </div>
      )}
      {known ? <KnownPart known={known} isSecond>{content}</KnownPart> : content}
    </div>
  )
}

function PanelHead({ title, about, actions, isNew, id }: Head & { id?: string }) {
  const { address } = useConsole()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    // the heading moves into the first card when the answer comes, and the keyboard goes along. Whoever is elsewhere by then stays there
    const [isFirst, on] = [isNew.current, document.activeElement]
    isNew.current = false
    if (address.hasMoved && (on === document.body || (isFirst && !on?.matches('select, input, textarea')))) heading.current?.focus()
  }, [address, isNew])
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 ref={heading} id={id} tabIndex={-1} className="min-w-0 text-title wrap-anywhere">
        {title}
      </h2>
      <Beside {...{ about, actions }} />
    </div>
  )
}

/** The head of the first card: what it is about, or in a panel the name of the connection. */
export function CardHead({ id, children }: { id: string; children: ReactNode }) {
  const head = useContext(HeadOfPanel)
  return head === null ? (
    <h2 id={id} className="text-title">
      {children}
    </h2>
  ) : (
    <PanelHead {...head} id={id} />
  )
}

const Around = createContext<ComponentType<FrameProps>>(OwnPage)
export const useFrame = (): ComponentType<FrameProps> => useContext(Around)
export const InPanel = ({ children }: { children: ReactNode }) => <Around.Provider value={Panel}>{children}</Around.Provider>
