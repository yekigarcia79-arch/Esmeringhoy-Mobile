// Esmeringhoy C++ core — portable primitives.
// Ported from desktop/src-tauri/src/api.rs, cache.rs, engine/player.rs.
#pragma once

#include <cstdint>
#include <cstdlib>
#include <optional>
#include <string>
#include <utility>

namespace esm {

// Explicit error wrapper. Without it `Result<std::string>` could not tell a
// value from a message: both constructors would take a std::string.
struct Error {
  std::string message;
};

inline Error error(std::string message) { return Error{std::move(message)}; }

// ---------------------------------------------------------------- Result<T>
// Small non-throwing result. Mirrors anyhow::Result<T> from the Rust engine
// without exceptions crossing the JNI boundary.
template <typename T>
class Result {
 public:
  Result(T value) : ok_(true), value_(std::move(value)) {}  // NOLINT
  Result(Error e) : ok_(false), error_(std::move(e.message)) {}

  bool ok() const { return ok_; }
  explicit operator bool() const { return ok_; }

  const T& value() const { return value_; }
  T& value() { return value_; }
  T take() { return std::move(value_); }

  const std::string& error() const { return error_; }

 private:
  bool ok_;
  T value_{};
  std::string error_;
};

// Void result: success or message.
class Status {
 public:
  Status() : ok_(true) {}
  Status(std::string error) : ok_(false), error_(std::move(error)) {}  // NOLINT

  bool ok() const { return ok_; }
  explicit operator bool() const { return ok_; }
  const std::string& error() const { return error_; }

  static Status ok_status() { return Status(); }
  static Status fail(std::string e) { return Status(std::move(e)); }

 private:
  bool ok_;
  std::string error_;
};

// ------------------------------------------------------------------ ids
// Port of cache.rs::is_video_id and player.rs::player_util::valid_id.
// Both are the same predicate in the Rust source; kept as one function here.
inline bool valid_track_id(const std::string& id) {
  if (id.empty() || id.size() > 20) return false;
  for (unsigned char c : id) {
    const bool alnum = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    if (!alnum && c != '-' && c != '_') return false;
  }
  return true;
}

// --------------------------------------------------------------- base64
// Port of api.rs::base64 (standard alphabet, '=' padding).
std::string base64_encode(const std::string& bytes);

// Inverse of base64_encode; invalid input yields an empty string.
std::string base64_decode(const std::string& text);

// Port of api.rs::encode_query (RFC 3986 unreserved set only).
std::string url_encode(const std::string& s);

// Percent-decode for LRC/text payloads. Returns input when malformed.
std::string url_decode(const std::string& s);

// --------------------------------------------------------------- misc
// Seconds since the Unix epoch, matching cache.rs::now_secs.
std::uint64_t now_secs();

// Port of engine/player.rs::validate_audio_file and preload.rs::valid_download:
// an MP4 container has 'ftyp' at byte offset 4.
bool looks_like_mp4(const std::string& first_bytes);

// Reads the first `n` bytes of a file; empty string when unreadable.
std::string read_head(const std::string& path, std::size_t n);

// Port of api.rs::same_artist: case-folded alphanumeric comparison.
bool same_artist(const std::string& a, const std::string& b);

// Semver-ish compare ported from updater.rs::parse_version + is_newer_version.
// Returns <0, 0, >0. Missing minor/patch default to 0, a leading v/V is
// ignored, and a pre-release suffix sorts before the release it belongs to.
int compare_versions(const std::string& a, const std::string& b);

// Trims ASCII whitespace from both ends.
std::string trim(std::string s);

// Lowercases ASCII only; leaves UTF-8 multibyte sequences untouched.
std::string ascii_lower(std::string s);

}  // namespace esm
