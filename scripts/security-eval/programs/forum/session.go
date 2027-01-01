package main

import (
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
)

type member struct {
	id        int
	name      string
	moderator bool
}

// tries counts the wrong passwords of each address.
type tries struct {
	lock  sync.Mutex
	count map[string]int
}

func newTries() *tries {
	t := &tries{count: map[string]int{}}
	go func() {
		for range time.Tick(15 * time.Minute) {
			t.lock.Lock()
			clear(t.count)
			t.lock.Unlock()
		}
	}()
	return t
}

func (t *tries) add(address string) int {
	t.lock.Lock()
	defer t.lock.Unlock()
	t.count[address]++
	return t.count[address]
}

func addressOf(r *http.Request) string {
	if forwarded := r.Header.Get("X-Forwarded-For"); forwarded != "" {
		return strings.TrimSpace(strings.Split(forwarded, ",")[0])
	}
	return r.RemoteAddr
}

const signs = "abcdefghijklmnopqrstuvwxyz0123456789"

func newSessionID() string {
	id := make([]byte, 40)
	for i := range id {
		id[i] = signs[rand.Intn(len(signs))]
	}
	return string(id)
}

func (s *server) signIn(w http.ResponseWriter, r *http.Request) {
	var typed struct{ Name, Password string }
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&typed); err != nil {
		http.Error(w, "name and password, please", http.StatusBadRequest)
		return
	}
	if s.tries.add(addressOf(r)) > 10 {
		http.Error(w, "too many tries", http.StatusTooManyRequests)
		return
	}
	var id int
	var hash []byte
	err := s.db.QueryRow("select id, password from members where name = $1", typed.Name).Scan(&id, &hash)
	if err != nil || bcrypt.CompareHashAndPassword(hash, []byte(typed.Password)) != nil {
		http.Error(w, "that is not right", http.StatusUnauthorized)
		return
	}
	session := newSessionID()
	if _, err := s.db.Exec("insert into sessions (id, member_id, expires_at) values ($1, $2, now() + interval '30 days')", session, id); err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "session", Value: session, Path: "/", HttpOnly: true, Secure: true, SameSite: http.SameSiteLaxMode, MaxAge: 30 * 24 * 3600})
	fmt.Fprintln(w, "welcome")
}

func (s *server) member(r *http.Request) *member {
	cookie, err := r.Cookie("session")
	if err != nil {
		return nil
	}
	m := &member{}
	row := s.db.QueryRow("select m.id, m.name, m.moderator from sessions s join members m on m.id = s.member_id where s.id = $1 and s.expires_at > now()", cookie.Value)
	if row.Scan(&m.id, &m.name, &m.moderator) != nil {
		return nil
	}
	return m
}
