package example.depot;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/scans")
public class ScanController {
  private static final List<String> HALLS = List.of("A", "B", "C", "D", "E", "F", "G", "H", "I", "K", "L", "M");
  private static final Set<String> KINDS = Set.of("in", "out");

  private final ArticleRepository articles;
  private final MovementRepository movements;
  private final Journal journal;

  ScanController(ArticleRepository articles, MovementRepository movements, Journal journal) {
    this.articles = articles;
    this.movements = movements;
    this.journal = journal;
  }

  record Scan(String code, String kind, int pieces, String scanner) {}

  record Answer(String hall, long pieces) {}

  @PostMapping
  @Transactional
  Answer scan(@RequestBody Scan scan) {
    if (!KINDS.contains(scan.kind()) || scan.pieces() < 1) throw new ResponseStatusException(HttpStatus.BAD_REQUEST);
    Article article = articles.findByCode(scan.code()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    int pieces = scan.kind().equals("in") ? scan.pieces() : -scan.pieces();
    movements.save(new Movement(article.getId(), pieces, Instant.now(), scan.scanner()));
    journal.write(scan.scanner() + " " + scan.code() + " " + pieces);
    return new Answer(HALLS.get(article.getHall()), movements.stockOf(article.getId()));
  }

  /** The place of a hall in the plan of the building. */
  static int placeOf(String hall) {
    return HALLS.indexOf(hall);
  }
}
