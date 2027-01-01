package example.parcels;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.ObjectInputStream;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import javax.xml.parsers.DocumentBuilderFactory;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.w3c.dom.Document;

/** Shops send many parcels at once. */
@RestController
@RequestMapping("/api/import")
public class ImportController {
    private final ParcelRepository parcels;

    public ImportController(ParcelRepository parcels) {
        this.parcels = parcels;
    }

    private Map<String, Object> save(Document list, String sender) {
        var nodes = list.getElementsByTagName("parcel");
        for (int i = 0; i < nodes.getLength(); i++) {
            var parcel = new Parcel();
            parcel.sender = sender;
            parcel.receiver = nodes.item(i).getAttributes().getNamedItem("to").getNodeValue();
            parcel.note = nodes.item(i).getTextContent();
            parcels.save(parcel);
        }
        return Map.of("parcels", nodes.getLength());
    }

    @PostMapping(value = "/xml", consumes = "application/xml")
    public Map<String, Object> xml(@RequestBody byte[] body, Principal who) throws Exception {
        var factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        return save(factory.newDocumentBuilder().parse(new ByteArrayInputStream(body)), who.getName());
    }

    @PostMapping(value = "/customs", consumes = "application/xml")
    public Map<String, Object> customs(@RequestBody byte[] body, Principal who) throws Exception {
        var factory = DocumentBuilderFactory.newInstance();
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        return save(factory.newDocumentBuilder().parse(new ByteArrayInputStream(body)), who.getName());
    }

    /** The old desktop program of the senders keeps its drafts as Java objects and sends them like that. */
    @PostMapping(value = "/drafts", consumes = "application/octet-stream")
    public Map<String, Object> drafts(InputStream body, Principal who) throws IOException, ClassNotFoundException {
        try (var in = new ObjectInputStream(body)) {
            var drafts = (List<?>) in.readObject();
            int saved = 0;
            for (Object draft : drafts) {
                if (draft instanceof Map<?, ?> fields) {
                    var parcel = new Parcel();
                    parcel.sender = who.getName();
                    parcel.receiver = String.valueOf(fields.get("receiver"));
                    parcel.town = String.valueOf(fields.get("town"));
                    parcels.save(parcel);
                    saved++;
                }
            }
            return Map.of("parcels", saved);
        }
    }
}
