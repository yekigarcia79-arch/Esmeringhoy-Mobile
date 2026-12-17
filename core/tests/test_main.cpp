// Host tests for the ported core.
//
// These are the Rust engine's own unit tests carried over (cache eviction,
// m4a/flac coexistence, legacy index migration, tail-file streaming, ring
// starvation, snapshot parsing) plus coverage for the modules that had none:
// download chunking, playlist import, lyrics timing and waveform peaks.
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <string>
#include <thread>
#include <vector>

#include "esm/api.h"
#include "esm/cache.h"
#include "esm/common.h"
#include "esm/http.h"
#include "esm/lyrics.h"
#include "esm/model.h"
#include "esm/prefs.h"
#include "esm/ring.h"
#include "esm/spotify.h"
#include "esm/tail.h"
#include "esm/waveform.h"

namespace fs = std::filesystem;
using namespace esm;

static int g_failures = 0;
static int g_checks = 0;

#define CHECK(cond)                                                       \
  do {                                                                    \
    ++g_checks;                                                           \
    if (!(cond)) {                                                        \
      ++g_failures;                                                       \
      std::printf("FAIL %s:%d  %s\n", __FILE__, __LINE__, #cond);         \
    }                                                                     \
  } while (0)

#define CHECK_EQ(a, b)                                                    \
  do {                                                                    \
    ++g_checks;                                                           \
    const auto va = (a);                                                  \
    const auto vb = (b);                                                  \
    if (!(va == vb)) {                                                    \
      ++g_failures;                                                       \
      std::printf("FAIL %s:%d  %s == %s\n", __FILE__, __LINE__, #a, #b);  \
    }                                                                     \
  } while (0)

namespace {

std::string temp_dir(const char* tag) {
  static int counter = 0;
  fs::path p = fs::temp_directory_path() /
               ("esm-core-" + std::string(tag) + "-" + std::to_string(++counter));
  std::error_code ec;
  fs::remove_all(p, ec);
  fs::create_directories(p, ec);
  return p.string();
}

void write_file(const std::string& path, const std::string& bytes) {
  std::FILE* f = std::fopen(path.c_str(), "wb");
  if (f == nullptr) return;
  std::fwrite(bytes.data(), 1, bytes.size(), f);
  std::fclose(f);
}

std::string read_file(const std::string& path) {
  std::FILE* f = std::fopen(path.c_str(), "rb");
  if (f == nullptr) return {};
  std::string out;
  char buf[8192];
  std::size_t n = 0;
  while ((n = std::fread(buf, 1, sizeof(buf), f)) > 0) out.append(buf, n);
  std::fclose(f);
  return out;
}

// ------------------------------------------------------------ mock transport
class MockTransport : public IHttpTransport {
 public:
  enum class Mode { kRanges, kIgnoreRange, kRangeThenIgnore, kAlways200Empty };

  explicit MockTransport(std::string payload, Mode mode = Mode::kRanges)
      : payload_(std::move(payload)), mode_(mode) {}

  Result<HttpResponse> perform(const HttpRequest& req, CancelToken* cancel,
                               const ChunkSink& on_chunk) override {
    ++calls_;
    if (cancel != nullptr && cancel->cancelled()) return error("cancelled");

    std::uint64_t from = 0;
    std::uint64_t to = payload_.size() > 0 ? payload_.size() - 1 : 0;
    for (const auto& h : req.headers) {
      if (header_key(h.first) == "range") {
        const std::string& v = h.second;
        const std::size_t dash = v.find('-');
        if (v.rfind("bytes=", 0) == 0 && dash != std::string::npos) {
          from = std::strtoull(v.substr(6, dash - 6).c_str(), nullptr, 10);
          to = std::strtoull(v.substr(dash + 1).c_str(), nullptr, 10);
        }
      }
    }

    if (mode_ == Mode::kIgnoreRange) {
      HttpResponse r;
      r.status = 200;
      r.body = payload_;
      deliver(r.body, on_chunk);
      return r;
    }
    if (mode_ == Mode::kRangeThenIgnore) {
      HttpResponse r;
      if (from == 0) {
        const std::size_t n = std::min<std::size_t>(payload_.size(), 1u << 20);
        r.status = 206;
        r.headers["content-range"] =
            "bytes 0-" + std::to_string(n - 1) + "/" + std::to_string(payload_.size());
        r.body = payload_.substr(0, n);
      } else {
        r.status = 200;
        r.body = payload_;
      }
      deliver(r.body, on_chunk);
      return r;
    }
    if (mode_ == Mode::kAlways200Empty) {
      HttpResponse r;
      r.status = 200;
      return r;
    }

    if (from >= payload_.size()) {
      HttpResponse r;
      r.status = 416;
      return r;
    }
    const std::size_t end = static_cast<std::size_t>(std::min<std::uint64_t>(to + 1, payload_.size()));
    HttpResponse r;
    r.status = 206;
    r.headers["content-range"] = "bytes " + std::to_string(from) + "-" +
                                 std::to_string(end - 1) + "/" +
                                 std::to_string(payload_.size());
    r.body = payload_.substr(static_cast<std::size_t>(from), end - static_cast<std::size_t>(from));
    deliver(r.body, on_chunk);
    return r;
  }

  int calls() const { return calls_; }

 private:
  static void deliver(const std::string& body, const ChunkSink& on_chunk) {
    if (!on_chunk) return;
    constexpr std::size_t kPiece = 64 * 1024;
    for (std::size_t off = 0; off < body.size(); off += kPiece) {
      const std::size_t n = std::min(kPiece, body.size() - off);
      if (!on_chunk(body.data() + off, n)) return;
    }
  }

  std::string payload_;
  Mode mode_;
  int calls_ = 0;
};

// ------------------------------------------------------------------- tests
void test_common() {
  CHECK_EQ(base64_encode("abc"), std::string("YWJj"));
  CHECK_EQ(base64_encode("ab"), std::string("YWI="));
  CHECK_EQ(base64_encode("a"), std::string("YQ=="));
  CHECK_EQ(url_encode("a b&c"), std::string("a%20b%26c"));
  CHECK_EQ(url_decode("a%20b"), std::string("a b"));

  // player_util::valid_id / is_video_id
  CHECK(valid_track_id("abc123_def"));
  CHECK(valid_track_id("A-b_9"));
  CHECK(!valid_track_id(""));
  CHECK(!valid_track_id("has space"));
  CHECK(!valid_track_id("012345678901234567890"));  // 21 chars
  CHECK(!valid_track_id("slash/es"));

  CHECK(looks_like_mp4(std::string("\0\0\0\x20" "ftypM4A ", 12)));
  CHECK(!looks_like_mp4("RIFFxxxx"));
  CHECK(!looks_like_mp4("ftyp"));

  CHECK(same_artist("Daft Punk", "daftpunk"));
  CHECK(!same_artist("Daft Punk", "Daft Punkk"));
  CHECK(!same_artist("", ""));
}

void test_versions() {
  // Ported from updater.rs::compares_versions_semantically.
  CHECK(compare_versions("1.0.2", "1.0.1") > 0);
  CHECK(compare_versions("v1.0.10", "1.0.9") > 0);
  CHECK(compare_versions("1.1.0", "1.0.99") > 0);
  CHECK_EQ(compare_versions("1.0.1", "1.0.1"), 0);
  CHECK(compare_versions("1.0.0", "1.0.1") < 0);
  CHECK_EQ(compare_versions("garbage", "1.0.1"), 0);  // unparsable -> not newer
  CHECK_EQ(compare_versions("v2.0", "2.0.0"), 0);     // missing patch defaults to 0
  CHECK(compare_versions("2.0.0-beta.1", "2.0.0") < 0);
}

void test_cache() {
  // cache.rs::lookup_and_evict — cap 10 bytes, two 8-byte tracks.
  {
    const std::string dir = temp_dir("cache-evict");
    TrackCache cache(dir, 10);
    write_file(cache.path_for("aaa", "m4a"), "12345678");
    cache.record("aaa", "m4a", 8);
    CHECK(!cache.lookup("aaa", "m4a").empty());

    write_file(cache.path_for("bbb", "m4a"), "12345678");
    cache.record("bbb", "m4a", 8);
    CHECK(!fs::exists(fs::path(dir) / "aaa.m4a"));
    CHECK_EQ(cache.total_bytes(), 8ULL);
  }

  // cache.rs::m4a_and_flac_coexist_for_the_same_track
  {
    const std::string dir = temp_dir("cache-coexist");
    TrackCache cache(dir, 1 << 20);
    write_file(cache.path_for("same1", "m4a"), "m4a-bytes");
    write_file(cache.path_for("same1", "flac"), "flac-bytes");
    cache.record("same1", "m4a", 9);
    cache.record("same1", "flac", 10);
    CHECK_EQ(cache.stats().bytes, 19ULL);
    CHECK_EQ(cache.stats().entries, 2U);
    CHECK(!cache.lookup("same1", "m4a").empty());
    CHECK(!cache.lookup("same1", "flac").empty());
    CHECK(cache.is_cached("same1", "m4a"));
    CHECK(cache.is_cached("same1", "flac"));
    CHECK(!cache.is_cached("same1", "ogg"));
  }

  // cache.rs::legacy_index_is_migrated_to_composite_keys
  {
    const std::string dir = temp_dir("cache-legacy");
    write_file((fs::path(dir) / "index.json").string(),
               R"({"entries":{"legacy1":{"bytes":4,"last_used":10,"ext":"m4a","seq":1}}})");
    write_file((fs::path(dir) / "legacy1.m4a").string(), "data");
    TrackCache cache(dir, 1 << 20);
    CHECK(cache.is_cached("legacy1", "m4a"));
    CHECK_EQ(cache.stats().bytes, 4ULL);
    CHECK_EQ(cache.stats().entries, 1U);
    CHECK(!cache.lookup("legacy1", "m4a").empty());
  }

  // Orphan sweep: an entry whose file vanished is dropped on open.
  {
    const std::string dir = temp_dir("cache-orphan");
    write_file((fs::path(dir) / "index.json").string(),
               R"({"entries":{"gone1.m4a":{"bytes":4,"last_used":10,"ext":"m4a","seq":1}}})");
    write_file((fs::path(dir) / "leftover.part").string(), "partial");
    TrackCache cache(dir, 1 << 20);
    CHECK_EQ(cache.stats().entries, 0U);
    CHECK(!fs::exists(fs::path(dir) / "leftover.part"));
  }

  // clear_all frees the bytes it deleted.
  {
    const std::string dir = temp_dir("cache-clear");
    TrackCache cache(dir, 1 << 20);
    write_file(cache.path_for("x1", "m4a"), "12345678");
    cache.record("x1", "m4a", 8);
    CHECK_EQ(cache.clear_all(), 8ULL);
    CHECK_EQ(cache.stats().entries, 0U);
    CHECK(!fs::exists(cache.path_for("x1", "m4a")));
  }
}

void test_prefs() {
  CHECK_EQ(cache_cap_bytes(5), 5ULL * 1024 * 1024 * 1024);
  CHECK_EQ(cache_cap_bytes(10), 10ULL * 1024 * 1024 * 1024);
  CHECK_EQ(cache_cap_bytes(7), 5ULL * 1024 * 1024 * 1024);  // not a choice -> default
  CHECK(valid_cache_choice(10));
  CHECK(!valid_cache_choice(3));

  const std::string dir = temp_dir("prefs");
  PrefsStore store((fs::path(dir) / "settings.json").string());
  const Prefs defaults = store.load();
  CHECK_EQ(defaults.volume, 0.7f);
  CHECK_EQ(defaults.cache_limit_gb, 5ULL);
  CHECK(defaults.ambient_artwork);

  Prefs custom = defaults;
  custom.volume = 0.35f;
  custom.cache_limit_gb = 10;
  custom.draggable_waveforms = true;
  CHECK(store.save(custom));
  const Prefs loaded = store.load();
  CHECK_EQ(loaded.volume, 0.35f);
  CHECK_EQ(loaded.cache_limit_gb, 10ULL);
  CHECK(loaded.draggable_waveforms);
}

void test_tail() {
  // stream.rs::tail_file_waits_for_bytes_then_reports_the_end
  const std::string dir = temp_dir("tail");
  const std::string path = (fs::path(dir) / "track.part").string();
  write_file(path, "abc");

  auto tail = Tail::create();
  tail->advance(3);
  auto file = TailFile::open(path, tail);
  CHECK(file.has_value());

  char head[3] = {0};
  CHECK_EQ(file->read(head, 3), 3U);
  CHECK(std::string(head, 3) == "abc");

  // Reader is parked on an empty tail while more bytes land.
  std::thread writer([tail, path] {
    std::this_thread::sleep_for(std::chrono::milliseconds(60));
    std::FILE* f = std::fopen(path.c_str(), "ab");
    if (f != nullptr) {
      std::fwrite("de", 1, 2, f);
      std::fclose(f);
    }
    tail->advance(5);
    tail->finish();
  });

  std::string rest;
  char buf[8];
  for (;;) {
    const std::size_t n = file->read(buf, sizeof(buf));
    if (n == 0) break;
    rest.append(buf, n);
  }
  writer.join();
  CHECK_EQ(rest, std::string("de"));
  CHECK(tail->is_done());
}

void test_ring() {
  // stream.rs::a_starved_ring_yields_silence_and_a_finished_one_ends
  Ring ring(8000, 1);
  ring.push(0.5f);
  float out[4] = {0, 0, 0, 0};
  bool ended = false;
  CHECK_EQ(ring.pop_into(out, 1, &ended), 1U);
  CHECK_EQ(out[0], 0.5f);
  CHECK(!ended);

  // Starved but not finished: no samples, no end.
  CHECK_EQ(ring.pop_into(out, 1, &ended), 0U);
  CHECK(!ended);

  ring.finish();
  CHECK_EQ(ring.pop_into(out, 1, &ended), 0U);
  CHECK(ended);
  CHECK_EQ(ring.capacity(), 8000U * 20U);
}

void test_model() {
  // player.rs::from_snapshot_parses_thumb_and_album
  const Json full = Json::parse(R"({
    "videoId":"abc123_def","title":"Song","artist":"Artist","album":"ALB",
    "duration":181.0,"thumb":"https://i.ytimg.com/vi/abc123_def/maxresdefault.jpg"})");
  auto t = track_from_snapshot(full);
  CHECK(t.has_value());
  CHECK_EQ(t->thumb, std::string("https://i.ytimg.com/vi/abc123_def/maxresdefault.jpg"));
  CHECK_EQ(t->album, std::string("ALB"));
  CHECK_EQ(t->duration, 181.0);

  const Json bare = Json::parse(R"({"videoId":"abc123_def","title":"Song"})");
  auto b = track_from_snapshot(bare);
  CHECK(b.has_value());
  CHECK(b->thumb.empty());
  CHECK(b->album.empty());
  CHECK_EQ(b->title, std::string("Song"));

  const Json no_title = Json::parse(R"({"videoId":"abc123_def"})");
  auto n = track_from_snapshot(no_title);
  CHECK(n.has_value());
  CHECK_EQ(n->title, std::string("Unknown"));

  CHECK(!track_from_snapshot(Json::parse(R"({"title":"no id"})")).has_value());
  CHECK(!track_from_snapshot(Json::parse(R"({"videoId":"bad id"})")).has_value());
  CHECK(!track_from_snapshot(Json::parse("null")).has_value());
}

void test_spotify() {
  // Spotify CSV export shape.
  const std::string csv =
      "\xEF\xBB\xBF" "Track Name,Artist Name(s),Album Name,Track Duration (ms)\n"
      "\"Song, One\",\"Artist A\",Album X,201000\n"
      "Song Two,Artist B,Album Y,3:21\n"
      "Song One,artist a,Album X,201000\n";
  auto imported = parse_playlist_export(csv);
  CHECK_EQ(imported.rows.size(), 2U);  // third row deduped against the first
  CHECK_EQ(imported.rows[0].title, std::string("Song, One"));
  CHECK_EQ(imported.rows[0].artist, std::string("Artist A"));
  CHECK_EQ(imported.rows[0].dur_secs, 201.0);
  CHECK_EQ(imported.rows[1].dur_secs, 201.0);

  // Plain "Artist - Title" list with a header line.
  auto plain = parse_playlist_export("Artist - Title\nDaft Punk - Aerodynamic\n");
  CHECK_EQ(plain.rows.size(), 1U);
  CHECK_EQ(plain.rows[0].artist, std::string("Daft Punk"));
  CHECK_EQ(plain.rows[0].title, std::string("Aerodynamic"));

  // JSON array.
  auto js = parse_playlist_export(R"([{"name":"Track A","artists":[{"name":"A"},{"name":"B"}],"duration_ms":95000}])");
  CHECK_EQ(js.rows.size(), 1U);
  CHECK_EQ(js.rows[0].artist, std::string("A, B"));
  CHECK_EQ(js.rows[0].dur_secs, 95.0);

  CHECK_EQ(spotify_to_seconds("1:02:03"), 3723.0);
  CHECK_EQ(spotify_to_seconds("0:45"), 45.0);
  CHECK_EQ(spotify_to_seconds("garbage"), 0.0);

  // Empty input is not an error.
  auto none = parse_playlist_export("   ");
  CHECK(none.rows.empty());
}

void test_lyrics() {
  const std::string lrc =
      "[ar:Someone]\n[00:12.50]First line\n[00:20.00][01:00.00]Chorus\n[00:30.5]Third\n";
  auto lyrics = Lyrics::parse(lrc);
  CHECK(lyrics.synced());
  CHECK_EQ(lyrics.lines().size(), 4U);  // the repeated chorus counts twice
  CHECK_EQ(lyrics.lines()[0].time, 12.5);
  CHECK_EQ(lyrics.active_index(0.0), -1);
  CHECK_EQ(lyrics.active_index(12.5), 0);
  CHECK_EQ(lyrics.active_index(19.9), 0);
  CHECK_EQ(lyrics.active_index(20.0), 1);
  CHECK_EQ(lyrics.active_index(30.5), 2);
  CHECK_EQ(lyrics.active_index(59.0), 2);
  CHECK_EQ(lyrics.active_index(60.0), 3);
  CHECK_EQ(lyrics.active_index(9999.0), 3);

  CHECK(Lyrics::parse("no timestamps here").empty());
}

void test_waveform() {
  // Two frames of stereo, then a loud one.
  const float samples[] = {0.1f, -0.1f, 0.5f, -0.5f, 1.0f, 0.0f, 0.25f, 0.25f};
  auto w = compute_peaks(samples, 8, 2, 2, 4.0);
  CHECK_EQ(w.peaks.size(), 2U);
  CHECK_EQ(w.duration_secs, 4.0);
  CHECK(w.peaks[0] > 0.0f);
  CHECK_EQ(w.peaks[1], 1.0f);  // normalised to the loudest bucket

  CHECK_EQ(seek_seconds_from_x(0.0, 200.0, 240.0), 0.0);
  CHECK_EQ(seek_seconds_from_x(100.0, 200.0, 240.0), 120.0);
  CHECK_EQ(seek_seconds_from_x(400.0, 200.0, 240.0), 240.0);  // clamped
  CHECK_EQ(seek_seconds_from_x(10.0, 0.0, 240.0), 0.0);
}

void test_download() {
  // 2.5 MB payload: exercises three range requests and the final short chunk.
  std::string payload(2500 * 1024, '\0');
  for (std::size_t i = 0; i < payload.size(); ++i) {
    payload[i] = static_cast<char>('a' + (i % 26));
  }

  {
    auto transport = std::make_shared<MockTransport>(payload);
    ApiClient api(transport, "https://example.test/", "esm-test/1.0");
    const std::string dir = temp_dir("download");
    const std::string dest = (fs::path(dir) / "track.m4a").string();

    std::vector<std::uint64_t> progress;
    std::optional<std::uint64_t> seen_total;
    auto res = api.download_ranged("/api/stream/abc?codec=aac", dest,
                                   [&](std::uint64_t written, std::optional<std::uint64_t> total) {
                                     progress.push_back(written);
                                     if (total) seen_total = total;
                                   },
                                   nullptr);
    CHECK(res.ok());
    if (res.ok()) CHECK_EQ(res.value(), payload.size());
    CHECK_EQ(read_file(dest), payload);
    CHECK(!fs::exists(fs::path(dir) / "track.part"));  // .part renamed away
    CHECK(progress.size() > 1);
    CHECK(seen_total.has_value() && *seen_total == payload.size());
    CHECK(transport->calls() >= 3);
  }

  // A server that ignores Range mid-download must fail loudly instead of
  // writing the whole file again from offset 1 MiB.
  {
    auto transport = std::make_shared<MockTransport>(payload, MockTransport::Mode::kRangeThenIgnore);
    ApiClient api(transport, "https://example.test", "esm-test/1.0");
    const std::string dir = temp_dir("download-ignore");
    const std::string dest = (fs::path(dir) / "track.m4a").string();
    auto res = api.download_ranged("/x", dest, nullptr, nullptr);
    CHECK(!res.ok());
    if (!res.ok()) CHECK(res.error().find("Range") != std::string::npos);
    CHECK(!fs::exists(dest));
    CHECK(!fs::exists(fs::path(dir) / "track.part"));
  }

  // Cancellation removes the partial file.
  {
    auto transport = std::make_shared<MockTransport>(payload);
    ApiClient api(transport, "https://example.test", "esm-test/1.0");
    const std::string dir = temp_dir("download-cancel");
    const std::string dest = (fs::path(dir) / "track.m4a").string();
    CancelToken cancel;
    cancel.cancel();
    auto res = api.download_ranged("/x", dest, nullptr, &cancel);
    CHECK(!res.ok());
    CHECK(!fs::exists(dest));
  }

  // 200 responses (no range support at all) still complete.
  {
    auto transport = std::make_shared<MockTransport>("short-payload", MockTransport::Mode::kIgnoreRange);
    ApiClient api(transport, "https://example.test", "esm-test/1.0");
    const std::string dir = temp_dir("download-200");
    const std::string dest = (fs::path(dir) / "t.m4a").string();
    auto res = api.download_ranged("/x", dest, nullptr, nullptr);
    CHECK(res.ok());
    CHECK_EQ(read_file(dest), std::string("short-payload"));
  }
}

void test_api_client() {
  auto transport = std::make_shared<MockTransport>(R"({"ok":true})", MockTransport::Mode::kIgnoreRange);
  ApiClient api(transport, "https://esmeringhoy.pages.dev///", "esm-test/1.0");
  CHECK_EQ(api.base_url(), std::string("https://esmeringhoy.pages.dev"));

  api.set_token(std::string("tok"));
  CHECK(api.token().has_value() && *api.token() == "tok");
  api.set_token(std::nullopt);
  CHECK(!api.token().has_value());

  auto res = api.get("/api/health");
  CHECK(res.ok());
  CHECK_EQ(res.value().status, 200);
  CHECK(res.value().json.contains("ok"));
}

}  // namespace

int main() {
  test_common();
  test_versions();
  test_cache();
  test_prefs();
  test_tail();
  test_ring();
  test_model();
  test_spotify();
  test_lyrics();
  test_waveform();
  test_download();
  test_api_client();

  std::printf("\n%d checks, %d failure(s)\n", g_checks, g_failures);
  return g_failures == 0 ? 0 : 1;
}
