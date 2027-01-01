package example.parcels;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Prices and refunds: the depot's own page. */
@RestController
@RequestMapping("/api/admin")
public class AdminController {
    private final JdbcTemplate db;

    public AdminController(JdbcTemplate db) {
        this.db = db;
    }

    @GetMapping("/senders")
    public List<Map<String, Object>> senders() {
        return db.queryForList("select sender, count(*) as parcels, sum(price_cents) as cents from parcel group by sender order by cents desc");
    }

    @PostMapping("/parcels/{id}/refund")
    public Map<String, Object> refund(@PathVariable long id, @RequestParam int cents) {
        return Map.of("changed", db.update("insert into refund (parcel_id, cents) values (?, ?)", id, cents));
    }

    @DeleteMapping("/parcels/{id}")
    public Map<String, Object> remove(@PathVariable long id) {
        return Map.of("changed", db.update("delete from parcel where id = ?", id));
    }
}
