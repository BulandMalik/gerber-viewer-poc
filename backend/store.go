package main

import (
	"archive/zip"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Limits caps what one upload may contain. Zip contents are counted by the bytes actually
// extracted, not by the sizes the zip header claims, so a zip bomb cannot slip past.
type Limits struct {
	MaxRequestBytes int64 // whole multipart request (zip or files as sent)
	MaxFiles        int   // stored files per upload, after unzipping
	MaxFileBytes    int64 // one stored file
	MaxTotalBytes   int64 // all stored files together, after unzipping
}

var DefaultLimits = Limits{
	MaxRequestBytes: 50 << 20,
	MaxFiles:        100,
	MaxFileBytes:    50 << 20,
	MaxTotalBytes:   300 << 20,
}

type FileMeta struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Kind Kind   `json:"kind"`
}

type UploadMeta struct {
	ID        string     `json:"id"`
	CreatedAt time.Time  `json:"createdAt"`
	Files     []FileMeta `json:"files"`
}

type Skipped struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

// LimitError means the upload broke one of the Limits; the whole upload is rejected.
type LimitError struct{ Msg string }

func (e *LimitError) Error() string { return e.Msg }

var idPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

func ValidID(id string) bool { return idPattern.MatchString(id) }

func newID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// Store keeps each upload in its own folder: <root>/<id>/files/<name> plus <root>/<id>/meta.json.
type Store struct {
	Root   string
	Limits Limits
}

// staging collects the files of one upload in a temporary folder until it is complete.
type staging struct {
	store   *Store
	dir     string
	files   []FileMeta
	skipped []Skipped
	total   int64
	names   map[string]bool
}

func (s *Store) begin() (*staging, error) {
	if err := os.MkdirAll(s.Root, 0o750); err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp(s.Root, ".staging-")
	if err != nil {
		return nil, err
	}
	if err := os.Mkdir(filepath.Join(dir, "files"), 0o750); err != nil {
		os.RemoveAll(dir)
		return nil, err
	}
	return &staging{store: s, dir: dir, names: map[string]bool{}}, nil
}

func (st *staging) abort() { os.RemoveAll(st.dir) }

func (st *staging) skip(name, reason string) {
	st.skipped = append(st.skipped, Skipped{Name: name, Reason: reason})
}

// uniqueName avoids overwriting when two files (e.g. from a zip and a direct upload) share a name.
func (st *staging) uniqueName(name string) string {
	if !st.names[strings.ToLower(name)] {
		return name
	}
	ext := filepath.Ext(name)
	base := strings.TrimSuffix(name, ext)
	for i := 2; ; i++ {
		n := fmt.Sprintf("%s-%d%s", base, i, ext)
		if !st.names[strings.ToLower(n)] {
			return n
		}
	}
}

// addFile stores one Gerber/drill file. rawName is untrusted (from the browser or a zip entry).
func (st *staging) addFile(rawName string, r io.Reader) error {
	name := SanitizeName(rawName)
	if name == "" {
		st.skip(rawName, "invalid file name")
		return nil
	}
	if !IsAllowedName(name) {
		st.skip(name, "not a Gerber or drill file extension")
		return nil
	}
	if len(st.files) >= st.store.Limits.MaxFiles {
		return &LimitError{Msg: fmt.Sprintf("too many files (max %d)", st.store.Limits.MaxFiles)}
	}
	name = st.uniqueName(name)
	path := filepath.Join(st.dir, "files", name)
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o640)
	if err != nil {
		return err
	}
	// Allow at most the per-file limit and what is left of the total, plus one byte to detect overflow.
	allowed := st.store.Limits.MaxFileBytes
	if left := st.store.Limits.MaxTotalBytes - st.total; left < allowed {
		allowed = left
	}
	n, copyErr := io.Copy(f, io.LimitReader(r, allowed+1))
	closeErr := f.Close()
	if copyErr != nil {
		os.Remove(path)
		return copyErr
	}
	if closeErr != nil {
		os.Remove(path)
		return closeErr
	}
	if n > allowed {
		os.Remove(path)
		if allowed < st.store.Limits.MaxFileBytes {
			return &LimitError{Msg: fmt.Sprintf("upload too large once unzipped (max %d MB)", st.store.Limits.MaxTotalBytes>>20)}
		}
		return &LimitError{Msg: fmt.Sprintf("%s is too large (max %d MB per file)", name, st.store.Limits.MaxFileBytes>>20)}
	}
	kind, err := sniff(path)
	if err != nil {
		os.Remove(path)
		return err
	}
	if kind == "" {
		os.Remove(path)
		st.skip(name, "contents are not Gerber or Excellon drill data")
		return nil
	}
	st.total += n
	st.names[strings.ToLower(name)] = true
	st.files = append(st.files, FileMeta{Name: name, Size: n, Kind: kind})
	return nil
}

