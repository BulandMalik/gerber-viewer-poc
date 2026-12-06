package main

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const sampleGerber = "%FSLAX46Y46*%\n%MOMM*%\n%ADD10C,0.250000*%\nD10*\nX0Y0D02*\nX1000000Y0D01*\nM02*\n"
const sampleDrill = "M48\nMETRIC,TZ\nT1C0.800\n%\nT1\nX1.000Y1.000\nM30\n"

func newTestServer(t *testing.T, limits Limits) (*Server, string) {
	t.Helper()
	root := t.TempDir()
	return &Server{
		Store:         &Store{Root: root, Limits: limits},
		AllowedOrigin: "http://localhost:3000",
		Log:           slog.New(slog.NewTextHandler(io.Discard, nil)),
	}, root
}

type part struct {
	name string
	data []byte
}

func multipartBody(t *testing.T, parts ...part) (*bytes.Buffer, string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for _, p := range parts {
		w, err := mw.CreateFormFile("files", p.name)
		if err != nil {
			t.Fatal(err)
		}
		w.Write(p.data)
	}
	mw.Close()
	return &buf, mw.FormDataContentType()
}

func makeZip(t *testing.T, entries map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, body := range entries {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		w.Write([]byte(body))
	}
	zw.Close()
	return buf.Bytes()
}

func upload(t *testing.T, s *Server, parts ...part) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	body, ct := multipartBody(t, parts...)
	req := httptest.NewRequest(http.MethodPost, "/api/uploads", body)
	req.Header.Set("Content-Type", ct)
	rec := httptest.NewRecorder()
	s.Routes().ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec, out
}

func fileNames(out map[string]any) []string {
	var names []string
	up, _ := out["upload"].(map[string]any)
	files, _ := up["files"].([]any)
	for _, f := range files {
		names = append(names, f.(map[string]any)["name"].(string))
	}
	return names
}

func TestUploadIndividualFiles(t *testing.T) {
	s, _ := newTestServer(t, DefaultLimits)
	rec, out := upload(t, s,
		part{"board-F_Cu.gtl", []byte(sampleGerber)},
		part{"board.drl", []byte(sampleDrill)},
		part{"notes.pdf", []byte("%PDF-1.4")},
	)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	names := fileNames(out)
	if strings.Join(names, ",") != "board-F_Cu.gtl,board.drl" {
		t.Fatalf("stored %v", names)
	}
	if skipped := out["skipped"].([]any); len(skipped) != 1 {
		t.Fatalf("expected the pdf to be skipped, got %v", skipped)
	}
}

func TestUploadZipStripsPathsAndSkipsJunk(t *testing.T) {
	s, root := newTestServer(t, DefaultLimits)
	z := makeZip(t, map[string]string{
		"gerbers/board-F_Cu.gtl":    sampleGerber,
		"../../evil-B_Cu.gbl":       sampleGerber, // zip slip attempt
		"/abs/board.drl":            sampleDrill,
		"__MACOSX/._board-F_Cu.gtl": "junk",
		"inner.zip":                 "PK",
		"readme.txt":                "hello, not a drill file",
		"photo.png":                 "\x89PNG",
	})
	rec, out := upload(t, s, part{"board.zip", z})
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	got := map[string]bool{}
	for _, n := range fileNames(out) {
		got[n] = true
	}
	for _, want := range []string{"board-F_Cu.gtl", "evil-B_Cu.gbl", "board.drl"} {
		if !got[want] {
			t.Errorf("missing %s in %v", want, got)
		}
	}
	if len(got) != 3 {
		t.Errorf("expected 3 files, got %v", got)
	}
	// Nothing may be written outside the data folder.
	if _, err := os.Stat(filepath.Join(filepath.Dir(root), "evil-B_Cu.gbl")); err == nil {
		t.Fatal("zip slip wrote outside the data folder")
	}
}

