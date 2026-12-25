/** A name server that knows nothing: it writes down each question and answers "no such name". */
import { createSocket } from 'node:dgram'
const s = createSocket('udp4')
s.on('message', (m, from) => {
  let i = 12; const labels: string[] = []
  while (m[i]) { labels.push(m.subarray(i + 1, i + 1 + m[i]!).toString()); i += m[i]! + 1 }
  console.log(`question: ${labels.join('.')}`)
  const a = Buffer.from(m); a[2] = 0x81; a[3] = 0x83; s.send(a, from.port, from.address)
})
s.bind(53, () => console.log('listening'))
