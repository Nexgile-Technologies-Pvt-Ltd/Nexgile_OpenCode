import { visible } from '../../ui/outside.ts'

/** The letter of an agent. Its name stands beside it. */
export const AgentTile = ({ title }: { title: string }) => (
  <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent-tint-strong text-label font-semibold text-accent uppercase">
    {visible([...title][0] ?? '')}
  </span>
)
