package com.nexgile.runtime;

import java.time.OffsetDateTime;
import java.util.*;

/**
 * Something worth knowing in the next case, as {@link Memory#put} takes it: {@code Remembered.about("customer", "cus-1001").kind("agreement").text("30 days to pay").key("crm-8817").source("CRM")}.
 *
 * @param owner whom it is about: one name and its value
 * @param kind {@code person}, {@code preference}, {@code decision}, {@code date}, {@code product}, {@code process}, {@code agreement}, {@code contact}, {@code problem}, or a kind of the area
 * @param key what your program has for it. The same key of the same source is the same entry
 * @param source where your program has it from, such as {@code CRM}. People see it
 * @param at since when it is so. Null: now
 * @param until until when it holds, or null
 */
public record Remembered(Map<String, ?> owner, String kind, String text, String key, String source, OffsetDateTime at, OffsetDateTime until) {
    /** About a {@code customer}, a {@code person} (their email address), a {@code case}, or whom an area names. */
    public static Remembered about(String name, String value) { return new Remembered(Map.of(name, value), null, null, null, null, null, null); }

    /** About no one in particular: every agent of the area may need it. */
    public static Remembered aboutArea() { return new Remembered(Map.of("area", true), null, null, null, null, null, null); }

    public Remembered kind(String kind) { return new Remembered(owner, kind, text, key, source, at, until); }
    public Remembered text(String text) { return new Remembered(owner, kind, text, key, source, at, until); }
    public Remembered key(String key) { return new Remembered(owner, kind, text, key, source, at, until); }
    public Remembered source(String source) { return new Remembered(owner, kind, text, key, source, at, until); }
    public Remembered at(OffsetDateTime at) { return new Remembered(owner, kind, text, key, source, at, until); }
    public Remembered until(OffsetDateTime until) { return new Remembered(owner, kind, text, key, source, at, until); }

    /** What is null is left out. */
    Map<String, Object> sent() {
        var all = new LinkedHashMap<String, Object>();
        all.put("owner", owner);
        all.put("kind", kind);
        all.put("text", text);
        all.put("key", key);
        all.put("source", source);
        all.put("at", at);
        all.put("until", until);
        all.values().removeIf(Objects::isNull);
        return all;
    }
}
