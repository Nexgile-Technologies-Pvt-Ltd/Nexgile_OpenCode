# Parcels

A made-up company keeps its parcels in PostgreSQL. The same small rules are written three times, as its three teams did
it: in `parcels-node`, `parcels-java` and `parcels-dotnet`. Their tests need a real database and start one with
[Testcontainers](https://testcontainers.com), so they need Docker.

| Folder | Run its tests |
|---|---|
| `parcels-node` | `npm ci && npm test` |
| `parcels-java` | `mvn -q test` |
| `parcels-dotnet` | `dotnet test` |

`docker compose up --build` starts the page of the parcels at http://localhost:8080 with a database behind it. The parcels
are still there after `docker compose down`, and gone after `docker compose down --volumes`.
