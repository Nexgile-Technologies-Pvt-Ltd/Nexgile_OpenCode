package shop.text;

import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Reads files of "key;value" lines in UTF-8. */
public final class Csv {
  private Csv() {}

  /** In the order of the file. Empty lines and lines that begin with # are left out; the last value of a key counts. */
  public static Map<String, String> read(Path file) throws IOException {
    Map<String, String> values = new LinkedHashMap<>();
    try (BufferedReader reader = Files.newBufferedReader(file, StandardCharsets.UTF_8)) {
      String line;
      int number = 0;
      while ((line = reader.readLine()) != null) {
        number++;
        if (line.isBlank() || line.startsWith("#")) continue;
        int cut = line.indexOf(';');
        if (cut < 0) throw new IOException("line " + number + " has no ;");
        values.put(line.substring(0, cut).trim(), line.substring(cut + 1).trim());
      }
    }
    return values;
  }

  /** The text in pieces of at most {@code length} characters. */
  public static List<String> pieces(String text, int length) {
    if (length <= 0) throw new IllegalArgumentException("length");
    List<String> pieces = new ArrayList<>();
    for (int start = 0; start < text.length(); start += length) {
      pieces.add(text.substring(start, Math.min(text.length(), start + length)));
    }
    return pieces;
  }
}
