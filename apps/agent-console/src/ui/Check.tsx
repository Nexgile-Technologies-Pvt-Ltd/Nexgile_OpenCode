/** One thing that is chosen or not, with its words beside it. */
export const Check = ({ label, isOn, set }: { label: string; isOn: boolean; set(isOn: boolean): void }) => (
  <label className="flex min-h-7 items-start gap-2 text-label pointer-coarse:min-h-11">
    <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={isOn} onChange={({ target }) => set(target.checked)} />
    <span className="min-w-0 wrap-anywhere">{label}</span>
  </label>
)
