package com.nexgile.runtime;

import java.math.*;
import java.time.*;
import java.util.*;
import java.util.regex.Pattern;
import java.util.stream.*;

/** JSON as maps, lists, texts, {@code Long}, {@code BigDecimal} and {@code Boolean}. Java has no reader of its own, and this library brings no other one along. */
final class Json {
    /** What cannot stand in a text of JSON as it is. */
    private static final Pattern SPECIAL = Pattern.compile("[\"\\\\\\x00-\\x1f]");
    private final String text;
    private int at, depth;

    private Json(String text) { this.text = text; }

    static Object read(String text) {
        var json = new Json(text);
        var value = json.value();
        json.space();
        if (json.at < text.length()) throw wrong();
        return value;
    }

    private static NexgileException wrong() { return new NexgileException("What has come is no JSON, so there is no Runtime at this address."); }

    private void space() { while (at < text.length() && " \t\r\n".indexOf(text.charAt(at)) >= 0) at++; }

    private boolean takes(String word) {
        space();
        if (!text.startsWith(word, at)) return false;
        at += word.length();
        return true;
    }

    private void wants(String word) { if (!takes(word)) throw wrong(); }

    private Object value() {
        if (++depth > 512) throw wrong();
        var value = takes("{") ? fields() : takes("[") ? values() : takes("\"") ? string() : takes("true") ? Boolean.TRUE : takes("false") ? Boolean.FALSE : takes("null") ? null : number();
        depth--;
        return value;
    }

    private Map<String, Object> fields() {
        var all = new LinkedHashMap<String, Object>();
        if (takes("}")) return all;
        do {
            wants("\"");
            var name = string();
            wants(":");
            all.put(name, value());
        } while (takes(","));
        wants("}");
        return all;
    }

    private List<Object> values() {
        var all = new ArrayList<Object>();
        if (takes("]")) return all;
        do all.add(value()); while (takes(","));
        wants("]");
        return all;
    }

    private String string() {
        var out = new StringBuilder();
        while (at < text.length()) {
            var sign = text.charAt(at++);
            if (sign == '"') return out.toString();
            if (sign == '\\') {
                var which = at < text.length() ? "\"\\/bfnrtu".indexOf(text.charAt(at++)) : -1;
                if (which < 0 || which == 8 && !text.substring(at, Math.min(text.length(), at + 4)).matches("[0-9a-fA-F]{4}")) throw wrong();
                sign = which < 8 ? "\"\\/\b\f\n\r\t".charAt(which) : (char) Integer.parseInt(text.substring(at, at += 4), 16);
            }
            out.append(sign);
        }
        throw wrong();
    }

    private Object number() {
        var from = at;
        while (at < text.length() && "+-0123456789.eE".indexOf(text.charAt(at)) >= 0) at++;
        try {
            var number = new BigDecimal(text.substring(from, at));
            // a whole one that is longer than a Long keeps all its digits
            return number.scale() == 0 && number.precision() < 19 ? (Object) number.longValue() : number;
        } catch (NumberFormatException error) {
            throw wrong();
        }
    }

    /** Amounts go as texts, so that no place is lost, and a time only with its zone. */
    static String write(Object value) {
        if (value == null || value instanceof Boolean || value instanceof Integer || value instanceof Long || value instanceof Short || value instanceof BigInteger) return String.valueOf(value);
        if ((value instanceof Double || value instanceof Float) && Double.isFinite(((Number) value).doubleValue())) return value.toString();
        if (value instanceof BigDecimal amount) return quoted(amount.toPlainString());
        if (value instanceof OffsetDateTime time) return quoted(time.toInstant().toString());
        if (value instanceof ZonedDateTime time) return quoted(time.toInstant().toString());
        if (value instanceof SentFile file) return quoted(file.id());
        if (value instanceof CharSequence || value instanceof LocalDate || value instanceof Instant || value instanceof Enum<?>) return quoted(value.toString());
        if (value instanceof Map<?, ?> map) return map.entrySet().stream().map(one -> quoted(String.valueOf(one.getKey())) + ":" + write(one.getValue())).collect(Collectors.joining(",", "{", "}"));
        if (value instanceof Iterable<?> list) return StreamSupport.stream(list.spliterator(), false).map(Json::write).collect(Collectors.joining(",", "[", "]"));
        if (value instanceof LocalDateTime) throw new IllegalArgumentException("The time " + value + " has no zone, so nobody can say when that is. Give an OffsetDateTime or an Instant.");
        throw new IllegalArgumentException(value + " (" + value.getClass().getName() + ") cannot be written as JSON. Give a Map, a List, a text, a number or a time.");
    }

    private static String quoted(String text) { return '"' + SPECIAL.matcher(text).replaceAll(one -> String.format("\\\\u%04x", (int) one.group().charAt(0))) + '"'; }

    /** An object of names and values. What is null is left out. */
    static Map<String, Object> of(Object... namesAndValues) {
        var all = new LinkedHashMap<String, Object>();
        for (var at = 0; at < namesAndValues.length; at += 2) if (namesAndValues[at + 1] != null) all.put((String) namesAndValues[at], namesAndValues[at + 1]);
        return all;
    }

    /** The fields of what was read, and none where there is no object. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> object(Object value) { return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of(); }
}
