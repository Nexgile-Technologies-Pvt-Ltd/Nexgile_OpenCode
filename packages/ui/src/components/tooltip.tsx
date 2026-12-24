import * as React from "react"
import * as TooltipPrimitive from "@radix-ui/react-tooltip"
import { cn } from "../lib/utils"
import { useCollisionPadding, useFloatingInsets } from "./floating-insets"

/**
 * Tooltip timing (design spec §5): 500ms before the first tooltip, then instant for the next
 * 300ms so moving across a toolbar doesn't flash or wait. Mount once near the app root.
 */
function TooltipProvider({
  delayDuration = 500,
  skipDelayDuration = 300,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <TooltipPrimitive.Provider
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      disableHoverableContent
      {...props}
    />
  )
}

/** The tooltip's trigger element, and how many times it has opened, so its content can tell where it opens from */
const TriggerContext = React.createContext<{ trigger: React.MutableRefObject<HTMLElement | null>; opened: number } | null>(null)

function Tooltip({ onOpenChange, ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const trigger = React.useRef<HTMLElement | null>(null)
  const [opened, setOpened] = React.useState(0)
  const handleOpenChange = React.useCallback((open: boolean) => {
    if (open) setOpened(n => n + 1)
    onOpenChange?.(open)
  }, [onOpenChange])
  const value = React.useMemo(() => ({ trigger, opened }), [opened])
  return (
    <TriggerContext.Provider value={value}>
      <TooltipPrimitive.Root onOpenChange={handleOpenChange} {...props} />
    </TriggerContext.Provider>
  )
}

/**
 * Focus shows the tooltip to a person on the keyboard only. A menu or dialog that closes puts the focus back on
 * the button that opened it: after a click that would lay the button's name over what was just chosen, and it
 * stays there until the focus goes elsewhere.
 */
export function focusShowsTooltip(el: Pick<Element, "matches">): boolean {
  try {
    return el.matches(":focus-visible")
  } catch {
    return true
  }
}

const TooltipTrigger = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Trigger>
>(function TooltipTrigger({ onFocus, ...props }, ref) {
  const context = React.useContext(TriggerContext)
  const setRef = React.useCallback((el: HTMLButtonElement | null) => {
    if (context) context.trigger.current = el
    if (typeof ref === "function") ref(el)
    else if (ref) ref.current = el
  }, [context?.trigger, ref])
  const handleFocus = (e: React.FocusEvent<HTMLButtonElement>) => {
    onFocus?.(e)
    // Radix leaves a focus event alone that was prevented
    if (!focusShowsTooltip(e.currentTarget)) e.preventDefault()
  }
  return <TooltipPrimitive.Trigger ref={setRef} onFocus={handleFocus} {...props} />
})

/** Room between the edge of the area layers keep clear of and a tooltip opened under it */
const BELOW_INSET_GAP = 4

/**
 * Floating material; fades + scales in after the delay, instantly inside the skip window.
 * Keeps clear of the in-app browser's page beside the chat and of the window's title row
 * (FloatingInsetsProvider): a button in the title row has its tooltip open under the row, not
 * under the button, as the row's right end is under Windows' caption buttons.
 */
function TooltipContent({
  className,
  side,
  sideOffset = 6,
  collisionPadding,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  const top = useFloatingInsets()?.top ?? 0
  const context = React.useContext(TriggerContext)
  // Where the trigger is each time the tooltip opens
  const opened = context?.opened ?? 0
  const offset = React.useMemo(() => {
    const el = context?.trigger.current
    if (!top || !el || side === "left" || side === "right") return sideOffset
    const bottom = el.getBoundingClientRect().bottom
    return bottom > 0 && bottom <= top ? Math.max(sideOffset, top + BELOW_INSET_GAP - bottom) : sideOffset
  }, [opened, top, side, sideOffset, context?.trigger])
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        side={side}
        sideOffset={offset}
        collisionPadding={useCollisionPadding(collisionPadding)}
        className={cn(
          "motion-tooltip z-tooltip inline-flex max-w-xs items-center gap-2 overflow-hidden rounded-md px-2 py-1 wrap-anywhere",
          "bg-floating text-label-sm text-foreground shadow-elev-2",
          "origin-(--radix-tooltip-content-transform-origin)",
          className
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
