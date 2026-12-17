// Port of desktop/src-tauri/src/engine/player.rs (Engine).
//
// Behaviour preserved:
//  - one load at a time; a duplicate request for the track already loading is
//    dropped, a different one is queued as `pending` and played after;
//  - playback order: cached file, then stream-while-downloading, then
//    fetch-the-whole-file (for servers that ignore Range);
//  - a generation counter invalidates every in-flight download, ticker and
//    decoder the moment another track takes over;
//  - seek clamps to duration - 0.5 s and arms a 100 ms auto-advance
//    suppression so a near-end seek cannot fire a spurious "ended";
//  - the server decides what plays next: POST /api/cmd {"cmd":"ended"}.
//
// Deviations from the Rust engine, both deliberate:
//  - file playback also runs through the decode thread and ring buffer instead
//    of appending a decoder straight to rodio. Position, pause, seek and
//    end-of-track behave the same and there is a single audio path;
//  - the ticker is one long-lived thread rather than one per track, so a track
//    ending inside it cannot deadlock trying to join itself.
#pragma once

#include <atomic>
#include <chrono>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

#include "esm/api.h"
#include "esm/audio_out.h"
#include "esm/cache.h"
#include "esm/decoder.h"
#include "esm/model.h"
#include "esm/queue.h"
#include "esm/ring.h"
#include "esm/tail.h"

namespace esm {

constexpr int kTickMs = 400;
constexpr double kSeekEndGuardSecs = 0.5;
constexpr int kUserSeekSuppressMs = 100;

// Event names, identical to the Rust engine so the UI keeps its vocabulary.
constexpr const char* kEventPosition = "player:position";
constexpr const char* kEventLoading = "player:loading";
constexpr const char* kEventTrack = "player:track-changed";
constexpr const char* kEventError = "player:error";
constexpr const char* kEventIdle = "player:idle";

struct EngineStateView {
  std::string state;  // idle | loading | playing | paused
  double pos = 0.0;
  double duration = 0.0;
  float volume = 0.0f;
  std::optional<Track> track;
};

class Engine {
 public:
  // (event_name, payload) — the JNI layer forwards these to Kotlin/RN.
  using EventFn = std::function<void(const std::string&, const Json&)>;

  Engine(ApiClient* api, TrackCache* cache, QueueClient* queue,
         std::unique_ptr<IAudioOutput> output, EventFn emit);
  ~Engine();

  Engine(const Engine&) = delete;
  Engine& operator=(const Engine&) = delete;

  float volume() const;
  void set_volume(float v);

  EngineStateView state() const;
  std::optional<Track> current() const;
  bool is_loading() const;

  // Blocking: call from a worker thread, never the UI thread.
  Status load_and_play(const Track& track);
  // Asks the server for the next/previous track, then loads it.
  Status play_next();
  Status play_previous();

  bool toggle_pause();
  Status seek(double secs);
  void stop();

 private:
  Status load_inner(const Track& track);
  Status stream_track(const Track& track, std::uint64_t generation);
  Status fetch_then_play(const Track& track, std::uint64_t generation);
  Status open_path(const Track& track, const std::string& path);
  void spawn_decoder(std::unique_ptr<IAudioDecoder> decoder, int rate, int channels);
  void ticker_loop();
  void on_track_ended(std::uint64_t generation);
  void teardown_playback();
  double position_locked() const;
  void emit(const std::string& name, const Json& payload);

  ApiClient* api_;
  TrackCache* cache_;
  QueueClient* queue_;
  std::unique_ptr<IAudioOutput> output_;
  EventFn emit_;

  mutable std::mutex mu_;
  std::optional<Track> current_;
  double duration_hint_ = 0.0;
  double base_pos_ = 0.0;
  float volume_ = 0.7f;
  bool loading_ = false;
  std::optional<std::string> active_;
  std::optional<Track> pending_;

  std::atomic<std::uint64_t> generation_{0};
  std::atomic<std::uint64_t> frames_out_{0};
  std::atomic<bool> stream_ended_{false};
  std::atomic<bool> decoder_cancel_{false};
  std::atomic<bool> ticker_stop_{false};

  std::atomic<bool> seek_request_{false};
  std::atomic<double> seek_target_{0.0};

  std::shared_ptr<Ring> ring_;
  std::shared_ptr<Tail> tail_;
  std::unique_ptr<TailFile> tail_file_;
  std::unique_ptr<IByteSource> source_;
  std::unique_ptr<IAudioDecoder> decoder_;
  std::thread decoder_thread_;
  std::thread download_thread_;
  std::thread ticker_thread_;
  int sample_rate_ = 44100;
  CancelToken download_cancel_;

  std::chrono::steady_clock::time_point suppress_until_{};
  bool suppress_armed_ = false;
};

}  // namespace esm
