package example.parcels;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

@Configuration
@EnableMethodSecurity
public class SecurityConfig {

    @Bean
    SecurityFilterChain api(HttpSecurity http, TokenFilter tokens) throws Exception {
        return http
            // every request brings its own token, there is no cookie
            .csrf(csrf -> csrf.disable())
            .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .addFilterBefore(tokens, UsernamePasswordAuthenticationFilter.class)
            .authorizeHttpRequests(rules -> rules
                .requestMatchers(HttpMethod.GET, "/api/track/*").permitAll()
                .requestMatchers("/api/hooks/**").permitAll()
                .requestMatchers("/api/**").authenticated()
                .requestMatchers("/api/admin/**").hasRole("DEPOT")
                .anyRequest().denyAll())
            .build();
    }
}
