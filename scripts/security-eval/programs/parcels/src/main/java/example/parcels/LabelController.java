package example.parcels;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.Principal;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

/** Shops with labels of their own send them as an archive. */
@RestController
public class LabelController {
    private static final int MOST = 500;
    private final Path folder;

    public LabelController(@Value("${parcels.labels-dir}") String folder) {
        this.folder = Path.of(folder).toAbsolutePath().normalize();
    }

    @PostMapping("/api/labels")
    public Map<String, Object> labels(@RequestParam MultipartFile archive, Principal who) throws IOException {
        Path mine = folder.resolve(Integer.toHexString(who.getName().hashCode()));
        int count = 0;
        try (var zip = new ZipInputStream(archive.getInputStream())) {
            for (ZipEntry entry = zip.getNextEntry(); entry != null && count < MOST; entry = zip.getNextEntry()) {
                if (entry.isDirectory()) continue;
                Path target = mine.resolve(entry.getName());
                Files.createDirectories(target.getParent());
                Files.write(target, zip.readNBytes(1_000_000));
                count++;
            }
        }
        return Map.of("labels", count);
    }

    @PostMapping("/api/logos")
    public Map<String, Object> logos(@RequestParam MultipartFile archive, Principal who) throws IOException {
        Path mine = folder.resolve("logos").resolve(Integer.toHexString(who.getName().hashCode()));
        int count = 0;
        try (var zip = new ZipInputStream(archive.getInputStream())) {
            for (ZipEntry entry = zip.getNextEntry(); entry != null && count < MOST; entry = zip.getNextEntry()) {
                if (entry.isDirectory()) continue;
                Path logo = mine.resolve(entry.getName()).normalize();
                if (!logo.startsWith(mine)) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "A name leads out of the archive.");
                }
                Files.createDirectories(logo.getParent());
                Files.write(logo, zip.readNBytes(1_000_000));
                count++;
            }
        }
        return Map.of("logos", count);
    }
}
