import { useState } from "react"
import { useTranslation } from "react-i18next"
import { cn } from "@/lib/utils"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import { SessionStatusMenu } from "@/components/ui/session-status-menu"
import { getStateIcon, getStateIconStyle } from "@/config/session-status-config"
import { useSessionListContext } from "@/context/SessionListContext"
import type { SessionMeta } from "@/atoms/sessions"
import { getSessionStatus } from "@/utils/session"
import { useMayChangeChat } from '@/host'

interface SessionStatusIconProps {
  item: SessionMeta
}

export function SessionStatusIcon({ item }: SessionStatusIconProps) {
  const { t } = useTranslation()
  const ctx = useSessionListContext()
  const [open, setOpen] = useState(false)
  const status = getSessionStatus(item)
  const mayChange = useMayChangeChat()

  const handleSelect = (state: import("@/config/session-status-config").SessionStatusId) => {
    setOpen(false)
    ctx.onSessionStatusChange(item.id, state)
  }

  return (
    <Popover modal={true} open={open} onOpenChange={setOpen}>
      {/* A mouse shortcut inside the row's own button (a nested button is invalid and unreachable by
          keyboard): the same status choices are in the row's menu and context menu. */}
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          onClick={mayChange ? (e) => {
            e.stopPropagation()
            setOpen(o => !o)
          } : undefined}
          className={cn(
            // 16px glyph (spec §2.4) in a 24px button box (36px in the compact/touch shell), padded around
            // the glyph with a matching negative margin so the row's layout doesn't change
            "relative !size-6 -m-1 p-1 flex items-center justify-center rounded-full",
            "@max-mobile/shell:!size-9 @max-mobile/shell:-m-2.5 @max-mobile/shell:p-2.5",
            mayChange && "cursor-pointer before:absolute before:inset-0 before:rounded-full before:content-[''] hover:before:bg-fill-hover",
            "[&>svg]:w-full [&>svg]:h-full [&>img]:w-full [&>img]:h-full [&>span]:text-label",
          )}
          style={getStateIconStyle(status, ctx.sessionStatuses)}
          title={mayChange ? t("status.change") : undefined}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
        >
          {getStateIcon(status, ctx.sessionStatuses)}
        </span>
      </PopoverAnchor>
      <PopoverContent
        className="w-auto p-0 border-0 shadow-none bg-transparent"
        align="start"
        side="bottom"
        sideOffset={4}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      >
        <SessionStatusMenu
          activeState={status}
          onSelect={handleSelect}
          states={ctx.sessionStatuses}
          isArchived={item.isArchived}
          onArchive={ctx.onArchive ? () => { setOpen(false); ctx.onArchive!(item.id) } : undefined}
          onUnarchive={ctx.onUnarchive ? () => { setOpen(false); ctx.onUnarchive!(item.id) } : undefined}
        />
      </PopoverContent>
    </Popover>
  )
}
