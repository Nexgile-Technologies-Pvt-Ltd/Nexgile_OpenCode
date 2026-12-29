/** The made part of each library, out of the model: `api.py`, `api.ts`, `Api.java` and `Api.cs`. */
import { type ApiModel, type Field, pascal, type Shape, type Type } from './model.ts'

const HEAD = 'Written by scripts/agent-clients.ts from docs/agents/runtime-openapi.json. Do not change it by hand: run `bun run agents:clients`.'
const ROUTES_SAY = 'Each route that a program may call: its name, its method and its address.'
const quoted = (text: string): string => JSON.stringify(text)

// ── TypeScript ────────────────────────────────────────────────────────────

const tsName = (name: string): string => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : quoted(name))
function tsType(type: Type): string {
  switch (type.kind) {
    case 'text': case 'time': return 'string'
    case 'flag': return 'boolean'
    case 'whole': case 'number': return 'number'
    case 'any': return 'unknown'
    // the last one lets a newer Runtime say another word, and an editor still offers these
    case 'words': return `${type.words.map((word) => `'${word}'`).join(' | ')} | (string & {})`
    case 'list': return `Array<${tsType(type.of)}>`
    case 'map': return `Record<string, ${tsType(type.of)}>`
    case 'shape': return type.name
  }
}

export const typescript = ({ routes, shapes }: ApiModel): string => `// ${HEAD}

/** ${ROUTES_SAY} */
export const ROUTES = \`
${routes.join('\n')}
\`
${shapes.map(({ name, from, fields }) => `
/** Of \`${from}\`. */
export interface ${name} {
${fields.map((field) => `  ${tsName(field.name)}${field.isRequired ? '' : '?'}: ${tsType(field.type)}${field.isNullable ? ' | null' : ''}\n`).join('')}}
`).join('')}`

// ── Python ────────────────────────────────────────────────────────────────

const PYTHON_WORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '))
function pyType(type: Type): string {
  switch (type.kind) {
    case 'text': case 'time': return 'str'
    case 'flag': return 'bool'
    case 'whole': return 'int'
    case 'number': return 'float'
    case 'any': return 'Any'
    case 'words': return `Literal[${type.words.map(quoted).join(', ')}] | str`
    case 'list': return `list[${pyType(type.of)}]`
    case 'map': return `dict[str, ${pyType(type.of)}]`
    case 'shape': return type.name
  }
}
const pyField = ({ type, isNullable }: Field): string => `${pyType(type)}${isNullable ? ' | None' : ''}`

/** \`NotRequired\` came with Python 3.11, so what can be missing stands in a second class. A name that is a word of the language has only the other way to be written. */
function pyShape({ name, from, fields }: Shape): string {
  const [must, may] = [fields.filter((field) => field.isRequired), fields.filter((field) => !field.isRequired)]
  const says = `    """Of \`${from}\`."""\n\n`
  const write = (called: string, some: Field[], base: string, total: string, words: string): string =>
    some.every((field) => /^[A-Za-z_]\w*$/.test(field.name) && !PYTHON_WORDS.has(field.name))
      ? `class ${called}(${base}${total}):\n${words}${some.map((field) => `    ${field.name}: ${pyField(field)}\n`).join('')}${words === '' && some.length === 0 ? '    pass\n' : ''}`
      : `${called} = TypedDict("${called}", {${some.map((field) => `${quoted(field.name)}: ${quoted(pyField(field)).replaceAll('\\"', "'")}`).join(', ')}}${total})\n`
  if (may.length === 0) return write(name, must, 'TypedDict', '', says)
  const optional = write(`_${name}`, may, 'TypedDict', ', total=False', '')
  const needsWords = must.some((field) => PYTHON_WORDS.has(field.name) || !/^[A-Za-z_]\w*$/.test(field.name))
  if (!needsWords) return `${optional}\n\n${write(name, must, `_${name}`, '', says)}`
  return `${optional}\n\n${write(`_${name}Always`, must, 'TypedDict', '', '')}\n\nclass ${name}(_${name}Always, _${name}):\n${says.trimEnd()}\n`
}

export const python = ({ routes, shapes }: ApiModel): string => `"""${HEAD}"""

from __future__ import annotations

from typing import Any, Literal, TypedDict

ROUTES = """
${routes.join('\n')}
"""
"""${ROUTES_SAY}"""

${inOrder(shapes).map((shape) => `\n${pyShape(shape)}`).join('\n')}`

/** Those first of which others are made: a class of Python that is written the other way is read at once. */
const inOrder = (shapes: Shape[]): Shape[] => [...shapes]

// ── Java ──────────────────────────────────────────────────────────────────

