/**
 * A scrolling area with the app's one scrollbar: the system's own, thin (base.css sets it for every
 * element), as in the sidebar. It keeps the shape callers rely on: the frame (`data-slot="scroll-area"`,
 * sized by `className`) and the viewport in it that scrolls (`viewportRef`,
 * `data-slot="scroll-area-viewport"`). A `max-h-*` on the frame bounds the viewport too.
 */

import * as React from "react"
import { cn } from "@/lib/utils"

interface ScrollAreaProps extends React.ComponentProps<"div"> {
  /** Ref to the scrollable viewport element */
  viewportRef?: React.RefObject<HTMLDivElement>
  /**
   * Makes the viewport itself focusable (with this name), so the keyboard can scroll it when
   * nothing inside it takes focus (a read-only list).
   */
  focusableLabel?: string
}

function ScrollArea({
  className,
  children,
  viewportRef,
  focusableLabel,
  ...props
}: ScrollAreaProps) {
  return (
    <div
      data-slot="scroll-area"
      className={cn("relative overflow-hidden", className)}
      {...props}
    >
      <div
        ref={viewportRef}
        data-slot="scroll-area-viewport"
        {...(focusableLabel ? { tabIndex: 0, role: "region", "aria-label": focusableLabel } : {})}
        className="h-full max-h-[inherit] w-full overflow-x-hidden overflow-y-auto rounded-[inherit]"
      >
        {children}
      </div>
    </div>
  )
}

export { ScrollArea }
