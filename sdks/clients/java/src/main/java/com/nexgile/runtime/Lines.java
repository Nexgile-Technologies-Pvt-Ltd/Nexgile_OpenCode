package com.nexgile.runtime;

import java.io.*;
import java.time.*;
import java.util.*;
import java.util.function.Consumer;
import java.util.stream.*;

/** The events of an open line, or of pages where the Runtime opens none. After a break it goes on behind the last one. */
final class Lines extends Spliterators.AbstractSpliterator<RunEvent> {
    private static final Set<String> OVER = Set.of("done", "failed", "canceled", "overdue");
    private static final String STREAM = "text/event-stream";
    private final Line line;
    private final Area.Way way;
    private final String run;
    private final Line.Time time;
    private final Deque<RunEvent> ready = new ArrayDeque<>();
    private String after;
    private Line.Answer answer;
    private BufferedReader reader;
    private int broken;
    private boolean isOver;

    /** {@code run}: the one of which all events are wanted, or null for those of the area. */
    Lines(Line line, Area.Way way, String run, String after, Line.Time time) {
        super(Long.MAX_VALUE, ORDERED | NONNULL);
        this.line = line;
        this.way = way;
        this.run = run;
        this.after = after;
        this.time = time;
    }

    Stream<RunEvent> stream() { return StreamSupport.stream(this, false).onClose(this::drop); }

    @Override public boolean tryAdvance(Consumer<? super RunEvent> takes) {
        while (ready.isEmpty() && !isOver) {
            try {
                if (answer == null ? open() : read()) continue;
            } catch (IOException error) {
                if (++broken > 20) throw new NexgileException.NotReached("The line to " + line.address + " breaks again and again.");
            }
            drop();
            if (ready.isEmpty() && !isOver) time.sleep(Duration.ofSeconds(1));
        }
        if (ready.isEmpty()) return false;
        takes.accept(ready.poll());
        return true;
    }

    private void drop() { if (answer != null) answer.close(); answer = null; }

    /** False: the Runtime opens no line, and what has happened until now is ready. */
    private boolean open() throws IOException {
        var query = new LinkedHashMap<>(way.query());
        query.put("after", after);
        answer = line.open(way.method(), way.path(), new Line.Asked(query, null, after == null ? Map.of("Accept", STREAM) : Map.of("Accept", STREAM, "Last-Event-ID", after)), time, one -> one);
        isOver = answer.status() == 204;
        reader = answer.lines();
        if (isOver || answer.header("content-type").startsWith(STREAM)) return !isOver;
        var page = Json.object(answer.json());
        broken = 0;
        for (var one : (Iterable<?>) page.get("events")) {
            var event = new LinkedHashMap<>(Json.object(one));
            // those of an area have their names already, and those of a run are as the record has them
            after = String.valueOf(event.getOrDefault("id", event.get("number")));
            add(event.get("type") instanceof String name ? name : RunEvent.named(event), event);
        }
        if (page.get("last") instanceof String last) after = last;
        isOver = OVER.contains(String.valueOf(page.get("state"))) && !Boolean.TRUE.equals(page.get("more"));
        return false;
    }

    /** Reads the next event. False: the line has ended. */
    private boolean read() throws IOException {
        var name = "message";
        var id = after;
        var data = new StringJoiner("\n");
        for (String text; (text = reader.readLine()) != null; answer.alive()) {
            var at = (text + ":").indexOf(':');
            var value = text.substring(Math.min(text.length(), at + 1)).replaceFirst("^ ", "");
            switch (text.substring(0, at)) {
                case "id" -> id = value;
                case "event" -> name = value;
                case "data" -> data.add(value);
                default -> { }
            }
            if (!text.isEmpty() || data.length() == 0) continue;
            // not before the whole event is there: a line can break in the middle of one
            after = id;
            broken = 0;
            if (!name.equals("alive")) add(name, Json.object(Json.read(data.toString())));
            return true;
        }
        return false;
    }

    private void add(String name, Map<String, Object> data) {
        ready.add(new RunEvent(name, run == null ? (String) data.get("run") : run, (Long) data.get("number"), OffsetDateTime.parse((String) data.get("at")), data, after));
    }
}
