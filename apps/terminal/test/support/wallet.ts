/** A made-up KDE wallet on a real D-Bus: it answers as kwalletd does, and writes down what it was asked. */
import { Bus, type Message } from '../../src/engine/key-store/dbus'

export class MadeUpWallet {
  readonly entries = new Map<string, string>()
  readonly asked: string[] = []
  readonly openedBy: string[] = []
  isEnabled = true
  isOpen = true
  /** A person who presses Cancel in the wallet's window */
  isRefused = false

  private constructor(private readonly bus: Bus) {}

  static async start(address: string, version: '' | '5' | '6' = '5'): Promise<MadeUpWallet> {
    const bus = await Bus.open(address)
    const wallet = new MadeUpWallet(bus)
    bus.answer = (call) => wallet.answer(call)
    await bus.call({ to: 'org.freedesktop.DBus', path: '/org/freedesktop/DBus', interface: 'org.freedesktop.DBus', member: 'RequestName', signature: 'su', body: [`org.kde.kwalletd${version}`, 4] })
    return wallet
  }

  private answer({ member = '', body }: Message): { signature?: string; body?: (string | number | boolean)[] } {
    this.asked.push(member)
    const [, folder, key, value] = body as [number, string, string, string]
    const at = `${folder}/${key}`
    switch (member) {
      case 'isEnabled': return { signature: 'b', body: [this.isEnabled] }
      case 'isOpen': return { signature: 'b', body: [this.isOpen] }
      case 'networkWallet': return { signature: 's', body: ['kdewallet'] }
      case 'open': this.openedBy.push(String(body[2])); return { signature: 'i', body: [this.isRefused ? -1 : 7] }
      case 'hasFolder': return { signature: 'b', body: [[...this.entries.keys()].some((one) => one.startsWith(`${folder}/`))] }
      case 'createFolder': return { signature: 'b', body: [true] }
      case 'hasEntry': return { signature: 'b', body: [this.entries.has(at)] }
      case 'readPassword': return { signature: 's', body: [this.entries.get(at) ?? ''] }
      case 'writePassword': this.entries.set(at, value); return { signature: 'i', body: [0] }
      case 'close': return { signature: 'i', body: [0] }
      default: throw new Error(`No such call: ${member}`)
    }
  }

  stop(): void { this.bus.close() }
}
