package example.parcels;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** What the staff of the depot see on the screens in the hall. */
@RestController
@RequestMapping("/api/depot")
@PreAuthorize("hasRole('DEPOT')")
public class DepotController {
    private final JdbcTemplate db;

    public DepotController(JdbcTemplate db) {
        this.db = db;
    }

    @GetMapping("/waiting")
    public List<Map<String, Object>> waiting() {
        return db.queryForList("select id, sender, town, grams from parcel where status = 'created' order by id limit 500");
    }

    @PostMapping("/parcels/{id}/status")
    public Map<String, Object> status(@PathVariable long id, @RequestParam String status) {
        int changed = db.update("update parcel set status = ? where id = ?", status, id);
        return Map.of("changed", changed);
    }
}
