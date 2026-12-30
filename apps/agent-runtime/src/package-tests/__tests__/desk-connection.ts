/** The service desk of the ready projects, for the settings of a bench. The password stands in `DESK_PASSWORD`. */
import type { BenchWorld } from './bench-world.ts'

export const withDesk = ({ systems: { url, urls } }: BenchWorld) => (settings: string): string => {
  const desk = `    connections:\n      desk: { kind: servicenow, settings: { url: "${urls.servicely}", sign_in: { basic: { user: svc.agents } } }, secret: { env: DESK_PASSWORD }, test: { worlds: "${url}/_dev/worlds", system: servicely } }\n`
  return settings.replace('    connections:\n', desk)
}
