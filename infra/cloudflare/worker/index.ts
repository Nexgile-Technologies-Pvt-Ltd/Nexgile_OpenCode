// The Worker's entry module. Cloudflare reads every export of an entry module as a handler and refuses to start a
// Worker that exports anything else (a constant, a function for tests), so this file exports the Worker of site.ts
// and nothing more.
import site from './site.ts'

export default site
