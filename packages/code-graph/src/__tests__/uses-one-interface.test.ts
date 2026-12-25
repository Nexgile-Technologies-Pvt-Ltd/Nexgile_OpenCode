/**
 * What uses code behind an interface that many classes implement (`../host/uses.cjs`): the handlers of an event bus. Who
 * calls the interface may reach any of them; what another of them does, and who asks for that one, is no use of this one.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { UsesArguments, UsesOfThing } from '../index.ts'
import { ask, build, hasNode } from './helpers.ts'

const SHOP = {
  'Bus/IHandler.cs': `namespace Bus;

public interface IHandler<TMessage>
{
    Task Handle(TMessage message);
}
`,
  'Bus/Dispatcher.cs': `namespace Bus;

public class Dispatcher
{
    public async Task Deliver(IHandler<object> handler, object message)
    {
        await handler.Handle(message);
    }
}
`,
  'Stock/PaidHandler.cs': `using Bus;
namespace Stock;

public class PaidHandler : IHandler<Paid>
{
    private readonly Shelf _shelf;

    public async Task Handle(Paid message)
    {
        _shelf.TakeOff(message.Units);
    }
}
`,
  'Stock/Shelf.cs': `namespace Stock;

public class Shelf
{
    public int TakeOff(int units)
    {
        return units;
    }
}
`,
  'Mail/ShippedHandler.cs': `using Bus;
namespace Mail;

public class ShippedHandler : IHandler<Shipped>
{
    public async Task Handle(Shipped message)
    {
        Tell(message.Buyer);
    }

    private void Tell(string buyer) { }
}
`,
  'Mail/Resend.cs': `namespace Mail;

public class Resend
{
    private readonly ShippedHandler _handler;

    public async Task Again(Shipped message)
    {
        await _handler.Handle(message);
    }
}
`,
  'launch/Launcher.java': `package launch;

public class Launcher {
  private final int slots;

  public Launcher(int slots) {
    this.slots = slots;
  }

  public Launcher() {
    this(1);
  }

  public void start(String name) {}
}
`,
  'launch/Release.java': `package launch;

public class Release {
  void run() {
    Launcher launcher = new Launcher(2);
    launcher.start("orders");
  }
}
`,
}

describe.skipIf(!hasNode)('what uses one of the classes behind an interface', () => {
  let dir: string
  let root: string
  let store: string
  const uses = async (...questions: UsesArguments[]) => (await ask(store, root, questions.map(question => ['uses', { ...question }]))).map(text => JSON.parse(text) as UsesOfThing)
  const lines = (answer: UsesOfThing) => answer.rows.map(row => `${row.steps} ${row.how} ${row.name} ${row.file}:${row.line}${row.through ? ` through ${row.through}` : ''}`).sort()

  beforeAll(() => {
    dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'code-graph-interface-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    for (const [path, text] of Object.entries(SHOP)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), text)
    }
    expect(build({ root, store }).last.type).toBe('done')
  }, 60_000)
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('who calls the interface may reach it; another class behind the same interface and its callers do not use it', async () => {
    const [takeOff] = await uses({ symbol: 'TakeOff', steps: 5 })
    expect(lines(takeOff!)).toEqual([
      '1 calls Handle Stock/PaidHandler.cs:10',
      '2 calls Handle Bus/IHandler.cs:5 through Handle',
      '3 calls Deliver Bus/Dispatcher.cs:7 through Handle',
    ])
  }, 60_000)

  it('of the interface itself both classes are named, since a change of it changes them', async () => {
    const [handle] = await uses({ symbol: 'Bus.IHandler.Handle', steps: 1 })
    expect(lines(handle!)).toEqual(['1 calls Deliver Bus/Dispatcher.cs:7', '1 uses Handle Mail/ShippedHandler.cs:6', '1 uses Handle Stock/PaidHandler.cs:8'])
  }, 60_000)

  it('a class and its constructors are one thing, so nobody is asked which one is meant', async () => {
    const [launcher] = await uses({ symbol: 'Launcher', steps: 1 })
    expect({ matches: launcher!.matches, target: launcher!.target }).toMatchObject({ matches: [], target: { name: 'Launcher', what: 'class', file: 'launch/Launcher.java', line: 3 } })
    expect(launcher!.rows.map(row => `${row.name} ${row.file}`)).toContain('run launch/Release.java')
    // a link that somebody sent before, to the constructor's line
    const [linked] = await uses({ symbol: 'Launcher', match: 'launch/Launcher.java:6', steps: 1 })
    expect(linked!.target).toMatchObject({ what: 'class', line: 3 })
  }, 60_000)
})
