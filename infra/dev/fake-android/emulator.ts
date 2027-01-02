/**
 * What the made-up emulator (MCH-8) serves: the service of the real one (gRPC over HTTP/2, as `lib/emulator_controller.proto` of the real one has it), and the
 * port that the bridge (`adb.ts`) asks. `emulator-program.ts` is the program around it; a test has both in its own process.
 */
import { createServer as createHttp2Server, type ServerHttp2Session, type ServerHttp2Stream } from 'node:http2'
import net, { type AddressInfo } from 'node:net'
import { encode, Message, type Fields } from '../../../apps/cloud-runner/src/phone/protobuf.ts'
import type { MadeUpPhone } from './phone.ts'

export interface ServedPhone {
  service: number
  bridge: number
  close: () => void
}

// -- The emulator's own service --------------------------------------------------------------

const framed = (fields: Fields): Buffer => {
  const body = encode(fields)
  const head = Buffer.alloc(5)
  head.writeUInt32BE(body.length, 1)
  return Buffer.concat([head, body])
}

/** As the real one: it fits into the size that was asked for, however the phone is held, and without one it is as large as the screen. */
function picture(phone: MadeUpPhone, asked: Message): Buffer {
  const { quarters, ...whole } = phone.picture()
  const part = Math.min(1, (asked.number(3) || whole.width) / whole.width, (asked.number(4) || whole.height) / whole.height)
  const [width, height] = [Math.floor(whole.width * part), Math.floor(whole.height * part)]
  const rgba = part === 1 ? whole.rgba : Buffer.alloc(width * height * 4)
  if (part < 1) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const from = (Math.floor(y / part) * whole.width + Math.floor(x / part)) * 4
        whole.rgba.copy(rgba, (y * width + x) * 4, from, from + 4)
      }
    }
  }
  return framed({ 1: { 1: 1, 2: { 1: quarters }, 3: width, 4: height }, 4: rgba, 5: phone.seq })
}

function answer(phone: MadeUpPhone, stream: ServerHttp2Stream, method: string, asked: Message): void {
  const end = (fields: Fields = {}): void => { stream.end(framed(fields)) }
  if (phone.isHanging) return
  switch (method) {
    case 'getScreenshot': stream.end(picture(phone, asked)); return
    case 'streamScreenshot': {
      let isWaiting = false
      const send = () => {
        if (stream.destroyed || isWaiting) return
        isWaiting = !stream.write(picture(phone, asked))
      }
      stream.on('drain', () => { isWaiting = false; send() })
      const off = phone.onChange(send)
      stream.on('close', off)
      send()
      return
    }
    case 'sendTouch': {
      const touch = asked.message(1)
      phone.touch(touch.number(1), touch.number(2), touch.number(4) > 0)
      return end()
    }
    case 'setClipboard': phone.setClipboard(asked.text(1)); return end()
    case 'setGps': phone.setPlace(asked.number(2), asked.number(3)); return end()
    case 'setPhysicalModel': {
      const data = asked.message(3).data(1)
      phone.hold(data.length >= 12 ? data.readFloatLE(8) : 0)
      return end()
    }
    // As one that the emulator does not have: the runner says that it was not answered
    default: stream.end()
  }
}

/** Port 0: any free one. */
export async function serveEmulator(phone: MadeUpPhone, ports: { service: number; bridge: number }, { isBooted = () => true, onDie = () => undefined }: { isBooted?: () => boolean; onDie?: () => void } = {}): Promise<ServedPhone> {
  const sessions = new Set<ServerHttp2Session>()
  const service = createHttp2Server({ settings: { initialWindowSize: 1 << 24 } })
  service.on('stream', (stream: ServerHttp2Stream, headers) => {
    const parts: Buffer[] = []
    stream.on('error', () => stream.destroy())
    stream.on('data', (chunk: Buffer) => parts.push(chunk))
    stream.on('end', () => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }))
      answer(phone, stream, String(headers[':path']).split('/').at(-1)!, new Message(Buffer.concat(parts).subarray(5)))
    })
  })
  service.on('session', (session) => {
    sessions.add(session)
    session.on('close', () => sessions.delete(session)).on('error', () => session.destroy())
  })
  // What `adb.ts` asks: one line of JSON, answered with one. Commands for the test's own hand begin with `made-up`
  const bridge = net.createServer((socket) => {
    let line = ''
    socket.on('error', () => socket.destroy())
    socket.setEncoding('utf8').on('data', (chunk: string) => {
      line += chunk
      if (!line.endsWith('\n')) return
      const { command, input, port } = JSON.parse(line) as { command?: string; input?: string; port?: number }
      line = ''
      if (port) return socket.end(`port ${port} of the made-up phone\n`)
      if (command === 'made-up hang') {
        phone.isHanging = true
        return socket.end('{"out":"","code":0}\n')
      }
      if (command === 'made-up die') return onDie()
      if (command === 'made-up place') return socket.end(`${JSON.stringify({ out: JSON.stringify(phone.placeNow), code: 0 })}\n`)
      if (phone.isHanging) return
      const answer = isBooted() || !command?.startsWith('getprop') ? phone.shell(command ?? '', Buffer.from(input ?? '', 'base64')) : { out: '\n', code: 0 }
      setTimeout(() => socket.end(`${JSON.stringify(answer)}\n`), phone.slowMs)
    })
  })
  const listening = (server: net.Server, port: number): Promise<number> => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port))
  })
  return {
    service: await listening(service, ports.service), bridge: await listening(bridge, ports.bridge),
    close: () => {
      service.close()
      bridge.close()
      for (const session of sessions) session.destroy()
    },
  }
}
