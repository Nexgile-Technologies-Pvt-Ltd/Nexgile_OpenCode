/**
 * The machine of a hosted Runtime (trial/, hosted/) holds several programs that ask each other at 127.0.0.1, and its only way out is a proxy (`HTTPS_PROXY`, `HTTP_PROXY`). Bun sends every request to
 * the proxy that `NO_PROXY` does not name, also one to this machine itself, and the proxy rightly refuses it. So both names of this machine are added there, once, before the first request.
 */
const HERE = ['127.0.0.1', 'localhost']

export function askThisMachineDirectly(env: Record<string, string | undefined> = process.env): void {
  const known = (env.NO_PROXY || env.no_proxy || '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  env.NO_PROXY = env.no_proxy = [...new Set([...known, ...HERE])].join(',')
}
