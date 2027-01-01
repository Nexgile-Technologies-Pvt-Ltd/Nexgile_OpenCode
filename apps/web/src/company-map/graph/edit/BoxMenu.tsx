/** What somebody can do with an entry of the graph, as a menu (GRF-2): at the mouse, and behind a button beside the open entry. */
import { Fragment, type ReactNode, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, ChevronDown, Link2, type LucideIcon, Merge, PencilLine, Scissors, SquarePen, Trash2 } from 'lucide-react'
import { COMPANY_MAP_KINDS, type CompanyMapKind } from '@nexgile/platform-client'
import { type GraphEntry, graphKey } from '@nexgile/agent-ontology/graph'
import { DropdownMenu, DropdownMenuTrigger, StyledDropdownMenuContent, StyledDropdownMenuItem, StyledDropdownMenuSeparator } from '@nexgile/ui/ui/styled-dropdown'
import { SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { KIND_ICON, nameOf } from '../words'
import { type Act, isEnd } from './editing'

const ICONS: Readonly<Record<Act, LucideIcon>> = { join: Merge, split: Scissors, name: PencilLine, change: SquarePen, link: Link2, out: Trash2 }
/** What people add most, and below a line the others. */
const FIRST_NEW: readonly CompanyMapKind[] = ['thing', 'number', 'word']
const KINDS: readonly CompanyMapKind[] = [...FIRST_NEW, ...COMPANY_MAP_KINDS.filter((kind) => !FIRST_NEW.includes(kind))]

/** `open`: the entry that is open beside the graph: what somebody has open and what they point at are the two that they mean. */
export function actsFor(entry: GraphEntry, open: GraphEntry | null): { act: Act; with?: GraphEntry }[] {
  const key = graphKey(entry)
  const other = open !== null && graphKey(open) !== key && isEnd(graphKey(open)) && !(entry.parts ?? []).includes(graphKey(open)) && !(open.parts ?? []).includes(key) ? open : null
  return [
    ...(isEnd(key) ? [{ act: 'join' as const, ...(other && { with: other }) }] : []),
    ...(entry.kind === 'thing' && (entry.parts?.length ?? 0) > 1 ? [{ act: 'split' as const }] : []),
    { act: 'name' }, { act: 'change' },
    ...(isEnd(key) ? [{ act: 'link' as const }] : []),
    { act: 'out' },
  ]
}

interface Chosen { run(): void }
/** What a menu does happens when it is gone: a dialog then gives the focus back to what was there before. */
function useAfterwards() {
  const chosen = useRef<Chosen | null>(null)
  return { choose: (run: () => void) => { chosen.current = { run } }, closed: () => { const next = chosen.current; chosen.current = null; if (next) setTimeout(next.run) } }
}

function Acts({ entry, open, onAct }: { entry: GraphEntry; open: GraphEntry | null; onAct(act: Act, other: GraphEntry | undefined): void }) {
  const { t } = useTranslation()
  return actsFor(entry, open).map(({ act, with: other }) => {
    const Icon = ICONS[act]
    return (
      <StyledDropdownMenuItem key={act} onSelect={() => onAct(act, other)} {...(act === 'out' && { variant: 'destructive' as const })} data-entry-act={act}>
        <Icon aria-hidden="true" />{act === 'join' && other ? t('companyMap.graph.edit.act.joinWith', { title: nameOf(other) }) : t(`companyMap.graph.edit.act.${act}`)}
      </StyledDropdownMenuItem>
    )
  })
}
function Kinds({ onNew }: { onNew(kind: CompanyMapKind): void }) {
  const { t } = useTranslation()
  return KINDS.map((kind, at) => {
    const Icon = kind === 'match' ? Box : KIND_ICON[kind]
    return (
      <Fragment key={kind}>
        {at === FIRST_NEW.length && <StyledDropdownMenuSeparator />}
        <StyledDropdownMenuItem onSelect={() => onNew(kind)} data-entry-new={kind}><Icon aria-hidden="true" />{t('companyMap.write.newOf', { kind: t(kind === 'match' ? 'studio.map.kind.match' : `companyMap.kind.${kind}`) })}</StyledDropdownMenuItem>
      </Fragment>
    )
  })
}

export interface MenuAtProps {
  at: { x: number; y: number }
  /** Null: nothing lies there, and something new can be put there. */
  entry: GraphEntry | null
  open: GraphEntry | null
  onAct(entry: GraphEntry, act: Act, other: GraphEntry | undefined): void
  onNew(kind: CompanyMapKind): void
  /** The focus goes back to where it was. */
  onClosed(): void
}
export function MenuAt({ at, entry, open, onAct, onNew, onClosed }: MenuAtProps) {
  const { t } = useTranslation()
  const { choose, closed } = useAfterwards()
  return (
    <DropdownMenu open onOpenChange={(isOpen) => { if (!isOpen) onClosed() }}>
      <DropdownMenuTrigger asChild><span aria-hidden="true" className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} /></DropdownMenuTrigger>
      <StyledDropdownMenuContent align="start" sideOffset={2} aria-label={entry ? t('companyMap.graph.edit.menuOf', { title: nameOf(entry) }) : t('companyMap.graph.edit.new')} onCloseAutoFocus={(event) => { event.preventDefault(); closed() }} data-map-menu={entry ? graphKey(entry) : ''}>
        {entry ? <Acts entry={entry} open={open} onAct={(act, other) => choose(() => onAct(entry, act, other))} /> : <Kinds onNew={(kind) => choose(() => onNew(kind))} />}
      </StyledDropdownMenuContent>
    </DropdownMenu>
  )
}

/** The same behind a button: for a finger, the keyboard, and whoever does not think of the right button. */
function Behind({ button, children }: { button: ReactNode; children(choose: (run: () => void) => void): ReactNode }) {
  const { choose, closed } = useAfterwards()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <StyledDropdownMenuContent align="end" onCloseAutoFocus={closed}>{children(choose)}</StyledDropdownMenuContent>
    </DropdownMenu>
  )
}
/** `isBack`: whoever was in what stood here comes back to the button, and is not lost at the top of the page. */
export function ActsButton({ entry, onAct, isBack }: { entry: GraphEntry; onAct(act: Act): void; isBack(): boolean }) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it comes
  useEffect(() => { if (isBack()) button.current?.focus() }, [])
  return (
    <Behind button={<button ref={button} type="button" className={`${SECONDARY_BUTTON_CLASS} gap-1.5`} data-entry-acts=""><SquarePen aria-hidden="true" className="size-4" />{t('companyMap.graph.edit.acts')}<ChevronDown aria-hidden="true" className="size-3.5" /></button>}>
      {(choose) => <Acts entry={entry} open={null} onAct={(act) => choose(() => onAct(act))} />}
    </Behind>
  )
}
export function NewButton({ className, children, onNew }: { className: string; children: ReactNode; onNew(kind: CompanyMapKind): void }) {
  return <Behind button={<button type="button" className={className} data-map-new="">{children}</button>}>{(choose) => <Kinds onNew={(kind) => choose(() => onNew(kind))} />}</Behind>
}
