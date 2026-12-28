# The sealed box: what can go wrong, what holds it, what is left

This page belongs to the [sealed box](../agents/sealed-box.md), in which programs of agents and of workflows run. The [threat model of the Runtime](agents-threat-model.md) has the rest of the product. Read on 28 December 2026 against `packages/agent-runtime/src/box` and `infra/agent-runtime/box`.

**What is protected:** the machine that the boxes run on, the network of the company, the Runtime with its database and its secrets, other boxes, and the data of the case that a program works with.

**Who attacks:** a program. It may have been written by a model that read an order hidden in a letter, by a person of the company who means harm, or by nobody with a bad intention, with a loop that never ends. We assume that it knows all of this page and the source.

**Where the lines are:**

```
the Runtime  --(HTTP with a key)-->  the box service  --(Docker or cluster)-->  one box for one call
 cases, rules, record                 no database, no cases                      the program and its files
```

The Runtime decides whether a program may run at all, and writes down that it did. The service makes the box and counts. Nothing in the box decides anything.

## What can go wrong and what holds it

| What a program tries | What holds it | Shown by |
| --- | --- | --- |
| Send data of the case out, or call home | The box has no network: in Docker none at all (`NetworkMode: none`), in a cluster the network rule of the chart and no name service. Sites that a call names go through a pipe to the service, which looks at the name, the port and the address behind the name each time. Names that are not on the list are not even asked for, because a question to a name server can carry data | 17 attacks in `attacks.ts`, among them the internet over both versions, DNS, ICMP, raw packets, vsock and abstract sockets |
| Reach the company's systems from the inside | As above. An address in the company's network is refused also when an allowed name leads there, and the address that was looked at is the one that is called | the test of the named sites |
| Get the rights of the machine or the cloud | No address of the metadata service, no rights file of the cluster (`automountServiceAccountToken: false`), no socket of Docker, a user of its own without any capability, `no-new-privileges`, a file system that is only read | attacks on files and rights |
| Break the kernel of the machine | **gVisor:** the program speaks to a kernel of its own, written in a safe language, and that one speaks to the machine with few calls. **Container without rights:** a list of allowed kernel calls that is shorter than Docker's own: no new name spaces, no `bpf`, `io_uring`, `userfaultfd`, `ptrace`, keys or modules. Code of an agent never runs in this second way | attacks on rights, in both ways |
| See another call or another case | One box for one call. Its folder lies in memory and goes with it. Nothing is used twice, also not a warm box | the test that looks for files of the call before |
| Take everything: processors, memory, disk, processes | Limits of the kernel around each box, a clock outside of it, folders with a size, a limit for boxes at the same time, and a line with an end | 17 attacks on limits |
| Fill the log or the record | Output and files are counted by the service, and the box ends at the limit. What a program prints is in no log | attacks on limits |
| Lie about its end | Whatever comes out of a box counts as written by the program. Each length is looked at before anything is kept, each name of a file is looked at, and a word that no box says ends the call as lost. The program that starts the others in the box cannot be read or written by them, but nothing relies on it | tests of the keeper, attack on the first program |
| Trick the Runtime with a file that comes out | A name that leads out of the folder, a link, a pipe or a device never comes out. The Runtime treats each file as text from outside | tests of names and files |
| Use the service without the Runtime | A key with at least 32 characters, compared in constant time. The service takes nothing else and gives no list of what ran. The key goes straight to the service, also when the company sends its requests through a proxy. In a cluster only the Runtime reaches its port | tests of the service, of the proxy and of the chart |
| Change the image | The image is named by its digest, signed, and has no shell, no package manager and no compiler. Each Python package is installed by the digest of its files | tests of the image |

**The walls are tried where they stand.** At each start and every day, our own program tries 20 of these ways from the inside, on this machine, before other code runs. One that is open turns all code off, and the service says which one it was.

**What the attacks have found so far.** Every pod gets a folder for memory that programs share, `/dev/shm`, with 64 MB beside its limits. It was open in a cluster and is closed now. No other of the ways was open, in none of the three places: a container without rights, gVisor in Docker, and gVisor in a cluster.

**What if the service itself is taken over?** Whoever controls it is an administrator of its machine, or can make pods in its name space. That is why it is a program of its own: it has no address of the database, no secret of a system, no case, and the Runtime believes it no more than a box. In a cluster its rights end at the name space of the boxes.

## What is left

- **A mistake in gVisor or in the kernel of the machine** can open the box. Keep both up to date. Run boxes on machines that do nothing else.
- **Without gVisor**, one mistake in the kernel of the machine is enough. That way is for code of your own people. `boxes state` says which way is in use.
- **Side channels.** Two boxes on one processor can learn something about each other by measuring time. We do not hold that. Who needs more gives the boxes a machine of their own, or runs one at a time (`most: 1`).
- **What a named site does with what it gets.** A program that may reach `prices.example.com` can send it everything that it has. Name only sites that may hear the data of the case.
- **The result can be wrong.** The box holds a program back. It does not check that the program calculates what somebody wanted. Rules, limits and approvals stand behind it, as behind every other step.
- **An administrator of the machine** sees what is in a box while it works.
- **The key between the Runtime and the service** opens the service. Over `http` it can be read in the network, so that is only for a closed one, and has to be asked for.