const JAVA_WORDS = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield'.split(' '))
/** The parts of a record that Java has already. */
const JAVA_TAKEN = new Set(['hashCode', 'toString', 'getClass', 'clone', 'finalize', 'notify', 'notifyAll', 'wait'])
const javaName = (name: string): string => (JAVA_WORDS.has(name) || JAVA_TAKEN.has(name) ? `${name}_` : name)
function javaType(type: Type): string {
  switch (type.kind) {
    case 'text': case 'words': return 'String'
    case 'time': return 'OffsetDateTime'
    case 'flag': return 'Boolean'
    case 'whole': return 'Long'
    case 'number': return 'BigDecimal'
    case 'any': return 'Object'
    case 'list': return `List<${javaType(type.of)}>`
    case 'map': return `Map<String, ${javaType(type.of)}>`
    case 'shape': return type.name
  }
}
function javaRead(type: Type): string {
  switch (type.kind) {
    case 'text': case 'words': return 'As::text'
    case 'time': return 'As::time'
    case 'flag': return 'As::flag'
    case 'whole': return 'As::whole'
    case 'number': return 'As::number'
    case 'any': return 'As::any'
    case 'list': return `As.list(${javaRead(type.of)})`
    case 'map': return `As.map(${javaRead(type.of)})`
    case 'shape': return `${type.name}::of`
  }
}
const wordsOf = (type: Type): string[] => (type.kind === 'words' ? type.words : type.kind === 'list' || type.kind === 'map' ? wordsOf(type.of) : [])
const mayBe = ({ type, isRequired, isNullable }: Field): string => [wordsOf(type).length > 0 ? wordsOf(type).join(', ') : '', isRequired && !isNullable ? '' : 'can be null'].filter((one) => one !== '').join('; ')

export const java = ({ routes, shapes }: ApiModel): string => `// ${HEAD}
package com.nexgile.runtime;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

/** The routes of the Runtime that a program may call, and the shapes of their answers. What an answer does not have is null. */
public final class Api {
    private Api() {}

    /** ${ROUTES_SAY} */
    static final String ROUTES = """
${routes.map((line) => `        ${line}`).join('\n')}
        """;

    /** How a value of an answer is read. */
    private static final class As {
        static <T> T read(Map<String, Object> from, String name, Function<Object, T> as) { return from.get(name) == null ? null : as.apply(from.get(name)); }
        static String text(Object value) { return value.toString(); }
        static OffsetDateTime time(Object value) { return OffsetDateTime.parse(value.toString()); }
        static Boolean flag(Object value) { return (Boolean) value; }
        static Long whole(Object value) { return ((Number) value).longValue(); }
        static BigDecimal number(Object value) { return new BigDecimal(value.toString()); }
        static Object any(Object value) { return value; }
        static <T> Function<Object, List<T>> list(Function<Object, T> as) { return value -> ((List<?>) value).stream().map(one -> one == null ? null : as.apply(one)).toList(); }
        static <T> Function<Object, Map<String, T>> map(Function<Object, T> as) {
            return value -> {
                var all = new LinkedHashMap<String, T>();
                Json.object(value).forEach((name, one) -> all.put(name, one == null ? null : as.apply(one)));
                return all;
            };
        }
    }
${shapes.map(({ name, from, fields }) => `
    /**
     * Of {@code ${from}}.
${fields.filter((field) => mayBe(field) !== '').map((field) => `     * @param ${javaName(field.name)} ${mayBe(field)}\n`).join('')}     */
    public record ${name}(${fields.map((field) => `${javaType(field.type)} ${javaName(field.name)}`).join(', ')}) {
        static ${name} of(Object json) {
            Map<String, Object> it = Json.object(json);
            return new ${name}(${fields.map((field) => `As.read(it, ${quoted(field.name)}, ${javaRead(field.type)})`).join(', ')});
        }
    }
`).join('')}}
`

// ── C# ────────────────────────────────────────────────────────────────────

function csType(type: Type): string {
  switch (type.kind) {
    case 'text': case 'words': return 'string'
    case 'time': return 'DateTimeOffset'
    case 'flag': return 'bool'
    case 'whole': return 'long'
    case 'number': return 'decimal'
    case 'any': return 'JsonElement'
    case 'list': return `IReadOnlyList<${csType(type.of)}>`
    case 'map': return `IReadOnlyDictionary<string, ${csType(type.of)}>`
    case 'shape': return type.name
  }
}
const isValue = (type: Type): boolean => ['time', 'flag', 'whole', 'number', 'any'].includes(type.kind)

export const csharp = ({ routes, shapes }: ApiModel): string => `// ${HEAD}
#nullable enable
// a shape has the name that it has everywhere
#pragma warning disable CA1716
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Nexgile.Runtime.Shapes;

internal static class Api
{
    /// <summary>${ROUTES_SAY}</summary>
    internal const string Routes = """
${routes.map((line) => `        ${line}`).join('\n')}
        """;
}
${shapes.map(({ name, from, fields }) => `
/// <summary>Of <c>${from}</c>.</summary>
public sealed record ${name}
{
${fields.map((field) => {
  const isThere = field.isRequired && !field.isNullable
  // a property may not have the name of its class
  const called = pascal(field.name) === name ? `${pascal(field.name)}Value` : pascal(field.name)
  const words = wordsOf(field.type)
  return `${words.length > 0 ? `    /// <summary>${words.join(', ')}</summary>\n` : ''}    [JsonPropertyName(${quoted(field.name)})] public ${csType(field.type)}${isThere ? '' : '?'} ${called} { get; init; }${isThere && !isValue(field.type) ? ' = null!;' : ''}\n`
}).join('')}}
`).join('')}`
