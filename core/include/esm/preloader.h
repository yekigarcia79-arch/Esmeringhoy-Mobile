// Port of desktop/src-tauri/src/preload.rs (smart queue pre-downloading).
//
// The frontend hands over the upcoming queue once ~40 s remain on the current
// track. Tracks are fetched in queue order (next track first) with a small
// concurrency budget, written straight into the shared TrackCache so playback
// finds them there, and reported per-track for the queue UI.
#pragma once

#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "esm/api.h"
#include "esm/cache.h"
#include "esm/model.h"

namespace esm {

constexpr std::size_t kPreloadConcurrency = 2;
constexpr std::size_t kPreloadMaxTargets = 8;
constexpr std::uint64_t kPreloadMinFreeCache = 64ULL * 1024 * 1024;

enum class PreloadStatus { kWaiting, kDownloading, kDone, kCached, kFailed, kFull };

const char* preload_status_name(PreloadStatus status);

struct PreloadEntry {
  std::string video_id;
  PreloadStatus status = PreloadStatus::kWaiting;
};

struct PreloadCore;

class Preloader {
 public:
  using StatusFn = std::function<void(const PreloadEntry&)>;

  Preloader(ApiClient* api, TrackCache* cache, StatusFn on_status);

  // Replaces the target list. Work that left the queue is cancelled; in-flight
  // work that is still wanted is left alone.
  void set_targets(const std::vector<Track>& tracks);

  std::vector<PreloadEntry> status_snapshot() const;

 private:
  std::shared_ptr<PreloadCore> core_;
  StatusFn on_status_;
};

}  // namespace esm
