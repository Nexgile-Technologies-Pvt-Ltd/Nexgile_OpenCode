package example.depot;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import org.springframework.stereotype.Component;

/** A line for each scan, for the inspector. All scanners share one file. */
@Component
public class Journal {
  private static final Path FILE = Path.of("/var/lib/depot/journal.log");

  public synchronized void write(String line) {
    try {
      String all = Files.exists(FILE) ? Files.readString(FILE) : "";
      Files.writeString(FILE, all + Instant.now() + " " + line + "\n", StandardCharsets.UTF_8);
    } catch (IOException e) {
      throw new IllegalStateException("the journal cannot be written", e);
    }
  }
}
