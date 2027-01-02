import * as React from "react"

import { useFieldSizingFallback } from "@/hooks/useFieldSizingFallback"
import { mergeRefs } from "@/lib/merge-refs"
import { cn } from "@/lib/utils"

/** Multi-line field: same material as Input (field-surface); grows with its content (also without `field-sizing`, WEB-12). */
const Textarea = React.forwardRef<HTMLTextAreaElement, React.ComponentProps<"textarea">>(function Textarea({ className, ...props }, ref) {
  const own = React.useRef<HTMLTextAreaElement | null>(null)
  useFieldSizingFallback(own, props.value === undefined ? undefined : String(props.value))
  const setRef = React.useMemo(() => mergeRefs(own, ref), [ref])
  return (
    <textarea
      ref={setRef}
      data-slot="textarea"
      // Arabic and Hebrew begin at the right
      dir="auto"
      className={cn(
        "field-surface flex field-sizing-content min-h-16 w-full rounded-md px-2.5 py-2 text-base md:text-label disabled:cursor-not-allowed",
        className
      )}
      {...props}
    />
  )
})

export { Textarea }
