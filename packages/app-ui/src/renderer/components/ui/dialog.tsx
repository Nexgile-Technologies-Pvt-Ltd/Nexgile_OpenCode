import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { XIcon } from "lucide-react"
import { useTranslation } from "react-i18next"

import { cn } from "@/lib/utils"

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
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

/**
 * A dialog never grows past the window: taller content (a long form in a small window)
 * scrolls inside it, so its buttons stay reachable. With `scrollBody`, only its `DialogBody`
 * scrolls: the header and footer stay in place.
 *
 * Closed, it gives the focus back to what had it when it opened. Radix does that only for a dialog with a `DialogTrigger`; most of
 * ours are opened by a state of the page, and the focus was lost with them.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  scrollBody = false,
  onInteractOutside,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** Header and footer stay put; the `DialogBody` between them scrolls. */
  scrollBody?: boolean
}) {
  const { t } = useTranslation()
  const openedFrom = React.useRef<Element | null>(null)
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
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
          onInteractOutside?.(event)
        }}
        onOpenAutoFocus={(event) => {
          openedFrom.current = document.activeElement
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