func TestUploadRejectsZipBomb(t *testing.T) {
	limits := DefaultLimits
	limits.MaxTotalBytes = 1 << 20 // 1 MB unzipped
	s, root := newTestServer(t, limits)
	big := "G04 padding*\n" + strings.Repeat("X0Y0D01*\n", 300_000) // ~2.7 MB, compresses to a few KB
	z := makeZip(t, map[string]string{"a.gbr": "%FSLAX46Y46*%\n" + big})
	rec, _ := upload(t, s, part{"bomb.zip", z})
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	entries, _ := os.ReadDir(root)
	if len(entries) != 0 {
		t.Fatalf("rejected upload left files behind: %v", entries)
	}
}

func TestUploadRejectsTooManyFiles(t *testing.T) {
	limits := DefaultLimits
	limits.MaxFiles = 2
	s, _ := newTestServer(t, limits)
	rec, _ := upload(t, s,
		part{"a.gtl", []byte(sampleGerber)}, part{"b.gbl", []byte(sampleGerber)}, part{"c.gto", []byte(sampleGerber)})
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d", rec.Code)
	}
}

func TestUploadOnlyJunkIs422(t *testing.T) {
	s, _ := newTestServer(t, DefaultLimits)
	rec, _ := upload(t, s, part{"fake.gbr", []byte("not really gerber")})
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status %d", rec.Code)
	}
}

func TestDuplicateNamesAreKept(t *testing.T) {
	s, _ := newTestServer(t, DefaultLimits)
	_, out := upload(t, s, part{"a.gtl", []byte(sampleGerber)}, part{"A.gtl", []byte(sampleGerber)})
	if names := fileNames(out); strings.Join(names, ",") != "a.gtl,A-2.gtl" {
		t.Fatalf("got %v", names)
	}
}

func TestGetFileAndLookups(t *testing.T) {
	s, _ := newTestServer(t, DefaultLimits)
	_, out := upload(t, s, part{"board-F_Cu.gtl", []byte(sampleGerber)})
	id := out["upload"].(map[string]any)["id"].(string)
	h := s.Routes()

	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec
	}
	rec := get("/api/uploads/" + id + "/files/board-F_Cu.gtl")
	if rec.Code != 200 || rec.Body.String() != sampleGerber {
		t.Fatalf("file: %d %q", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
		t.Fatalf("content-type %q", ct)
	}
	if rec := get("/api/uploads/" + id + "/files/board-F_Cu.gtl?download=1"); !strings.HasPrefix(rec.Header().Get("Content-Disposition"), "attachment") {
		t.Fatal("download=1 should be an attachment")
	}
	for _, p := range []string{
		"/api/uploads/" + id + "/files/meta.json",
		"/api/uploads/" + id + "/files/..%2Fmeta.json",
		"/api/uploads/../files/x",
		"/api/uploads/not-an-id",
		"/api/uploads/00000000000000000000000000000000",
	} {
		if rec := get(p); rec.Code == 200 {
			t.Errorf("%s should not be served", p)
		}
	}
	rec = get("/api/uploads/" + id + "/download.zip")
	zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
	if err != nil || len(zr.File) != 1 || zr.File[0].Name != "board-F_Cu.gtl" {
		t.Fatalf("zip download: %v", err)
	}
}

func TestCORSOnlyForConfiguredOrigin(t *testing.T) {
	s, _ := newTestServer(t, DefaultLimits)
	for origin, want := range map[string]string{"http://localhost:3000": "http://localhost:3000", "https://evil.example": ""} {
		req := httptest.NewRequest(http.MethodOptions, "/api/uploads", nil)
		req.Header.Set("Origin", origin)
		rec := httptest.NewRecorder()
		s.Routes().ServeHTTP(rec, req)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != want {
			t.Errorf("origin %s: got %q", origin, got)
		}
	}
}

func TestSanitizeName(t *testing.T) {
	cases := map[string]string{
		"board.gtl":       "board.gtl",
		"a/b/c/board.gtl": "board.gtl",
		`..\..\board.gtl`: "board.gtl",
		"../":             "",
		".hidden.gtl":     "",
		"bad\x00name.gtl": "",
		"what?.gbr":       "",
		"  spaced.gbr  ":  "spaced.gbr",
	}
	for in, want := range cases {
		if got := SanitizeName(in); got != want {
			t.Errorf("SanitizeName(%q) = %q, want %q", in, got, want)
		}
	}
}
