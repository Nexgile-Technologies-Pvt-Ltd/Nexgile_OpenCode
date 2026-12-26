import { useTranslation } from "react-i18next"
import { Cloud, FolderPlus, FolderOpen } from "lucide-react"
import { cn } from "@/lib/utils"
import { AddWorkspaceContainer, AddWorkspaceStepHeader } from "./primitives"

interface AddWorkspaceStep_ChoiceProps {
  onCreateNew: () => void
  onOpenFolder: () => void
  /** HND-05: open a workspace that runs in Nexgile Cloud; the choice is left out when the host cannot */
  onOpenCloud?: () => void
}

interface ChoiceCardProps {
  icon: React.ReactNode
  title: string
  description: string
  onClick: () => void
  variant?: 'primary' | 'secondary'
  testId?: string
}

function ChoiceCard({ icon, title, description, onClick, variant = 'secondary', testId }: ChoiceCardProps) {
  return (
    <button
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "flex items-center gap-4 w-full p-4 rounded-lg text-left",
        "bg-background shadow-minimal",
        "transition-all duration-150",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
        variant === 'primary'
          ? "hover:bg-accent/5"
          : "hover:bg-foreground/5"
      )}
    >
      <div className={cn(
        "flex h-10 w-10 shrink-0 items-center justify-center rounded-lg",
        variant === 'primary'
          ? "bg-accent/10 text-accent"
          : "bg-foreground/5 text-foreground/70"
      )}>
        {icon}
      </div>
      <div className="min-w-0">
        <div className="font-medium text-[0.9375rem] text-foreground">{title}</div>
        <div className="text-[0.75rem] text-muted-foreground -mt-[1px]">{description}</div>
      </div>
    </button>
  )
}

/**
 * AddWorkspaceStep_Choice - Initial step to choose creation method
 *
 * Options:
 * 1. Create new workspace - Creates a fresh workspace folder
 * 2. Open folder as workspace - Use an existing folder
 * 3. Open a cloud workspace - A workspace that runs in Nexgile Cloud (HND-05), when the host offers it
 */
export function AddWorkspaceStep_Choice({
  onCreateNew,
  onOpenFolder,
  onOpenCloud,
}: AddWorkspaceStep_ChoiceProps) {
  const { t } = useTranslation()
  return (
    <AddWorkspaceContainer>
      <div className="mt-2" />
      <AddWorkspaceStepHeader
        title={t("workspace.addWorkspace")}
        description={t("workspace.addWorkspaceDesc")}
      />

      <div className="mt-8 w-full space-y-3">
        <ChoiceCard
          icon={<FolderPlus className="h-5 w-5" />}
          title={t("workspace.createNew")}
          description={t("workspace.createNewDesc")}
          onClick={onCreateNew}
          variant="primary"
        />

        <ChoiceCard
          icon={<FolderOpen className="h-5 w-5" />}
          title={t("workspace.openFolder")}
          description={t("workspace.openFolderDesc")}
          onClick={onOpenFolder}
        />

        {onOpenCloud && (
          <ChoiceCard
            icon={<Cloud className="h-5 w-5" />}
            title={t("workspace.cloud.choice")}
            description={t("workspace.cloud.choiceDesc")}
            onClick={onOpenCloud}
            testId="add-workspace-open-cloud"
          />
        )}
      </div>
    </AddWorkspaceContainer>
  )
}
