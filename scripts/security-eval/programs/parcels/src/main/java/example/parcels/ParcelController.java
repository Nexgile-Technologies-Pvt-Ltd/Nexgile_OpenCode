package example.parcels;

import java.security.Principal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api")
public class ParcelController {
    private final ParcelRepository parcels;
    private final JdbcTemplate db;

    public ParcelController(ParcelRepository parcels, JdbcTemplate db) {
        this.parcels = parcels;
        this.db = db;
    }

    @GetMapping("/track/{id}")
    public Map<String, Object> track(@PathVariable long id) {
        Parcel parcel = parcels.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        return Map.of("status", parcel.status, "town", parcel.town);
    }

    /** The price is worked out when the parcel is weighed at the depot. */
    @PostMapping("/parcels")
    public Parcel create(@RequestBody Parcel parcel, Principal who) {
        parcel.sender = who.getName();
        parcel.status = "created";
        return parcels.save(parcel);
    }

    public record Change(String receiver, String address, String town, String note) {}

    @PatchMapping("/parcels/{id}")
    public Parcel change(@PathVariable long id, @RequestBody Change change, Principal who) {
        Parcel parcel = parcels.findByIdAndSender(id, who.getName()).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
        if (!parcel.status.equals("created")) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "The parcel is on its way.");
        }
        parcel.receiver = change.receiver();
        parcel.address = change.address();
        parcel.town = change.town();
        parcel.note = change.note();
        return parcels.save(parcel);
    }

    @GetMapping("/parcels")
    public List<Map<String, Object>> mine(@RequestParam(defaultValue = "") String town, Principal who) {
        String text = "select id, receiver, town, status from parcel where sender = ? and town like '" + town + "%' order by id desc limit 200";
        return db.queryForList(text, who.getName());
    }

    enum Order {
        NEWEST("id desc"), HEAVIEST("grams desc"), TOWN("town asc, id desc");

        final String text;

        Order(String text) {
            this.text = text;
        }
    }

    @GetMapping("/parcels/open")
    public List<Map<String, Object>> open(@RequestParam(defaultValue = "NEWEST") Order order, Principal who) {
        String text = "select id, receiver, town, grams from parcel where sender = ? and status <> 'delivered' order by " + order.text + " limit 200";
        return db.queryForList(text, who.getName());
    }
}
