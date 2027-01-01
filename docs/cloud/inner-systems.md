# Let workspaces use systems in your own network

This page is for the person who runs your servers. A colleague asked you to let commands in the cloud workspaces of Nexgile use something
that only your own network reaches: a server for packages, an API, a database. You add it to the file of the relay, a small program that
runs in your network. It takes about 10 minutes when the relay is there already, and 30 minutes when it is not.

Read [Connect your own network](/guides/connect-relay) first when you have no relay yet. It says what the program is, how it is installed
and how it is paired. This page is only about systems for workspaces.

Nexgile has this behind a switch and turns it on for one organisation after the other. Without it your colleague does not see
**Systems in your network** under **Settings**, **Network access**.

## What goes through the relay

- **Only what your file names.** A command in a workspace reaches a system of the file by its name, and nothing else in your network: no
  other server, no other port, no address. Nexgile cannot change that, and neither can somebody who took over an account at Nexgile.
- **Only for whom it is open.** A system that you add is closed. An Owner or Admin of your organisation at Nexgile opens it, for all
  workspaces, for some, for those with a repository, or for those with a set of rules. When you give a system another
  address, name or port, it is closed again until somebody opened it.
- **The relay calls out.** It opens a line to Nexgile over HTTPS, port 443, for each connection. Your firewall needs no rule for anything
  that comes in from the internet.
- **The password stays with you.** When your file says what the relay signs in with, the relay does it. A workspace and Nexgile never have
  it, and the program in the workspace needs none.
- **The record.** Your Owners and Admins see at Nexgile who used which system from which workspace, when and how much. You see the same in
  the log of the relay. Neither says what was asked or answered.

## What you need

| What | Which one |
| --- | --- |
| The relay | Version 1.4 or later, paired with your organisation in Nexgile. |
| A web server or an API | With `https://` or `http://`. A certificate of your own certificate authority is fine, see `"certificates"` in the relay's guide. |
| PostgreSQL | A version that PostgreSQL still maintains, when the relay is to sign in. |
| Another database | One that uses one port, such as MySQL, SQL Server or Redis. The program in the workspace signs in itself. |

## 1. Write it into the relay's file

Add the system under `"systems"`, and its name under `"hosts"`, with its port where it is not the usual one:

```
{
  "server": "https://the-address-your-colleague-told-you",
  "hosts": ["packages.contoso.com", "api.contoso.com", "db.contoso.com:5432", "stock.contoso.com:3306"],
  "certificates": "company-ca.pem",
  "systems": [
    {
      "ref": "packages",
      "name": "Packages",
      "address": "https://packages.contoso.com",
      "signIn": { "token": { "file": "packages-token.txt" } }
    },
    {
      "ref": "orders-api",
      "address": "https://api.contoso.com/v2",
      "allow": [{ "path": "/v2/*", "methods": ["GET", "HEAD"] }]
    },
    {
      "ref": "orders-db",
      "address": "postgres://db.contoso.com:5432",
      "signIn": { "user": "nexgile_read", "password": { "file": "orders-db-password.txt" } }
    },
    { "ref": "stock-db", "address": "tcp://stock.contoso.com:3306", "connections": 10 }
  ]
}
```

