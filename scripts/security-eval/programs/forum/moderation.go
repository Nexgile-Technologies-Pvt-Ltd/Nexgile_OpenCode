package main

import (
	"log"
	"net/http"
	"strconv"
)

// hide takes an answer out of the pages. It stays in the database.
func (s *server) hide(w http.ResponseWriter, r *http.Request) {
	m := s.member(r)
	if m == nil || !m.moderator {
		http.Error(w, "only for moderators", http.StatusForbidden)
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "there is no such answer", http.StatusNotFound)
		return
	}
	if _, err := s.db.Exec("update answers set hidden = true where id = $1", id); err != nil {
		log.Println(err)
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// closeTopic ends a topic: nobody answers any more.
func (s *server) closeTopic(w http.ResponseWriter, r *http.Request) {
	m := s.member(r)
	if m == nil || !m.moderator {
		http.Error(w, "this is for moderators", http.StatusForbidden)
		return
	}
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "there is no such topic", http.StatusNotFound)
		return
	}
	if _, err := s.db.Exec("update topics set closed = true where id = $1", id); err != nil {
		log.Println(err)
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
