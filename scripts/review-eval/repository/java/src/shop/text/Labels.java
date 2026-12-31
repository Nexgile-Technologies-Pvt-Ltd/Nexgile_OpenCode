package shop.text;

import java.io.IOException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Prints labels: at most 20 characters on a line. */
public final class Labels {
  private final Map<String, String> names;

  public Labels(Path file) throws IOException {
    names = Csv.read(file);
  }

  /** The lines of the label of an article. An article without a name gets its number. */
  public List<String> lines(String sku) {
    return Csv.pieces(names.getOrDefault(sku, sku), 20);
  }
}