| Line | What it says |
| --- | --- |
| `"ref"` | A short word for the system, with small letters, digits and `-`. Do not change it later: Nexgile would take it for another system. |
| `"name"` | What people see in Nexgile. Without it they see `"ref"`. |
| `"address"` | `https://` or `http://` for a web server or an API, `postgres://` for a PostgreSQL, `tcp://` with a port for any other database. Only what is below the path of a web address is let through. |
| `"names"` | Other names that programs use for the same system, such as one that a server for packages writes into its links. A database that you name by its IP address needs one. |
| `"allow"` | The paths and methods that are let through. `/v2/*` is everything below `/v2/`. Without this line every request below the address is. [What counts as one](#what-counts-as-a-path-and-a-method). |
| `"signIn"` | What the relay signs in with: `{ "user": …, "password": … }`, `{ "token": … }` for a header `Authorization: Bearer`, or `{ "header": "X-Api-Key", "value": … }`. A password, token or value is text, `{ "file": "name.txt" }` or `{ "env": "NAME" }`. It is read each time it is needed, so a new one works without a restart. |
| `"encryption"` | For a PostgreSQL that the relay signs in to. Without this line the way to it is encrypted with a certificate that the relay trusts. `"any"`: encrypted when the database can, and its certificate is not looked at. |
| `"connections"` | How many connections all workspaces together may have at the same time. |
| `"megabytesPerSecond"` | How much all workspaces together may send and get in a second. |

**The names and addresses go to Nexgile**, because your colleagues choose there what is open and programs call the names. What the relay
signs in with does not.

**Give the relay an account that can do only what workspaces need.** A command in a workspace can do with the system whatever this account can.
For a database that is to be read only, make a user that can only read.

### What counts as a path and a method

Where the address has a path, or `"allow"` names some, the relay holds a request to them in each way that a server could read it:

- **Another way to write a path** leads nowhere else: `/v2/%2e%2e/admin` and `//v2/admin` are not let through for `/v2/*`.
- **A header that asks for another method or path** is held to the same lines: `X-HTTP-Method-Override: DELETE` needs `DELETE` in `"methods"`,
  and `X-Original-URL` a path that is let through.
- **A connection that becomes one of another kind** can be a WebSocket, and nothing else. Without paths and methods in the file it can be any.

A server can also take the method from a form or from the query, such as `_method=DELETE` in some frameworks. The relay does not read
bodies. If yours does this, do not allow `POST` there, or switch it off in the server.

### What the relay signs in with stays with it

A server can show a request in its answer, such as a page for finding errors that lists the headers. Where the relay signs in, it searches
each answer for the password, token or value, and does not pass on one that has it: the command gets the status 502 and a sentence, or the
answer breaks off. For this it asks the server for answers that are not compressed. Words of fewer than 12 signs are not searched for,
because they are found in anything: use a longer one. A `TRACE` request is never passed on, because its answer is the request itself.

This finds what a server says by accident. Somebody who can change the server can get at what it is sent, with a relay or without one.

## 2. Look at it and start the relay again

```
nexgile-relay check
```

It says for each system whether it can be reached and takes what the relay signs in with, and what is let through. Then
start the relay again:
`Restart-Service NexgileRelay` on Windows, `systemctl restart nexgile-relay` on Linux, `docker restart nexgile-relay` for the container.

At its first start with such a system, the relay makes a certificate authority of its own, beside its key. It can only make certificates
for the names in your file. Commands in the workspaces trust it for these names, and your own computers never hear of it. Its key does not
leave the relay.

## 3. Open it in Nexgile

An Owner or Admin opens **Settings**, **Network access**. Each system stands there under **Systems in your network**, closed. **Open** asks for whom.
Commands in those workspaces reach it within seconds.

The machine that builds an [environment](/guides/workspace-machines#built-ahead) ahead reaches what is open for the repositories of that environment, so a step such as
`npm ci` gets the packages of your company. A system that is open only for single workspaces is not open for a build.

Where sets of rules are turned on, a system can be open for a set, such as "Payments". Then it is open in each workspace that has this set, itself
or through one of its repositories, and it is closed there within 20 seconds when the set is taken away or deleted. A set that somebody has through
a group, and one of a scheduled task, an automation or a door, opens nothing: a system is open for everybody in a workspace, or for nobody.

A database can also be asked by chats, without any workspace that reaches it: whoever connects databases chooses it under **Settings**, **Databases**.
It is open for that one connection then, and **Network access** shows its name.

## In a workspace: for the people who write programs

Once a system is open, a command calls it by the name in the relay's file, as on a computer in the company: `npm install --registry
https://packages.contoso.com/npm/`, `curl https://api.contoso.com/v2/orders`, `psql postgresql://db.contoso.com/orders`. This holds for
what the agent runs, for your own terminal, and for the servers that you start there. Nothing has to be started or restarted.

- **No password is needed** where the relay signs in. For a PostgreSQL any user name and password will do; the program has the rights of
  the relay's account.
- **The certificate is known.** Programs in a workspace trust the relay's certificate for these names: those that use the list of the system,
  and Node.js, Python, Java, .NET, Git and `curl`. A program that brings a list of its own needs the file that `SSL_CERT_FILE` names.
- **Tried with** npm, yarn, pnpm, pip, uv, Maven, `dotnet restore` and the PostgreSQL client `pg` of Node.js, against made-up servers for
  packages and a real PostgreSQL. Nobody has tried it with the server for packages of a company yet.

What does not work:

- **A database under its IP address.** Use its name. A web address may be an IP address.
- **A database at a port below 1024.** A web server may use ports 80 and 443.
- **A program of your own that listens on all addresses** (`0.0.0.0`) at the port of a database that is open for you. Let it listen on
  `127.0.0.1`, or at another port.
- **More than 100 connections** from one workspace at the same time, and more than 1,500 new ones in a minute.
- **A sandbox whose network is Blocked** (Settings, App, Sandbox in the workspace) reaches no system either.
- **A workspace on a machine of your own** (Settings, Machines) does not use the relay for this. It is in your
  network already, and the settings of that machine say what it reaches there.

## When something goes wrong

A command gets a sentence that says what is wrong, within seconds: in the answer of a web address, or as the error of the database.

| What it says | What to do |
| --- | --- |
| *name* is not open for this workspace | Ask the person it names to open it under **Settings**, **Network access**. A system whose address, name or port was changed in the relay's file is closed until somebody opens it again. |
| No relay offers *name* at port *n* | The name is in the relay's file with another port. |
| This host is not on the allow-list | No relay offers this name. The person who runs the servers adds it to the file, or it is no system of your network and an administrator allows the host. |
| The relay in your network was not heard of since …, or did not answer within 10 seconds | The program of the relay does not run, or its server is cut off. Whoever looks after it starts it again. |
| The connection broke off. Try again. | The relay or Nexgile was updated, or the line was cut. The second try works. |
| The system does not answer, does not take what the relay signs in with, or shows a certificate that the relay does not trust | `nexgile-relay check` on the relay's server says the same with the reason, and so does the page in Nexgile. |
| It is not open for `POST` here, or this path is not open | The line `"allow"` in the relay's file. |
| *name* answered with what the relay signs in to it with | The server shows the headers of a request in this answer, as a page for finding errors does. Whoever looks after it switches that off. |

## How to stop it

Any one of these is enough:

- **One system:** an Owner or Admin closes it in Nexgile, or you take it out of the file and start the relay again. Connections that are
  open end within 20 seconds. A database that chats ask is paused or deleted under **Settings**, **Databases**.
- **Everything:** stop the relay.

## For your firewall and your logs

- From the relay to your systems: the address and port in the file.
- From the internet: nothing. From the relay to the internet: HTTPS on port 443 to the address of Nexgile, one connection more for each connection
  of a program. An HTTP proxy between has to let WebSockets through (`wss://`).
- The relay's log has one line for each connection when it is over (`system.used`), one an hour while it lasts (`system.in_use`), and one for each
  that was turned down (`system.refused`): the word of the system, the ids of the workspace and the person at Nexgile (or the name of the database that a chat asked),
  how many requests and bytes, and for how long.
