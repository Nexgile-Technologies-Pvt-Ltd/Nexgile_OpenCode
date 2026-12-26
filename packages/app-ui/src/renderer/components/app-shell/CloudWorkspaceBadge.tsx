import { useTranslation } from "react-i18next"
import { Cloud } from "lucide-react"
import { cn } from "@/lib/utils"

/**
 * CloudWorkspaceBadge - marks a workspace that runs in Nexgile Cloud (HND-05, #470) in the workspace switchers. Its
 * visible word is read with the workspace's name; the title says what it means.
 */
export function CloudWorkspaceBadge({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <span
      data-testid="cloud-workspace-badge"
      title={t("workspace.cloud.badgeLabel")}
      className={cn(
        "inline-flex items-center gap-0.5 shrink-0 rounded-sm px-1 text-[0.625rem] leading-4 font-medium",
        "bg-foreground/5 text-muted-foreground",
        className,
      )}
    >
      <Cloud className="h-3 w-3" aria-hidden />
      {t("workspace.cloud.badge")}
    </span>
  )
}
