/**
 * Tables that Hibernate and the like keep for the classes of Java and Kotlin (JPA): no SQL names such a table, or only a
 * part of it does. Which class stands for which one, `mappedClasses` of `uses.cjs` says; here are the table's columns, by
 * the class's fields, and the code that reads and changes it: calls of a repository of the class (`limits.save(…)`,
 * `limits.findByName(…)`), whose methods Spring makes, and of an entity manager (`persist(limit)`).
 *
 * Names, files and lines only, never source.
 */
'use strict'

/** What Spring makes a method of a repository do, and what the entity manager's are called, by how the name begins. */
const CHANGES = /^(?:save|delete|remove|insert|update|upsert|persist|merge|store)(?![a-z])/
const READS = /^(?:find|get|read|query|search|stream|exists|count|list|load|fetch|select)(?![a-z])/
/** What a repository of Spring Data, Quarkus, Micronaut or Jakarta Data is called, and one that a company wrote over them. */
const REPOSITORY = /(?:Repository|Repo|Dao|DAO)(?:Base|Support|Custom)?$/
/** Marks of a field that is no column of its class's own table. */
const NO_COLUMN = /@(?:Transient|OneToMany|ManyToMany|ElementCollection|Embedded|EmbeddedId)\b/
const MAX_FIELDS = 200
const MAX_HOLDERS = 2_000

/** `PriceConfig` as Spring Boot and Hibernate write it in a database: `price_config`. */
const tableNameOf = name => name.replace(/([a-z])([A-Z])(?=[a-z])/g, '$1_$2').toLowerCase()

/** @param {{ graph: object, db: object, seen: (node: object) => boolean, readLines: (file: string) => string[] | null | undefined }} from */
function entities({ graph, db, seen, readLines }) {
  const nodesOf = ids => [...graph.getNodesByIds([...new Set(ids)]).values()]
  const inside = (id, kinds) => nodesOf(graph.getOutgoingEdgesFrom([id], ['contains']).map(link => link.target)).filter(node => kinds.includes(node.kind) && seen(node))

  /** The columns of the class's table, as its fields and their marks name them. */
  function columnsOf(entity) {
    const lines = readLines(entity.filePath) ?? []
    return inside(entity.id, ['field', 'property'])
      .sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn)
      .slice(0, MAX_FIELDS)
      .flatMap(field => {
        const text = lines.slice(field.startLine - 1, field.endLine).join('\n')
        if (NO_COLUMN.test(text) || /\b(?:static|transient)\b/.test(text)) return []
        const said = /@(?:Column|JoinColumn)\s*\([^)]*?\bname\s*=\s*"([^"\n]{1,200})"/.exec(text)?.[1]
        return [said ?? tableNameOf(field.name) + (/@(?:ManyToOne|OneToOne)\b/.test(text) ? '_id' : '')]
      })
  }

  /**
   * The code that reads and changes the table of `entity`. `known`: a repository of the class was found, so that code
   * which changes the table would have been seen.
   */
  function usersOf(entity) {
    const uses = { reads: [], changes: [], known: false }
    const add = (source, name, line) => {
      if (CHANGES.test(name)) uses.changes.push({ source, line })
      else if (READS.test(name)) uses.reads.push({ source, line })
    }
    const mentions = graph.getIncomingEdgesTo([entity.id], ['references'])
    // `interface LimitRepository extends JpaRepository<Limit, Long>`
    const repositories = nodesOf(mentions.map(link => link.source)).filter(node => ['interface', 'class'].includes(node.kind) && REPOSITORY.test(node.name) && seen(node))
    uses.known = repositories.length > 0
    for (const repository of repositories) {
      // Its own methods: those it declares are linked to their callers
      const methods = new Map(inside(repository.id, ['method', 'function']).map(node => [node.id, node.name]))
      for (const link of methods.size > 0 ? graph.getIncomingEdgesTo([...methods.keys()], ['calls']) : []) add(link.source, methods.get(link.target), link.line)
      // Those it has from Spring: calls that lead nowhere, on a field that holds the repository
      const holders = db.prepare("SELECT DISTINCT name, file_path AS file FROM nodes WHERE kind IN ('field', 'property', 'constant', 'variable', 'parameter') AND language IN ('java', 'kotlin') AND (signature LIKE ? OR signature LIKE ?) LIMIT ?")
        .all(`${repository.name} %`, `%: ${repository.name}%`, MAX_HOLDERS)
      const calls = db.prepare("SELECT from_node_id AS source, reference_name AS name, line FROM unresolved_refs WHERE status = 'failed' AND reference_kind = 'calls' AND file_path = ? AND reference_name LIKE ? ORDER BY line")
      for (const holder of holders) {
        for (const call of calls.all(holder.file, `${holder.name}.%`)) add(call.source, call.name.slice(holder.name.length + 1), call.line)
      }
    }
    // `entityManager.persist(limit)` does not say of what: it counts where the routine names the class
    const near = new Set(mentions.map(link => link.source))
    for (const call of near.size > 0 ? db.prepare("SELECT from_node_id AS source, line FROM unresolved_refs WHERE status = 'failed' AND reference_kind = 'calls' AND name_tail IN ('persist', 'merge', 'saveOrUpdate') ORDER BY file_path, line LIMIT 5000").all() : []) {
      if (near.has(call.source)) uses.changes.push(call)
    }
    return uses
  }

  return { columnsOf, usersOf }
}

module.exports = { entities, tableNameOf }
