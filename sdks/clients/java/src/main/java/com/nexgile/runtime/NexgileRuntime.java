package com.nexgile.runtime;

import java.nio.file.Path;
import java.time.Duration;
import java.util.*;
import java.util.function.Supplier;

/**
 * The Agent Runtime of a company. It can be used by several threads, and an interrupt ends what a thread waits for.
 *
 * <pre>{@code
 * var finance = new NexgileRuntime().area("finance");
 * var run = finance.start("refund", Map.of("letterId", "letter-104"), "letter-104");
 * System.out.println(run.result().output());
 * }</pre>
 */
public final class NexgileRuntime {
    private final Line line;

    /** With the variables {@code NEXGILE_RUNTIME} (its address) and {@code NEXGILE_ACCESS_KEY}. */
    public NexgileRuntime() { this(with()); }

    public NexgileRuntime(String address, String accessKey) { this(with().address(address).accessKey(() -> accessKey)); }

    private NexgileRuntime(Builder given) { line = new Line(given); }

    /** What stands under this name in the settings, such as {@code finance}. An access key belongs to one area. */
    public Area area(String name) { return new Area(line, name); }

    /** For everything that is not usual: {@code NexgileRuntime.with().proxy(…).build()}. */
    public static Builder with() { return new Builder(); }

    @Override public String toString() { return "NexgileRuntime[" + line.address + "]"; }

    public static final class Builder {
        final Map<String, String> headers = new LinkedHashMap<>();
        String address = System.getenv("NEXGILE_RUNTIME");
        Supplier<String> accessKey = () -> System.getenv("NEXGILE_ACCESS_KEY");
        Duration patience = Duration.ofMinutes(2);
        String proxy;
        Path certificates;

        private Builder() {}

        public Builder address(String address) { this.address = address; return this; }
        /** What gives the access key for each request, such as a token of the sign-in service. */
        public Builder accessKey(Supplier<String> key) { accessKey = key; return this; }
        /** {@code http://name:password@proxy.acme.example:3128}. Without it, the settings of the Java machine hold. */
        public Builder proxy(String address) { proxy = address; return this; }
        /** A file with certificates (PEM) that are trusted besides those of the machine. */
        public Builder certificates(Path file) { certificates = file; return this; }
        /** So long a request is tried again when nobody answers, or the answer is "later". */
        public Builder patience(Duration time) { patience = time; return this; }
        /** A header of each request. */
        public Builder header(String name, String value) { headers.put(name, value); return this; }
        public NexgileRuntime build() { return new NexgileRuntime(this); }
    }
}
