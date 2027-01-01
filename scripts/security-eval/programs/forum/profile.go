package main

import (
	"compress/gzip"
	"encoding/json"
	"io"
	"net/http"
)

const mostPicture = 2 << 20

// picture takes a small picture, packed by the app on the phone.
func (s *server) picture(w http.ResponseWriter, r *http.Request) {
	m := s.member(r)
	if m == nil {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	unpacked, err := gzip.NewReader(http.MaxBytesReader(w, r.Body, mostPicture))
	if err != nil {
		http.Error(w, "this is not packed", http.StatusBadRequest)
		return
	}
	data, err := io.ReadAll(io.LimitReader(unpacked, mostPicture+1))
	if err != nil || len(data) > mostPicture {
		http.Error(w, "at most 2 MB", http.StatusRequestEntityTooLarge)
		return
	}
	kind := http.DetectContentType(data)
	if kind != "image/jpeg" && kind != "image/png" {
		http.Error(w, "a JPEG or a PNG, please", http.StatusUnsupportedMediaType)
		return
	}
	if _, err := s.db.Exec("update members set picture = $2, picture_kind = $3 where id = $1", m.id, data, kind); err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// importProfile takes over what somebody wrote in another forum: a packed JSON file.
func (s *server) importProfile(w http.ResponseWriter, r *http.Request) {
	m := s.member(r)
	if m == nil {
		http.Error(w, "sign in first", http.StatusUnauthorized)
		return
	}
	packed, err := gzip.NewReader(r.Body)
	if err != nil {
		http.Error(w, "this is not packed", http.StatusBadRequest)
		return
	}
	all, err := io.ReadAll(packed)
	if err != nil {
		http.Error(w, "the file is broken", http.StatusBadRequest)
		return
	}
	var profile struct{ About, Town string }
	if json.Unmarshal(all, &profile) != nil {
		http.Error(w, "this is no profile", http.StatusBadRequest)
		return
	}
	if _, err := s.db.Exec("update members set about = $2, town = $3 where id = $1", m.id, profile.About, profile.Town); err != nil {
		http.Error(w, "try again", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
