// Port of desktop/src-tauri/src/engine/player.rs.
#include "esm/engine.h"

#include <algorithm>
#include <cstring>
#include <filesystem>
#include <vector>

#include "esm/common.h"

namespace fs = std::filesystem;

namespace esm {
namespace {

constexpr std::size_t kDecodeFrames = 4096;
constexpr int kDecoderIdleMs = 15;
constexpr int kPrebufferWaitMs = 6000;
constexpr int kStallWaitMs = 180000;
constexpr std::uint64_t kProgressEmitBytes = 256 * 1024;

std::string part_path_for(const std::string& dest) {
  fs::path p(dest);
  p.replace_extension("part");
  return p.string();
}

}  // namespace

Engine::Engine(ApiClient* api, TrackCache* cache, QueueClient* queue,
               std::unique_ptr<IAudioOutput> output, EventFn emit)
    : api_(api), cache_(cache), queue_(queue), output_(std::move(output)), emit_(std::move(emit)) {
  if (output_) output_->set_volume(volume_);
  ticker_thread_ = std::thread([this] { ticker_loop(); });
}

Engine::~Engine() {
  stop();
  ticker_stop_.store(true);
  if (ticker_thread_.joinable()) ticker_thread_.join();
}

void Engine::emit(const std::string& name, const Json& payload) {
  if (emit_) emit_(name, payload);
}

float Engine::volume() const {
  std::lock_guard<std::mutex> lock(mu_);
  return volume_;
}

void Engine::set_volume(float v) {
  const float clamped = std::max(0.0f, std::min(1.0f, v));
  {
    std::lock_guard<std::mutex> lock(mu_);
    volume_ = clamped;
  }
  if (output_) output_->set_volume(clamped);
}

std::optional<Track> Engine::current() const {
  std::lock_guard<std::mutex> lock(mu_);
  return current_;
}

bool Engine::is_loading() const {
  std::lock_guard<std::mutex> lock(mu_);
  return loading_;
}

double Engine::position_locked() const {
  const double rate = sample_rate_ > 0 ? static_cast<double>(sample_rate_) : 44100.0;
  double pos = base_pos_ + static_cast<double>(frames_out_.load()) / rate;
  if (duration_hint_ > 0.0) pos = std::min(pos, duration_hint_);
  return std::max(0.0, pos);
}

EngineStateView Engine::state() const {
  EngineStateView view;
  std::lock_guard<std::mutex> lock(mu_);
  view.volume = volume_;
  view.duration = duration_hint_;
  view.pos = position_locked();
  view.track = current_;
  if (loading_) {
    view.state = "loading";
  } else if (!current_) {
    view.state = "idle";
  } else if (output_ && output_->is_playing()) {
    view.state = "playing";
  } else {
    view.state = "paused";
  }
  return view;
}

void Engine::teardown_playback() {
  decoder_cancel_.store(true);
  download_cancel_.cancel();
  if (download_thread_.joinable()) download_thread_.join();
  if (decoder_thread_.joinable()) decoder_thread_.join();
  decoder_.reset();
  source_.reset();
  tail_file_.reset();
  ring_.reset();
  tail_.reset();
  if (output_) output_->stop();
}

Status Engine::load_and_play(const Track& track) {
  {
    std::lock_guard<std::mutex> lock(mu_);
    if (loading_) {
      // The engine's own ended handler and the UI can both ask for the same
      // next track. Loading it twice replays the intro, so drop the duplicate
      // and queue anything genuinely different.
      if (active_.has_value() && *active_ == track.video_id) return Status::ok_status();
      pending_ = track;
      return Status::ok_status();
    }
    loading_ = true;
    active_ = track.video_id;
  }

  Track cur = track;
  for (;;) {
    const Status st = load_inner(cur);
    if (!st.ok()) emit(kEventError, Json{{"message", st.error()}});

    std::lock_guard<std::mutex> lock(mu_);
    if (pending_.has_value()) {
      cur = *pending_;
      pending_.reset();
      active_ = cur.video_id;
      continue;
    }
    loading_ = false;
    active_.reset();
    return Status::ok_status();
  }
}

Status Engine::load_inner(const Track& track) {
  emit(kEventLoading, Json{{"videoId", track.video_id}, {"progress", -1.0}});

  teardown_playback();
  const std::uint64_t gen = ++generation_;
  {
    std::lock_guard<std::mutex> lock(mu_);
    suppress_armed_ = false;
    base_pos_ = 0.0;
    duration_hint_ = 0.0;
  }
  frames_out_.store(0);
  stream_ended_.store(false);
  seek_request_.store(false);

  Status st = Status::fail("no audio source");
  const std::string cached = cache_->lookup(track.video_id, "m4a");
  if (!cached.empty()) {
    st = open_path(track, cached);
    if (!st.ok()) {
      cache_->remove(track.video_id, "m4a");
      st = stream_track(track, gen);
    }
  } else {
    st = stream_track(track, gen);
    // Streaming could not start: a server that ignores Range, or a header the
    // decoder will not take mid-file. Fetching the whole file is slower but
    // still plays.
    if (!st.ok()) st = fetch_then_play(track, gen);
  }

  if (!st.ok()) {
    if (gen == generation_.load()) stop();
    return st;
  }

  double duration = 0.0;
  {
    std::lock_guard<std::mutex> lock(mu_);
    current_ = track;
    if (duration_hint_ <= 0.0) duration_hint_ = std::max(0.0, track.duration);
    duration = duration_hint_;
  }
  emit(kEventTrack, Json{{"track", track_to_json(track)}, {"duration", duration}});
  return Status::ok_status();
}

Status Engine::open_path(const Track& track, const std::string& path) {
  std::FILE* file = std::fopen(path.c_str(), "rb");
  if (file == nullptr) return Status::fail("opening " + path);

  source_ = make_file_source(file);
  std::unique_ptr<IAudioDecoder> decoder = make_decoder_for(source_.get(), path);
  if (!decoder) {
    std::fclose(file);
    source_.reset();
    return Status::fail("could not decode that track (unsupported format)");
  }

  const double duration = decoder->duration_secs() > 0.0 ? decoder->duration_secs()
                                                         : std::max(0.0, track.duration);
  {
    std::lock_guard<std::mutex> lock(mu_);
    duration_hint_ = duration;
    base_pos_ = 0.0;
  }
  frames_out_.store(0);

  const int rate = decoder->sample_rate();
  const int channels = decoder->channels();
  if (rate <= 0 || channels <= 0) return Status::fail("decoder reported an invalid format");

  sample_rate_ = rate;
  decoder_ = std::move(decoder);
  spawn_decoder(nullptr, rate, channels);  // uses decoder_ member
  return Status::ok_status();
}

void Engine::spawn_decoder(std::unique_ptr<IAudioDecoder> decoder, int rate, int channels) {
  if (decoder) decoder_ = std::move(decoder);
  ring_ = std::make_shared<Ring>(rate, channels);
  stream_ended_.store(false);
  decoder_cancel_.store(false);

  // The sink pulls from the ring; a starved ring yields silence so a network
  // stall never tears down the output device.
  const std::size_t frame_samples = static_cast<std::size_t>(channels);
  if (output_) {
    output_->start(rate, channels, [this, frame_samples](float* dst, std::size_t frames) {
      const std::size_t want = frames * frame_samples;
      bool ended = false;
      const std::size_t got = ring_ ? ring_->pop_into(dst, want, &ended) : 0;
      if (got < want) std::memset(dst + got, 0, (want - got) * sizeof(float));
      frames_out_.fetch_add(got / frame_samples);
      if (ended) stream_ended_.store(true);
      return frames;
    });
  }

  decoder_thread_ = std::thread([this, channels] {
    std::vector<float> buf(kDecodeFrames * static_cast<std::size_t>(channels));
    while (!decoder_cancel_.load()) {
      if (seek_request_.exchange(false)) {
        if (decoder_) decoder_->seek(seek_target_.load());
        if (ring_) ring_->clear();
      }
      if (ring_ && ring_->is_full()) {
        std::this_thread::sleep_for(std::chrono::milliseconds(kDecoderIdleMs));
        continue;
      }
      if (!decoder_) break;
      const long frames = decoder_->read_frames(buf.data(), kDecodeFrames);
      if (frames <= 0) {
        if (ring_) ring_->finish();
        return;
      }
      const std::size_t samples = static_cast<std::size_t>(frames) *
                                  static_cast<std::size_t>(channels);
      for (std::size_t i = 0; i < samples; ++i) ring_->push(buf[i]);
    }
    if (ring_) ring_->finish();
  });
}

Status Engine::stream_track(const Track& track, std::uint64_t generation) {
  const std::string dest = cache_->path_for(track.video_id, "m4a");
  const std::string part = part_path_for(dest);
  std::error_code ec;
  fs::remove(part, ec);

  auto tail = Tail::create();
  tail_ = tail;
  download_cancel_.reset();

  const std::string url = "/api/stream/" + track.video_id + "?codec=aac";
  const std::string video_id = track.video_id;

  download_thread_ = std::thread([this, url, dest, part, tail, video_id, generation] {
    std::uint64_t last_emit = 0;
    const auto on_progress = [this, tail, video_id, generation,
                              &last_emit](std::uint64_t written,
                                          std::optional<std::uint64_t> total) {
      tail->advance(written);
      if (written - last_emit >= kProgressEmitBytes) {
        last_emit = written;
        if (generation != generation_.load()) return;
        const double progress =
            total.has_value() && *total > 0
                ? static_cast<double>(written) / static_cast<double>(*total)
                : -1.0;
        emit(kEventLoading, Json{{"videoId", video_id}, {"progress", progress}});
      }
    };

    auto res = api_->download_ranged(url, dest, on_progress, &download_cancel_);
    if (res.ok()) {
      cache_->record(video_id, "m4a", res.value());
      tail->finish();
    } else {
      std::error_code rm;
      fs::remove(part, rm);
      tail->fail(res.error());
    }
  });

  // Wait for enough bytes to open the container, at most six seconds.
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(kPrebufferWaitMs);
  while (tail->available() < kPrebufferBytes && !tail->is_done() &&
         std::chrono::steady_clock::now() < deadline) {
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
  }
  if (auto err = tail->error()) return Status::fail(*err);

  const bool ready = tail->available() >= kPrebufferBytes;
  if (!ready || tail->is_done()) {
    const auto stall_deadline =
        std::chrono::steady_clock::now() + std::chrono::milliseconds(kStallWaitMs);
    while (!tail->is_done() && std::chrono::steady_clock::now() < stall_deadline) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    if (auto err = tail->error()) return Status::fail(*err);
    if (!tail->is_done()) return Status::fail("the download stalled");
    return open_path(track, dest);
  }

  auto tail_file = TailFile::open(part, tail);
  if (!tail_file.has_value()) return Status::fail("opening the stream");
  tail_file_ = std::make_unique<TailFile>(std::move(*tail_file));
  source_ = make_tail_source(tail_file_.get());

  std::unique_ptr<IAudioDecoder> decoder = make_decoder_for(source_.get(), dest);
  if (!decoder) {
    const auto stall_deadline =
        std::chrono::steady_clock::now() + std::chrono::milliseconds(kStallWaitMs);
    while (!tail->is_done() && std::chrono::steady_clock::now() < stall_deadline) {
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
    }
    if (auto err = tail->error()) return Status::fail(*err);
    if (!tail->is_done()) return Status::fail("the download stalled");
    return open_path(track, dest);
  }

  const int rate = decoder->sample_rate();
  const int channels = decoder->channels();
  if (rate <= 0 || channels <= 0) return Status::fail("decoder reported an invalid format");
  sample_rate_ = rate;
  {
    std::lock_guard<std::mutex> lock(mu_);
    duration_hint_ = std::max(0.0, track.duration);
    base_pos_ = 0.0;
  }
  frames_out_.store(0);
  spawn_decoder(std::move(decoder), rate, channels);
  return Status::ok_status();
}

Status Engine::fetch_then_play(const Track& track, std::uint64_t generation) {
  const std::string dest = cache_->path_for(track.video_id, "m4a");
  const std::string url = "/api/stream/" + track.video_id + "?codec=aac";

  auto res = api_->download_ranged(url, dest, nullptr, &download_cancel_);
  if (!res.ok()) return Status::fail(res.error());
  if (generation != generation_.load()) return Status::fail("superseded");

  const std::string head = read_head(dest, 12);
  if (!looks_like_mp4(head)) {
    std::error_code ec;
    fs::remove(dest, ec);
    return Status::fail("downloaded file is not an M4A/AAC stream");
  }
  cache_->record(track.video_id, "m4a", res.value());
  return open_path(track, dest);
}

void Engine::ticker_loop() {
  while (!ticker_stop_.load()) {
    std::this_thread::sleep_for(std::chrono::milliseconds(kTickMs));
    if (ticker_stop_.load()) return;

    const std::uint64_t gen = generation_.load();
    double pos = 0.0;
    double duration = 0.0;
    std::string state_name;
    bool done = false;

    {
      std::lock_guard<std::mutex> lock(mu_);
      if (!current_.has_value()) continue;
      duration = duration_hint_;
      pos = position_locked();
      state_name = loading_ ? "loading" : ((output_ && output_->is_playing()) ? "playing" : "paused");
      done = stream_ended_.load() && (duration <= 1.0 || pos >= duration - 0.15);
    }

    emit(kEventPosition, Json{{"pos", pos}, {"duration", duration}, {"state", state_name}});
    if (!done) continue;

    bool suppressed = false;
    {
      std::lock_guard<std::mutex> lock(mu_);
      if (suppress_armed_) {
        suppress_armed_ = false;
        suppressed = std::chrono::steady_clock::now() <= suppress_until_;
      }
    }
    if (suppressed) {
      // A seek near the end can make the buffer look exhausted. Only treat it
      // as a real end when playback actually reached the end of the file.
      if (duration > 1.0 && pos < duration - kSeekEndGuardSecs) {
        if (output_) output_->pause();
        queue_->set_transport("paused");
        emit(kEventPosition, Json{{"pos", pos}, {"duration", duration}, {"state", "paused"}});
        continue;
      }
    }
    on_track_ended(gen);
    return;  // the load that follows installs a new generation
  }
}

void Engine::on_track_ended(std::uint64_t generation) {
  auto res = queue_->report_ended();
  if (generation != generation_.load()) return;

  if (!res.ok()) {
    emit(kEventError, Json{{"message", "network error: " + res.error()}});
    stop();
    return;
  }
  if (res.value().has_value()) {
    load_and_play(*res.value());
    return;
  }
  stop();
  emit(kEventIdle, Json{{"reason", "queue-exhausted"}});
}

Status Engine::play_next() {
  const EngineStateView view = state();
  auto res = queue_->next(view.pos, view.duration);
  if (!res.ok()) return Status::fail(res.error());
  auto track = QueueClient::current_from(res.value());
  if (!track.has_value()) {
    stop();
    emit(kEventIdle, Json{{"reason", "queue-exhausted"}});
    return Status::ok_status();
  }
  return load_and_play(*track);
}

Status Engine::play_previous() {
  auto res = queue_->prev();
  if (!res.ok()) return Status::fail(res.error());
  auto track = QueueClient::current_from(res.value());
  if (!track.has_value()) return Status::fail("the server has no previous track");
  return load_and_play(*track);
}

bool Engine::toggle_pause() {
  std::lock_guard<std::mutex> lock(mu_);
  if (!current_.has_value() || !output_) return false;
  if (output_->is_playing()) {
    output_->pause();
    return true;  // now paused
  }
  output_->resume();
  return false;  // now playing
}

Status Engine::seek(double secs) {
  std::lock_guard<std::mutex> lock(mu_);
  if (!current_.has_value()) return Status::fail("nothing is playing");
  double target = std::max(0.0, secs);
  if (duration_hint_ > 1.0) target = std::min(target, duration_hint_ - kSeekEndGuardSecs);

  base_pos_ = target;
  frames_out_.store(0);
  if (ring_) ring_->clear();
  seek_target_.store(target);
  seek_request_.store(true);

  // Swallow the spurious "ended" a near-end seek can produce.
  suppress_until_ = std::chrono::steady_clock::now() + std::chrono::milliseconds(kUserSeekSuppressMs);
  suppress_armed_ = true;
  stream_ended_.store(false);
  return Status::ok_status();
}

void Engine::stop() {
  teardown_playback();
  std::lock_guard<std::mutex> lock(mu_);
  current_.reset();
  duration_hint_ = 0.0;
  base_pos_ = 0.0;
  loading_ = false;
  active_.reset();
  pending_.reset();
  suppress_armed_ = false;
  frames_out_.store(0);
  stream_ended_.store(false);
  ++generation_;
}

}  // namespace esm
