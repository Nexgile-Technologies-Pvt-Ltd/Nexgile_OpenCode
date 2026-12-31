package com.nexgile.runtime;

import java.time.OffsetDateTime;
import java.util.*;
import java.util.stream.Stream;

/**
 * What agents remember about a customer, a person, a case or the area: {@code finance.memory()}. A program adds to it, finds, changes and deletes. It
 * wants an access key of the kind "Program for the memory" (docs/agents/memory.md).
 */
public final class Memory {
    /** So many entries go in one request. */
    private static final int MOST = 100;
    private final Area area;

    Memory(Area area) { this.area = area; }

    /** What an entry becomes. What is null stays as it is. */
    public record Change(String text, String kind, OffsetDateTime at) {
        public static Change text(String text) { return new Change(text, null, null); }
    }

    /**
     * Adds an entry. The same {@code key} of the same {@code source} is the same entry: sent again it changes nothing, and with another text it has its next
     * version. {@code is} of the answer says what became of it: {@code kept}, {@code changed}, {@code known}, {@code waits} for a person, or
     * {@code refused}, with {@code why} and a {@code message}.
     */
    public Api.MemoryResult put(Remembered entry) { return putAll(List.of(entry)).get(0); }

    /** Many entries, and what became of each in the same order. When it fails in between, send all of them again: what is there already stays as it is. */
    public List<Api.MemoryResult> putAll(List<Remembered> entries) {
        var results = new ArrayList<Api.MemoryResult>();
        while (results.size() < entries.size()) {
            var some = entries.subList(results.size(), Math.min(entries.size(), results.size() + MOST)).stream().map(Remembered::sent).toList();
            // each has a key of its own, so the whole request may go twice
            results.addAll(Api.MemoryResults.of(area.call("memory_entries.put", Map.of(), Map.of("entries", some), Map.of("Idempotency-Key", UUID.randomUUID().toString()))).entries());
        }
        return results;
    }

    /** What this key may read about them, what was written last first: {@code entries(Map.of("customer", "cus-1001"), Map.of("source", "CRM"))}. {@code Map.of("customer", true)} is every customer, and an empty map everything. */
    public Stream<Api.MemoryEntry> entries(Map<String, ?> owner, Map<String, ?> filters) {
        return Stream.iterate(page(owner, filters, null), page -> page != null, page -> page.next() == null ? null : page(owner, filters, page.next())).flatMap(page -> page.entries().stream());
    }

    private Api.MemoryPage page(Map<String, ?> owner, Map<String, ?> filters, String after) { return Api.MemoryPage.of(area.call("memory_entries.list", asked(owner, filters, "after", after))); }

    /** The entries that say this, in the same words or in others, the best one first. */
    public Api.MemoryFound find(String search, Map<String, ?> owner) { return find(search, owner, Map.of()); }

    public Api.MemoryFound find(String search, Map<String, ?> owner, Map<String, ?> filters) { return Api.MemoryFound.of(area.call("memory_entries.find", asked(owner, filters, "search", search))); }

    private static Map<String, Object> asked(Map<String, ?> owner, Map<String, ?> filters, String name, String value) {
        if (owner.size() > 1) throw new IllegalArgumentException("An owner has one name and its value, such as Map.of(\"customer\", \"cus-1001\").");
        var all = new LinkedHashMap<String, Object>(filters);
        owner.forEach((kind, one) -> {
            all.put("ownerKind", kind);
            all.put("owner", Boolean.TRUE.equals(one) ? null : one);
        });
        all.put(name, value);
        return all;
    }

    /** An entry with all its versions. */
    public Api.MemoryHistory get(String id) { return Api.MemoryHistory.of(area.call("memory_entries.get", Map.of("entry", id))); }

    /** Changes the version of an entry that was read. {@link NexgileException.Refused} with the reason {@code changed} when somebody was faster. */
    public Api.MemoryResult change(String id, long version, Change to) {
        var body = new LinkedHashMap<String, Object>(Map.of("version", version));
        if (to.text() != null) body.put("text", to.text());
        if (to.kind() != null) body.put("kind", to.kind());
        if (to.at() != null) body.put("at", to.at());
        return Api.MemoryResult.of(area.call("memory_entries.change", Map.of("entry", id), body, Map.of()));
    }

    /** Deletes an entry with all its versions. Its key is free again. */
    public void delete(String id) { area.call("memory_entries.delete", Map.of("entry", id)); }

    @Override public String toString() { return "Memory[of " + area + "]"; }
}
