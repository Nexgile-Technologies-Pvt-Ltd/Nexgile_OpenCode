import * as React from "react"
import { useTranslation } from "react-i18next"
import { ChevronRight, CircleAlert } from "lucide-react"
import { AnimatedCollapsibleContent } from "@/components/ui/collapsible"
import { readableError } from "@/lib/readable-error"
import { cn } from "@/lib/utils"

interface ErrorNoteProps {
  /** The error as it came (a provider's status and JSON, the agent server's log) */
  error: string
  /** A heading above the sentence (e.g. what failed) */
  title?: string
  className?: string
  "data-testid"?: string
}

/**
 * An error as a short card, in the chat's error look (ErrorMessage): the destructive tint and
 * hairline, an icon, the provider's own sentence (`readableError`), and the full text under
 * "Show technical details". Long unbroken text (JSON, URLs) wraps inside the card.
 */
export function ErrorNote({ error, title, className, "data-testid": testId }: ErrorNoteProps) {
  const { t } = useTranslation()
  const { summary, details } = readableError(error)
  const [open, setOpen] = React.useState(false)
  return (
    <div
      className={cn("flex min-w-0 gap-2.5 rounded-lg bg-destructive-tint inset-ring inset-ring-[var(--destructive-border)] px-3 py-2.5", className)}
      data-testid={testId}
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0 flex-1">
        {title && <div className="text-label font-semibold text-destructive">{title}</div>}
        <p role="alert" className={cn("text-label leading-5 text-foreground wrap-anywhere", title && "mt-0.5")}>{summary}</p>
        {details && (
          <div className="mt-1.5">
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              className="-ml-1 inline-flex min-h-control-sm items-center gap-1 rounded-xs px-1 text-label-sm text-secondary hover:text-foreground"
            >
              <ChevronRight aria-hidden className={cn("size-3 transition-transform duration-micro", open && "rotate-90")} />
              <span>{open ? t("chat.hideTechnicalDetails") : t("chat.showTechnicalDetails")}</span>
            </button>
            <AnimatedCollapsibleContent isOpen={open} className="overflow-hidden">
              <div className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-sm bg-sunken px-2.5 py-2 font-mono text-mono-ui text-secondary wrap-anywhere select-text">
                {details}
              </div>
            </AnimatedCollapsibleContent>
          </div>
        )}
      </div>
    </div>
  )
}
