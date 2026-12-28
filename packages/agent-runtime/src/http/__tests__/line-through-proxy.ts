/** A program of its own for `line.test.ts`: it opens the network as the Runtime does at its start, and one line over it. What came back, or why nothing did. */
import { readFile } from 'node:fs/promises'
import { localSecrets } from '../../models/index.ts'
import { networkSettings, openNetwork } from '../index.ts'

const { network, address } = JSON.parse(await Bun.stdin.text()) as { network: unknown; address: string }
const secrets = localSecrets()
const { socket: open } = await openNetwork({ settings: networkSettings.parse(network), secret: (place) => secrets.read(place), readFile: (path) => readFile(path, 'utf8') })
const socket = open(address)
const said = await new Promise<string>((resolve) => {
  socket.onmessage = ({ data }) => (data === 'hello' ? socket.send('question') : resolve(String(data)))
  socket.onclose = () => resolve('nothing')
  setTimeout(() => resolve('too late'), 10_000).unref()
})
socket.close()
console.log(JSON.stringify(said))
process.exit(0)
