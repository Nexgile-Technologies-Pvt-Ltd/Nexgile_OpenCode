package com.nexgile.runtime;

import java.io.*;
import java.time.Duration;
import java.util.*;

/** An answer in pieces of text, while the agent writes it. After the last one, {@code task} has it as it counts, and says whether the agent asks for something. */
public final class Pieces implements Iterable<String> {
    private final Agent.Talk talk;
    private final String sent;
    private final Agent.Send how;
    private String text = "";
    private Task task;

    Pieces(Agent.Talk talk, String sent, Agent.Send how) {
        this.talk = talk;
        this.sent = sent;
        this.how = how;
    }

    /** All of it that is there so far. */
    public String text() { return text; }

    /** Null until the last piece was read. */
    public Task task() { return task; }

    @Override public Iterator<String> iterator() { return new Reading(); }

    private final class Reading implements Iterator<String> {
        private final Line.Time time = new Line.Time(how.limit());
        private final Deque<String> ready = new ArrayDeque<>();
        private Task now;
        private Line.Answer line;
        private BufferedReader lines;
        private boolean isOver;

        @Override public boolean hasNext() {
            while (ready.isEmpty() && !isOver) advance();
            return !ready.isEmpty();
        }

        @Override public String next() {
            if (!hasNext()) throw new NoSuchElementException();
            return ready.poll();
        }

        private void advance() {
            var agent = talk.agent();
            if (now == null) {
                text = "";
                now = talk.begun(sent, how, time);
            }
            var way = "/tasks/" + Line.escaped(now.id());
            if (!now.isSettled()) {
                try {
                    if (line == null) {
                        line = agent.area().line.open("POST", agent.path(way + ":subscribe"), new Line.Asked(Map.of(), Map.of(), Agent.headers("text/event-stream")), time, answer -> answer);
                        lines = line.lines();
                    }
                    if (read()) return;
                } catch (IOException error) {
                    // the line broke, so it is looked at again
                } catch (NexgileException.Refused error) {
                    // it was over before the line was there
                    if (error.status() != 400 && error.status() != 409) throw error;
                }
                if (line != null) line.close();
                line = null;
                now = new Task(agent, Json.object(agent.ask("GET", way, null, time)));
                if (!now.isSettled()) time.sleep(Duration.ofMillis(200));
                return;
            }
            task = now;
            isOver = true;
            // what came between the last piece and the end, or all of it when it was written faster than anybody could listen
            if (now.state().equals("completed") && now.text().startsWith(text)) add(now.text(), false);
        }

        /** Reads one event. False: nothing more comes over this line. */
        private boolean read() throws IOException {
            var said = Line.Answer.nextData(lines, line);
            if (said == null) return false;
            var event = Json.object(Json.read(said));
            var made = Json.object(event.get("artifactUpdate"));
            var artifact = Json.object(made.get("artifact"));
            if ("answer".equals(artifact.get("artifactId")) && !Boolean.TRUE.equals(made.get("lastChunk"))) {
                var piece = new StringBuilder();
                for (var part : (Iterable<?>) artifact.get("parts")) if (Json.object(part).get("text") instanceof String words) piece.append(words);
                add(piece.toString(), Boolean.TRUE.equals(made.get("append")));
            }
            var status = Json.object(Json.object(event.getOrDefault("statusUpdate", event.get("task"))).get("status"));
            return status.isEmpty() || !Task.isSettled(Task.stateIn(status));
        }

        /** What is new in it. A line that opens anew begins with all of it, and what an agent has written anew stands on a new line. */
        private void add(String piece, boolean goesOn) {
            var before = text;
            text = goesOn ? before + piece : piece;
            var more = text.startsWith(before) ? text.substring(before.length()) : "\n" + text;
            if (!more.isEmpty()) ready.add(more);
        }
    }
}
