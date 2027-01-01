/**
 * Check 46 (CLI-4): tries each token at the runner's door for SSH and ports, as platform-api opens it, and says what came back: `<name>=<the runner's word>-<what came>`.
 * `open`: the runner let it in. `ssh` or `app`: bytes of an SSH server or of an app came.
 *
 *   bun ssh-door.ts <ws address of the runner's port> <name>=<token> ...
 */
const [address, ...tries] = process.argv.slice(2)
if (!address) throw new Error('An address is needed')

async function attempt(token: string): Promise<string> {
  const ws = new WebSocket(`${address}/tunnel`, { headers: token ? { 'x-nexgile-tunnel-token': token } : {}, tls: { rejectUnauthorized: false } } as never)
  ws.binaryType = 'arraybuffer'
  let word = 'nothing'
  let heard = ''
  return new Promise((resolve) => {
    const done = () => resolve(`${word}-${/SSH-2\.0/.test(heard) ? 'ssh' : heard ? 'app' : 'none'}`)
    setTimeout(done, 8_000).unref()
    ws.onclose = done
    ws.onmessage = ({ data }) => {
      if (typeof data !== 'string') return void (heard += new TextDecoder().decode(data))
      const said = JSON.parse(data) as { t: string; why?: string }
      if (said.t === 'open') ws.send(new TextEncoder().encode('GET / HTTP/1.0\r\n\r\n'))
      if (said.t === 'open' || said.t === 'no') word = said.why ?? said.t
    }
  })
}

for (const one of tries) {
  const at = one.indexOf('=')
  console.log(`${one.slice(0, at)}=${await attempt(one.slice(at + 1))}`)
}
process.exit(0)
