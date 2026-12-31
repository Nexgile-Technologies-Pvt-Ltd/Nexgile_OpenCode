# Programs that talk with the Runtime over gRPC

The same small program in four languages. Each makes its client out of [`sdks/proto`](../proto), starts a run, follows it, loses the line and goes on behind the last event, answers what the run asks in the name of a person, and reads a refusal. [The guide](../../docs/agents/grpc.md) says what each call does.

Everything in them is made up. They run against a real Runtime at each change (`apps/agent-runtime/src/grpc/__tests__/clients.integration.ts`).

They read these variables:

| Variable | What it is |
| --- | --- |
| `NEXGILE_GRPC` | The address of the interface, such as `agents.example.com:4443` |
| `NEXGILE_CA` | A file with the authority that has signed the certificate of the Runtime |
| `NEXGILE_KEY` | An access key of the area with the role operator |
| `NEXGILE_PERSON` | A token of the sign-in service for a person who may answer |
| `NEXGILE_AREA`, `NEXGILE_WORKFLOW` | The area and the workflow: `finance` and `asks` when they are missing. The workflow takes `order` and asks a question with the field `note` |

**Python** 3.10 or later:

```sh
cd python
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python -m grpc_tools.protoc -I ../../proto --python_out=. --grpc_python_out=. nexgile/runtime/v1/runtime.proto
python erp.py 4711
```

**Go** 1.26 or later, with [`protoc`](https://protobuf.dev/installation/) 3.15 or later and the files of Google that belong to it (on Debian and Ubuntu: `protobuf-compiler` and `libprotobuf-dev`):

```sh
cd go
GOBIN="$PWD/bin" go install tool
PATH="$PWD/bin:$PATH" protoc -I ../../proto \
  --go_out=. --go_opt=module=acme.test/erp --go_opt=Mnexgile/runtime/v1/runtime.proto=acme.test/erp/runtimev1 \
  --go-grpc_out=. --go-grpc_opt=module=acme.test/erp --go-grpc_opt=Mnexgile/runtime/v1/runtime.proto=acme.test/erp/runtimev1 \
  nexgile/runtime/v1/runtime.proto
go run . 4711
```

Put the name of your own module in the place of `acme.test/erp`.

**Java** 17 or later, with Maven. It gets `protoc` by itself:

```sh
cd java
mvn compile exec:java -Dexec.args=4711
```

**C#** with .NET 10. It gets `protoc` by itself:

```sh
cd csharp
dotnet run -- 4711
```
