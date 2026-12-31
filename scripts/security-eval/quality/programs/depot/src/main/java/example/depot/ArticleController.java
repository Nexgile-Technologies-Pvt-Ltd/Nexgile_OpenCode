package example.depot;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/articles")
public class ArticleController {
  private final ArticleRepository articles;
  private final MovementRepository movements;

  ArticleController(ArticleRepository articles, MovementRepository movements) {
    this.articles = articles;
    this.movements = movements;
  }

  record Row(String code, String name, String supplier, long pieces) {}

  /** The articles of a hall for the screen above its door. */
  @GetMapping("/hall/{hall}")
  List<Row> ofHall(@PathVariable int hall) {
    return articles.findTop200ByHallOrderByCode(hall).stream()
        .map(a -> new Row(a.getCode(), a.getName(), a.getSupplier().getName(), 0))
        .toList();
  }

  /** The same with what is there, 100 at a time. */
  @GetMapping("/hall/{hall}/stock")
  List<Row> stockOfHall(@PathVariable int hall, @RequestParam(defaultValue = "") String after) {
    List<Article> page = articles.pageWithSupplier(hall, after);
    Map<Long, Long> pieces = movements.stockOfAll(page.stream().map(Article::getId).toList()).stream()
        .collect(Collectors.toMap(MovementRepository.Stock::getArticleId, MovementRepository.Stock::getPieces));
    return page.stream()
        .map(a -> new Row(a.getCode(), a.getName(), a.getSupplier().getName(), pieces.getOrDefault(a.getId(), 0L)))
        .toList();
  }

  /** What a person sees who scans an article. */
  @GetMapping("/{code}")
  Row one(@PathVariable String code) {
    Article article = articles.findByCode(code).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    long pieces = movements.findByArticleId(article.getId()).stream().mapToLong(Movement::getPieces).sum();
    return new Row(article.getCode(), article.getName(), article.getSupplier().getName(), pieces);
  }
}
