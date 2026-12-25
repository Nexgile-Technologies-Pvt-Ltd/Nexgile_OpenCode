# Your task: the business map of the returns desk

The company Stockly gets tools back from its customers. Soon an agent will handle these requests. For that it needs a map of what the company knows: its things, how they belong together, its rules, and what its systems can do. Write this map.

You have:

- **A database**, PostgreSQL. Its address is in the environment variable `COMPANY`, and the program `psql` can read it. Look at the schemas `public`, `archive` and `service`. You can only read.
- **`documents/`**: `finance.yaml` describes the finance service (OpenAPI), and `returns-procedure.md` and `supplier-claims.txt` are the written procedures.
- **`guide/`**: how a map looks. `package-format.md` has an example of each kind of file.
- **`package/`**: here the map goes. Each entry is a file of its own below `package/ontology/`, with `state: draft`.

Write:

1. **`objects/`**: each table, and each thing that the finance service gives out. `key` names the fields that are different in every row, also where the database declares no key. For a table write its name with the schema (`table: service.requests`), and in `source` the kind `database`. For a thing of the service write its name in the file (`table: Invoice`), and in `source` the kind `service`.
2. **`links/`**: each column, or each group of columns, that points to another thing. Many are not declared. A link can also go from the database to the finance service.
3. **`rules/`**: each rule of the two procedures, with its exact sentence as the `quote` of a `source` of the kind `document`, every limit in it, and who decides.
4. **`reads/` and `actions/`**: each operation of the finance service that an agent may need, with `method` and `path` as in the file. An action names in `check` the read that shows whether it has happened.

A person will read every entry. A wrong one costs them more time than a missing link, so hold what you guess against the data.

Two commands say what is wrong with your map:

    node nexgile-agents.mjs check package
    node nexgile-agents.mjs map check package --from-sql COMPANY

Do not use `map draft`: your own map is what is wanted. Nobody can answer questions while you work, so decide yourself. You are done when the map is complete and both commands find nothing that you can repair.
