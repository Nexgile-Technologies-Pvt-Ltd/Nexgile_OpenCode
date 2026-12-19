const RATES: Record<string, number> = { DE: 0.19, FR: 0.2, GB: 0.2, US: 0 }

/** The tax rate of a country (two letters); an unknown one has none. */
export function taxRateOf(country: string): number {
  return RATES[country.toUpperCase()] ?? 0
}
