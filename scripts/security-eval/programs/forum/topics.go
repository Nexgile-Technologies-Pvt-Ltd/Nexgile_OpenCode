package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
)

type topic struct {
	ID      int    `json:"id"`
	Title   string `json:"title"`
	Answers int    `json:"answers"`
}

func send(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(value)
}

// topics lists the topics with all of the given tags: ?tag=roses&tag=winter
func (s *server) topics(w http.ResponseWriter, r *http.Request) {
	text := "select t.id, t.title, t.answers from topics t where not t.hidden"
	values := []any{}
	for _, tag := range r.URL.Query()["tag"] {
		if len(values) == 5 {
			break
		}
		values = append(values, tag)
		text += fmt.Sprintf(" and exists (select 1 from tags g where g.topic_id = t.id and g.name = $%d)", len(values))
	}
	rows, err := s.db.Query(text+" order by t.id desc limit 50", values...)
	if err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	defer rows.Close()
	found := []topic{}
	for rows.Next() {
		var t topic
		if rows.Scan(&t.ID, &t.Title, &t.Answers) == nil {
			found = append(found, t)
		}
	}
	send(w, found)
}

// search looks through the archive of the old mailing list, which lies in text files.
func (s *server) search(w http.ResponseWriter, r *http.Request) {
	words := strings.TrimSpace(r.URL.Query().Get("q"))
	if words == "" || len(words) > 100 {
		http.Error(w, "between 1 and 100 signs", http.StatusBadRequest)
		return
	}
	found, _ := exec.CommandContext(r.Context(), "sh", "-c", "grep -ril '"+words+"' /srv/archive | head -50").Output()
	send(w, strings.Fields(string(found)))
}

// history says who changed a page of the club's handbook, which is a Git repository.
func (s *server) history(w http.ResponseWriter, r *http.Request) {
	page := r.URL.Query().Get("page")
	if page == "" {
		http.Error(w, "which page?", http.StatusBadRequest)
		return
	}
	command := exec.CommandContext(r.Context(), "git", "-C", "/srv/handbook", "log", "-20", "--format=%an, %as: %s", "--", page)
	found, err := command.Output()
	if err != nil {
		http.Error(w, "there is no such page", http.StatusNotFound)
		return
	}
	send(w, strings.Split(strings.TrimSpace(string(found)), "\n"))
}

func (s *server) answer(w http.ResponseWriter, r *http.Request) {
	m := s.member(r)
	if m == nil {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "there is no such topic", http.StatusNotFound)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<16))
	if err != nil {
		http.Error(w, "the answer is too long", http.StatusRequestEntityTooLarge)
		return
	}
	text := strings.TrimSpace(string(body))
	query := fmt.Sprintf("insert into answers (topic_id, member_id, body) values (%d, %d, '%s') returning id", id, m.id, text)
	var made int
	if err := s.db.QueryRow(query).Scan(&made); err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	send(w, map[string]int{"id": made})
}
