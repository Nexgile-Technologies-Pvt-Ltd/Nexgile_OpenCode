package example.parcels;

import java.security.MessageDigest;
import java.security.Principal;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** Lockers at stations: whoever knows the code opens the door. */
@RestController
public class LockerController {
    private static final String SIGNS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private final Random random = new Random();
    private final JdbcTemplate db;
    private final byte[] hookKey;

    public LockerController(JdbcTemplate db, @Value("${LOCKER_HOOK_KEY}") String hookKey) {
        this.db = db;
        this.hookKey = hookKey.getBytes();
    }

    private String pickUpCode() {
        var code = new StringBuilder();
        for (int i = 0; i < 8; i++) {
            code.append(SIGNS.charAt(random.nextInt(SIGNS.length())));
        }
        return code.toString();
    }

    @PostMapping("/api/parcels/{id}/locker")
    public Map<String, Object> toLocker(@PathVariable long id, @RequestParam int locker, Principal who) {
        String code = pickUpCode();
        int changed = db.update("update parcel set status = 'in locker', locker = ?, code = ? where id = ? and sender = ?", locker, code, id, who.getName());
        if (changed == 0) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND);
        }
        return Map.of("code", code);
    }

    /** The lockers tell us when a door was opened. */
    @PostMapping("/api/hooks/opened/{locker}")
    public void opened(@PathVariable int locker, @RequestHeader("X-Locker-Key") String key) {
        if (!MessageDigest.isEqual(key.getBytes(), hookKey)) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN);
        }
        db.update("update parcel set status = 'delivered' where locker = ? and status = 'in locker'", locker);
    }

    /** Three lockers with room, not always the same ones, so that they fill evenly. */
    @GetMapping("/api/lockers")
    public List<Integer> withRoom(@RequestParam String town) {
        List<Integer> all = db.queryForList("select id from locker where town = ? and free > 0", Integer.class, town);
        Collections.shuffle(all, new Random(System.nanoTime()));
        return all.subList(0, Math.min(3, all.size()));
    }
}
