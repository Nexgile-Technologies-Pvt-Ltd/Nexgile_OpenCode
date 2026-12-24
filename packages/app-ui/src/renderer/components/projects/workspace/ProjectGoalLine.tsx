/**
 * The project's goal beside its name, at the top of the project's page, where its settings say it is
 * shown. The name keeps its room: a long goal is cut, and read whole in its tooltip. A phone's bar has
 * no room for it.
 */
export function ProjectGoalLine({ goal }: { goal: string | undefined }) {
  if (!goal) return null
  return (
    <span className="hidden min-w-0 shrink-[99] truncate text-label text-tertiary sm:inline" title={goal} data-testid="project-header-goal">
      {goal}
    </span>
  )
}