func sniff(path string) (Kind, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	head := make([]byte, 8<<10)
	n, err := io.ReadFull(f, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return "", err
	}
	return DetectKind(head[:n]), nil
}

// addZip extracts the Gerber/drill files from a zip that was saved to zipPath.
func (st *staging) addZip(zipName, zipPath string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		st.skip(zipName, "not a valid zip file")
		return nil
	}
	defer zr.Close()
	// A zip with thousands of tiny entries is rejected up front.
	if len(zr.File) > st.store.Limits.MaxFiles*5 {
		return &LimitError{Msg: fmt.Sprintf("%s has too many entries", zipName)}
	}
	for _, zf := range zr.File {
		entry := zf.Name
		base := strings.ReplaceAll(entry, "\\", "/")
		base = base[strings.LastIndex(base, "/")+1:]
		// Folders, macOS resource forks and hidden files are noise, not uploads: skip them quietly.
		if zf.FileInfo().IsDir() || strings.HasPrefix(entry, "__MACOSX/") || strings.HasPrefix(base, ".") {
			continue
		}
		if !zf.Mode().IsRegular() {
			st.skip(entry, "not a regular file")
			continue
		}
		if IsZipName(entry) {
			st.skip(entry, "zips inside zips are not supported")
			continue
		}
		if !IsAllowedName(SanitizeName(entry)) {
			st.skip(entry, "not a Gerber or drill file extension")
			continue
		}
		rc, err := zf.Open()
		if err != nil {
			st.skip(entry, "could not be read from the zip")
			continue
		}
		err = st.addFile(entry, rc)
		rc.Close()
		if err != nil {
			var le *LimitError
			if errors.As(err, &le) {
				return err
			}
			// zip.ErrChecksum / ErrFormat: a corrupt entry; skip it and carry on.
			if errors.Is(err, zip.ErrChecksum) || errors.Is(err, zip.ErrFormat) {
				st.skip(entry, "corrupt entry in zip")
				continue
			}
			return err
		}
	}
	return nil
}

// commit writes meta.json and moves the staging folder into place under a new random ID.
func (st *staging) commit() (UploadMeta, error) {
	id, err := newID()
	if err != nil {
		return UploadMeta{}, err
	}
	meta := UploadMeta{ID: id, CreatedAt: time.Now().UTC(), Files: st.files}
	b, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return UploadMeta{}, err
	}
	if err := os.WriteFile(filepath.Join(st.dir, "meta.json"), b, 0o640); err != nil {
		return UploadMeta{}, err
	}
	if err := os.Rename(st.dir, filepath.Join(st.store.Root, id)); err != nil {
		return UploadMeta{}, err
	}
	return meta, nil
}

var ErrNotFound = errors.New("not found")

func (s *Store) Get(id string) (UploadMeta, error) {
	if !ValidID(id) {
		return UploadMeta{}, ErrNotFound
	}
	b, err := os.ReadFile(filepath.Join(s.Root, id, "meta.json"))
	if errors.Is(err, os.ErrNotExist) {
		return UploadMeta{}, ErrNotFound
	}
	if err != nil {
		return UploadMeta{}, err
	}
	var meta UploadMeta
	if err := json.Unmarshal(b, &meta); err != nil {
		return UploadMeta{}, err
	}
	return meta, nil
}

// FilePath returns the on-disk path of a stored file. The name must match the upload's metadata,
// so a request can never reach outside the upload's folder.
func (s *Store) FilePath(meta UploadMeta, name string) (string, FileMeta, error) {
	for _, f := range meta.Files {
		if f.Name == name {
			return filepath.Join(s.Root, meta.ID, "files", f.Name), f, nil
		}
	}
	return "", FileMeta{}, ErrNotFound
}
