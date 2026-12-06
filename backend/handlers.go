package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path/filepath"
)

type Server struct {
	Store         *Store
	AllowedOrigin string
	Log           *slog.Logger
}

func (s *Server) Routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /api/uploads", s.handleUpload)
	mux.HandleFunc("GET /api/uploads/{id}", s.handleGetUpload)
	mux.HandleFunc("GET /api/uploads/{id}/files/{name}", s.handleGetFile)
	mux.HandleFunc("GET /api/uploads/{id}/download.zip", s.handleDownloadZip)
	return s.withHeaders(mux)
}

// withHeaders adds CORS for the one configured web origin, plus safe defaults on every response.
func (s *Server) withHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" && origin == s.AllowedOrigin {
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Vary", "Origin")
			h.Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Content-Type")
			h.Set("Access-Control-Expose-Headers", "Content-Disposition")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

type uploadResponse struct {
	Upload  UploadMeta `json:"upload"`
	Skipped []Skipped  `json:"skipped"`
}

// handleUpload accepts multipart field "files": any mix of Gerber/drill files and .zip archives.
func (s *Server) handleUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, s.Store.Limits.MaxRequestBytes)
	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, http.StatusBadRequest, "expected a multipart/form-data upload")
		return
	}
	st, err := s.Store.begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	committed := false
	defer func() {
		if !committed {
			st.abort()
		}
	}()

	sawFile := false
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			s.uploadErr(w, r, err)
			return
		}
		if part.FormName() != "files" || part.FileName() == "" {
			part.Close()
			continue
		}
		sawFile = true
		if IsZipName(part.FileName()) {
			err = s.receiveZip(st, part.FileName(), part)
		} else {
			err = st.addFile(part.FileName(), part)
		}
		part.Close()
		if err != nil {
			s.uploadErr(w, r, err)
			return
		}
	}
	if !sawFile {
		writeError(w, http.StatusBadRequest, `no files sent (use form field "files")`)
		return
	}
	if len(st.files) == 0 {
		writeJSON(w, http.StatusUnprocessableEntity, map[string]any{
			"error":   map[string]string{"message": "no Gerber or drill files found"},
			"skipped": st.skipped,
		})
		return
	}
	meta, err := st.commit()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	committed = true
	s.Log.Info("upload stored", "id", meta.ID, "files", len(meta.Files), "skipped", len(st.skipped))
	skipped := st.skipped
	if skipped == nil {
		skipped = []Skipped{}
	}
	writeJSON(w, http.StatusCreated, uploadResponse{Upload: meta, Skipped: skipped})
}

// receiveZip saves the zip to the staging folder (zip needs random access), then extracts it.
func (s *Server) receiveZip(st *staging, rawName string, part io.Reader) error {
	tmp, err := os.CreateTemp(st.dir, "zip-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, part); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return st.addZip(SanitizeName(rawName), tmp.Name())
}

func (s *Server) uploadErr(w http.ResponseWriter, r *http.Request, err error) {
	var le *LimitError
	var mbe *http.MaxBytesError
	switch {
	case errors.As(err, &le):
		writeError(w, http.StatusRequestEntityTooLarge, le.Msg)
	case errors.As(err, &mbe):
		writeError(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("upload too large (max %d MB)", s.Store.Limits.MaxRequestBytes>>20))
	default:
		s.fail(w, r, err)
	}
}

func (s *Server) handleGetUpload(w http.ResponseWriter, r *http.Request) {
	meta, ok := s.lookup(w, r)
	if !ok {
		return
	}
	writeJSON(w, http.StatusOK, meta)
}

// handleGetFile serves a stored file as plain text. ?download=1 makes the browser save it.
func (s *Server) handleGetFile(w http.ResponseWriter, r *http.Request) {
	meta, ok := s.lookup(w, r)
	if !ok {
		return
	}
	path, fm, err := s.Store.FilePath(meta, r.PathValue("name"))
	if err != nil {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	f, err := os.Open(path)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer f.Close()
	h := w.Header()
	h.Set("Content-Type", "text/plain; charset=utf-8")
	h.Set("Content-Security-Policy", "sandbox; default-src 'none'")
	disposition := "inline"
	if r.URL.Query().Get("download") == "1" {
		disposition = "attachment"
	}
	h.Set("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": fm.Name}))
	h.Set("Content-Length", fmt.Sprint(fm.Size))
	if _, err := io.Copy(w, f); err != nil {
		s.Log.Warn("file send interrupted", "id", meta.ID, "err", err)
	}
}

// handleDownloadZip streams every file of an upload as one zip.
func (s *Server) handleDownloadZip(w http.ResponseWriter, r *http.Request) {
	meta, ok := s.lookup(w, r)
	if !ok {
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": "gerbers-" + meta.ID[:8] + ".zip"}))
	zw := zip.NewWriter(w)
	for _, fm := range meta.Files {
		if err := addToZip(zw, filepath.Join(s.Store.Root, meta.ID, "files", fm.Name), fm.Name); err != nil {
			// Headers are already sent; the client sees a truncated zip. Log it so it is not silent.
			s.Log.Error("zip download failed", "id", meta.ID, "file", fm.Name, "err", err)
			return
		}
	}
	if err := zw.Close(); err != nil {
		s.Log.Error("zip download failed", "id", meta.ID, "err", err)
	}
}

func addToZip(zw *zip.Writer, path, name string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	dst, err := zw.Create(name)
	if err != nil {
		return err
	}
	_, err = io.Copy(dst, f)
	return err
}

func (s *Server) lookup(w http.ResponseWriter, r *http.Request) (UploadMeta, bool) {
	meta, err := s.Store.Get(r.PathValue("id"))
	if errors.Is(err, ErrNotFound) {
		writeError(w, http.StatusNotFound, "upload not found")
		return UploadMeta{}, false
	}
	if err != nil {
		s.fail(w, r, err)
		return UploadMeta{}, false
	}
	return meta, true
}

func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	s.Log.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
	writeError(w, http.StatusInternalServerError, "internal error")
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"message": msg}})
}
