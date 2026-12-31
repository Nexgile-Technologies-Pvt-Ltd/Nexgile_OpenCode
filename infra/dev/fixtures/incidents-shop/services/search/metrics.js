/** The numbers of this service, as Prometheus reads them. */
const counts = new Map()
export const NAME = 'search_requests_total'

export const count = (route) => counts.set(route, (counts.get(route) ?? 0) + 1)
export const text = () => [...counts].map(([route, n]) => `${NAME}{route="${route}"} ${n}`).join('\n')
