/** Little signs above and below the line, for a file that has only letters: m² and H₂O. Where a letter has no little one, `10^(n+1)` and `x_(max)`. */
const SMALL = { up: signs('0123456789+-=()nix', '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣ'), down: signs('0123456789+-=()aeoxhklmnpstij', '₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜᵢⱼ') }
function signs(from: string, to: string): ReadonlyMap<string, string> {
  const small = [...to]
  return new Map([...from, '−'].map((sign, at) => [sign, small[at] ?? small[from.indexOf('-')]!]))
}

export function littleSigns(text: string, where: 'up' | 'down'): string {
  const all = [...text].map((sign) => SMALL[where].get(sign))
  if (all.every((sign) => sign !== undefined)) return all.join('')
  return `${where === 'up' ? '^' : '_'}${[...text].length === 1 ? text : `(${text})`}`
}
