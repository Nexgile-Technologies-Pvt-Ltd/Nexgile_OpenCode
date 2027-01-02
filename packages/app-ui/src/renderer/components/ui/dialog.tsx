import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"
import { guardTypedWords, TypedWords } from "@/lib/typed-words"
// Each of the two draws the other, and only when something is shown
import { confirmTypedWordsGo } from "./confirm-dialog"

/** How the dialog around closes: what its question before typed words go runs at **Discard**. */
const CloseContext = React.createContext<((open: boolean) => void) | undefined>(undefined)

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return (
    <CloseContext.Provider value={props.onOpenChange}>
      <DialogPrimitive.Root data-slot="dialog" {...props} />
    </CloseContext.Provider>
  )
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

// forwardRef: DialogPortal wraps each child in Radix Presence, which needs the node to run exit animations
const DialogOverlay = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    data-slot="dialog-overlay"
    className={cn("motion-scrim fixed inset-0 z-modal bg-scrim", className)}
    {...props}
  />
))
DialogOverlay.displayName = "DialogOverlay"

/** Asks before the typed words of the dialog go: `asksFirst` stops what would close it, and closes it at **Discard**. */
function useTypedWordsGuard() {
  const close = React.useContext(CloseContext)
  const closeRef = React.useRef(close)
  closeRef.current = close
  const content = React.useRef<HTMLDivElement | null>(null)
  const [words] = React.useState(() => new TypedWords())
  const asking = React.useRef<Promise<boolean> | null>(null)
  const ask = React.useCallback(() => {
    asking.current ??= confirmTypedWordsGo().finally(() => { asking.current = null })
    return asking.current
  }, [])
  const leaveRef = React.useRef<(() => void) | null>(null)
  const ref = React.useCallback((node: HTMLDivElement | null) => {
    leaveRef.current?.()
    leaveRef.current = null
    content.current = node
    if (!node) return
    node.addEventListener("beforeinput", words.note, true)
    const leave = guardTypedWords({ wouldBeLost: () => words.wouldBeLost(content.current), isAsking: () => asking.current !== null, ask })
    leaveRef.current = () => {
      node.removeEventListener("beforeinput", words.note, true)
      leave()
    }
  }, [words, ask])
  const asksFirst = React.useCallback((event: { preventDefault(): void; defaultPrevented?: boolean }) => {
    if (event.defaultPrevented || !closeRef.current || !words.wouldBeLost(content.current)) return
    event.preventDefault()
    // After the press: the button of the mouse takes the focus away from a question that is there already
    setTimeout(() => void ask().then(mayGo => { if (mayGo) closeRef.current?.(false) }), 0)
  }, [words, ask])
  return { ref, asksFirst }
}

/**
 * When the newest press of the mouse is the second one of a double click: when the first one was. A dialog closes at `pointerdown`, which does not
 * count (the clicks after it do, and are looked at in `@nexgile/ui/second-click`). 500 ms is the longest double click of the systems as they are delivered.
 */
let firstPressAt: number | null = null
let lastPress: PointerEvent | null = null
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (event) => {
    const isSecond = lastPress !== null && event.timeStamp - lastPress.timeStamp < 500 && Math.hypot(event.clientX - lastPress.clientX, event.clientY - lastPress.clientY) < 6
    firstPressAt = isSecond ? lastPress!.timeStamp : null
    lastPress = event
  }, true)
}

/**
 * A dialog never grows past the window: taller content (a long form in a small window)
 * scrolls inside it, so its buttons stay reachable. With `scrollBody`, only its `DialogBody`
 * scrolls: the header and footer stay in place.
 *
 * Closed, it gives the focus back to what had it when it opened. Radix does that only for a dialog with a `DialogTrigger`; most of
 * ours are opened by a state of the page, and the focus was lost with them.
 *
 * Words that were typed in it do not go with a key or a click that missed (`lib/typed-words.ts`): Escape, a press beside it
 * and its ✕ ask first. One that keeps its words itself says so with `data-keeps-itself`.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  scrollBody = false,
  onInteractOutside,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onEscapeKeyDown,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** Header and footer stay put; the `DialogBody` between them scrolls. */
  scrollBody?: boolean
}) {
  const { t } = useTranslation()
  const openedFrom = React.useRef<Element | null>(null)
  const openedAt = React.useRef(0)
  const { ref, asksFirst } = useTypedWordsGuard()
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        data-slot="dialog-content"
        className={cn(
          // Centred, except that its top never rises above --modal-clear-top (index.css: below the Windows
          // caption buttons): the Y shift is the smaller of half its height and what keeps the top there.
          // Tall dialogs then stop 1rem above the bottom. `--seen`: what the keyboard of an iPhone leaves of the window (@nexgile/ui/above-keyboard).
          "motion-dialog fixed top-[50%] left-[50%] z-modal w-full max-w-[calc(100%-2rem)] max-h-[calc(var(--seen,100dvh)-var(--modal-clear-top,1rem)-1rem)] translate-x-[-50%] translate-y-[max(-50%,calc(var(--modal-clear-top,1rem)-var(--seen,100dvh)/2))] gap-4 rounded-xl bg-floating p-5 text-foreground shadow-elev-3 outline-none sm:max-w-lg",
          scrollBody ? "flex flex-col overflow-hidden" : "grid grid-cols-[minmax(0,1fr)] overflow-y-auto",
          className
        )}
        {...props}
        onInteractOutside={(event) => {
          // A toast shown over the dialog (its ✕, its action) is not a click outside: the dialog stays open
          if ((event.target as Element | null)?.closest?.('[data-sonner-toaster]')) event.preventDefault()
          // The second press of a double click on what opened it means that, and not what lies beside the dialog by then
          if (event.type === "dismissableLayer.pointerDownOutside" && firstPressAt !== null && openedAt.current >= firstPressAt) event.preventDefault()
          onInteractOutside?.(event)
          // The focus that went elsewhere closes no dialog, so only a press is asked about
          if (event.type === "dismissableLayer.pointerDownOutside") asksFirst(event)
        }}
        onEscapeKeyDown={(event) => {
          onEscapeKeyDown?.(event)
          asksFirst(event)
        }}
        onOpenAutoFocus={(event) => {
          openedFrom.current = document.activeElement
          openedAt.current = performance.now()
          onOpenAutoFocus?.(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          // what closed it may have put the focus somewhere already
          const isLost = document.activeElement === null || document.activeElement === document.body
          if (!event.defaultPrevented && isLost && openedFrom.current instanceof HTMLElement && openedFrom.current.isConnected) openedFrom.current.focus()
        }}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            onClick={asksFirst}
            className="motion-press absolute top-3 right-3 inline-grid size-control place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground active:bg-fill-pressed disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">{t("common.close")}</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1 text-center sm:text-left", className)}
      {...props}
    />
  )
}

/** The part of a `scrollBody` dialog that scrolls, between hairlines under the header and over the footer. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("-mx-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto border-y border-separator px-5 py-4", className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-label-lg font-semibold wrap-anywhere", className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-label/5 text-secondary wrap-anywhere", className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
