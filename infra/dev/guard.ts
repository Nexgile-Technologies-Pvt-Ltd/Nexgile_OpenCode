/**
 * The fakes of the local stack (fake GitHub, fake model) run only in development and test
 * (OPS-01 step 10): with NEXGILE_ENV set to staging or production they exit 1 at once.
 */
export function refuseOutsideDevelopment(name: string, env: Record<string, string | undefined> = process.env): void {
  const value = env.NEXGILE_ENV
  if (value === 'staging' || value === 'production') {
    console.error(`${name} is for development and test only: refusing to start with NEXGILE_ENV=${value}.`)
    process.exit(1)
  }
}
