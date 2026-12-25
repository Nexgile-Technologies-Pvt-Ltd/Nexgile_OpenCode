# What your own systems hear

The Runtime can tell systems that you have already what it does: the place where your company keeps its logs gets the [record](record.md) as a stream. Without a setting nothing goes out.

A system that is away holds nothing up. The runs never wait for it. What it did not get waits in the database of the Runtime, and goes out when it is back.

## The record as a stream

```yaml
telemetry:
  record:
    url: https://logs.example.com/ingest
    headers: { Authorization: { env: LOGS_TOKEN } }
```

| Setting | Must | Meaning |
| --- | --- | --- |
| `url` | one of the two | Where the lines go, with `POST`. It begins with `https://` |
| `file` | one of the two | A file in place of an address. The Runtime adds lines at its end and makes it when it is not there. The folder has to be there. Another program may move the file away at any time |
| `headers` | no, each is a secret | Headers for the address, such as `Authorization` |
| `ca` | no, secret | The certificate of your own certificate authority, as PEM: `{ file: /path }`. Then only this one counts for this address |
| `certificate`, `key` | no, secrets | The certificate that the Runtime shows when the receiver asks for one. Both together |
| `requireTls` | no | `false`: the address may begin with `http://`. Only for a machine in the same closed network |
| `personalData` | no | `true`: the lines hold what went in and out of the steps, as far as the data of the case was not deleted. Without it those fields are empty, and the line says `"personalData": "left out"` |

Each line is an object as in the [export](record.md#export-it), with `kind` `run-event` or `area-event`. The body of a request is `application/x-ndjson`, packed with gzip, and has at most 1 MB of lines, unless one event alone is larger. Any answer from 200 to 299 means that the receiver has all lines of the request.

- **Nothing is missing.** Each event is noted for the receiver in the same transaction that writes it. The note goes when the receiver said that it has the event.
- **A line can come twice**, when the answer of the receiver got lost. The `digest` of a line is different for each event, so your system can leave out what it has.
- **The order.** The events of one run come in the order of their `number`, and those of an area too. The lines of several runs are mixed.
- **To check it.** `previousDigest` of each line is the `digest` of the one before it in the same run. A gap shows a line that is missing.
- **From when on.** The stream begins when the setting is there for the first time. For what was before, take the [export](record.md#export-it). When the setting is taken out, what waited is deleted.
- A receiver that answers 413 gets less at once. Of an event that is too large even alone, it gets a line with `"problem": "too_large"` that has its number and its digest and not its content. `"problem": "value_lost"` stands in the line of an event whose content is no longer in the object store.
- With `personalData: true`, personal data leaves the Runtime. What was deleted later in the Runtime is then still in your system.

## When a receiver is away

The Runtime tries again after a second, then after two, and so on up to once a minute. It says it at once and then once an hour:

- in the log: `receiver_away` with a `code`, and `receiver_back` when it works again;
- in the problems of each area that has something waiting: `telemetry.away`.

| `code` | Meaning |
| --- | --- |
| `connection` | Nobody answers at the address |
| `timeout` | No answer within ten seconds |
| `certificate` | The certificate of the receiver is not signed by somebody that the Runtime trusts, is for another name, or has ended. Set `ca` |
| `handshake` | No encrypted connection. Often the receiver wants a certificate from the Runtime: set `certificate` and `key` |
| `proxy` | The proxy of the environment (`HTTPS_PROXY`) does not let it through |
| `http_401`, `http_503` and others | The receiver answered with this number. An address that sends the caller elsewhere (`http_301`) is not followed |
| `file_enoent`, `file_eacces`, `file_enospc` | The folder is not there, the program may not write there, or the disk is full |

Of several programs on one database, one sends. When it ends, another goes on, at the latest after a minute.
