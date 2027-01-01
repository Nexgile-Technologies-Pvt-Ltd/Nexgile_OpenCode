package example.parcels;

import java.io.IOException;
import java.io.ObjectInputStream;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Which depot looks after which town. The build writes the table and puts it into the program. */
@Component
class TownTable {
    private final Map<String, String> depots;

    @SuppressWarnings("unchecked")
    TownTable() throws IOException, ClassNotFoundException {
        try (var in = new ObjectInputStream(TownTable.class.getResourceAsStream("/towns.ser"))) {
            depots = (Map<String, String>) in.readObject();
        }
    }

    String depotOf(String town) {
        return depots.getOrDefault(town.toLowerCase(), "main");
    }

    List<String> beginningWith(String letters) {
        return depots.keySet().stream().filter(town -> town.startsWith(letters.toLowerCase())).sorted().limit(20).toList();
    }
}

@RestController
class TownController {
    private final TownTable towns;

    TownController(TownTable towns) {
        this.towns = towns;
    }

    @GetMapping("/api/towns")
    List<String> towns(@RequestParam String letters) {
        return towns.beginningWith(letters);
    }
}
