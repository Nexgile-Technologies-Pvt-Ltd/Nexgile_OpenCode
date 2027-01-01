package example.parcels;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** The company's sign-in service gives the tokens (JWT). They say who somebody is and which role they have. */
@Component
public class TokenFilter extends OncePerRequestFilter {
    private final ObjectMapper json = new ObjectMapper();

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain) throws ServletException, IOException {
        String header = request.getHeader("Authorization");
        if (header != null && header.startsWith("Bearer ")) {
            String[] parts = header.substring(7).split("\\.");
            if (parts.length == 3) {
                JsonNode claims = json.readTree(Base64.getUrlDecoder().decode(parts[1]));
                if (claims.path("exp").asLong() > Instant.now().getEpochSecond()) {
                    var role = new SimpleGrantedAuthority("ROLE_" + claims.path("role").asText("SENDER"));
                    var who = new UsernamePasswordAuthenticationToken(claims.path("sub").asText(), null, List.of(role));
                    SecurityContextHolder.getContext().setAuthentication(who);
                }
            }
        }
        chain.doFilter(request, response);
    }
}
