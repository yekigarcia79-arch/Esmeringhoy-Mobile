// Port of desktop/src-tauri/src/preload.rs.
#include "esm/preloader.h"

#include <algorithm>
#include <filesystem>
#include <map>
#include <mutex>
#include <set>
#include <thread>

#include "esm/common.h"

namespace fs = std::filesystem;

namespace esm {

struct PreloadCore {
  ApiClient* api = nullptr;
  TrackCache* cache = nullptr;
  mutable std::mutex mu;
  std::vector<std::string> wanted;
  std::map<std::string, Track> tracks;
  std::set<std::string> active;
  std::map<std::string, std::shared_ptr<CancelToken>> cancel;
  std::map<std::string, PreloadStatus> status;
};

const char* preload_status_name(PreloadStatus status) {
  switch (status) {
    case PreloadStatus::kWaiting:
      return "waiting";
    case PreloadStatus::kDownloading:
      return "downloading";
    case PreloadStatus::kDone:
      return "done";
    case PreloadStatus::kCached:
      return "cached";
    case PreloadStatus::kFailed:
      return "failed";
    case PreloadStatus::kFull:
      return "full";
  }
  return "waiting";
}

namespace {

bool valid_download(const std::string& path) {
  // preload.rs::valid_download — an M4A container has 'ftyp' at offset 4.
  return looks_like_mp4(read_head(path, 12));
}

}  // namespace

Preloader::Preloader(ApiClient* api, TrackCache* cache, StatusFn on_status)
    : core_(std::make_shared<PreloadCore>()), on_status_(std::move(on_status)) {
  core_->api = api;
  core_->cache = cache;
}

void Preloader::set_targets(const std::vector<Track>& tracks) {
  auto core = core_;
  std::vector<std::pair<std::string, PreloadStatus>> to_emit;
  std::vector<Track> to_start;

  {
    std::lock_guard<std::mutex> lock(core->mu);

    std::vector<std::string> wanted;
    for (const auto& t : tracks) {
      if (t.video_id.empty()) continue;
      wanted.push_back(t.video_id);
      if (wanted.size() >= kPreloadMaxTargets) break;
    }
    if (wanted == core->wanted) return;  // already up to date

    // Cancel anything in flight that is no longer wanted.
    const std::set<std::string> keep(wanted.begin(), wanted.end());
    for (const auto& id : core->active) {
      if (keep.count(id) != 0) continue;
      auto it = core->cancel.find(id);
      if (it != core->cancel.end() && it->second) it->second->cancel();
      core->status[id] = PreloadStatus::kWaiting;
    }
    core->active.clear();

    core->wanted = wanted;
    core->tracks.clear();
    for (const auto& t : tracks) {
      if (!t.video_id.empty()) core->tracks[t.video_id] = t;
    }

    for (const auto& id : core->wanted) {
      core->status[id] = core->cache->is_cached(id, "m4a") ? PreloadStatus::kCached
                                                           : PreloadStatus::kWaiting;
    }
    for (auto it = core->status.begin(); it != core->status.end();) {
      if (keep.count(it->first) == 0) {
        it = core->status.erase(it);
      } else {
        ++it;
      }
    }

    // Respect the cache cap with headroom before starting anything.
    const std::uint64_t free_bytes =
        core->cache->cap() - std::min(core->cache->cap(), core->cache->total_bytes());
    if (free_bytes < kPreloadMinFreeCache) {
      for (auto& kv : core->status) {
        if (kv.second == PreloadStatus::kWaiting) kv.second = PreloadStatus::kFull;
      }
      for (const auto& kv : core->status) to_emit.emplace_back(kv.first, kv.second);
    } else {
      for (const auto& id : core->wanted) {
        if (core->status[id] != PreloadStatus::kWaiting) continue;
        if (core->active.size() >= kPreloadConcurrency) break;
        core->active.insert(id);
        auto cancel = std::make_shared<CancelToken>();
        core->cancel[id] = cancel;
        core->status[id] = PreloadStatus::kDownloading;
        to_start.push_back(core->tracks[id]);
        to_emit.emplace_back(id, PreloadStatus::kDownloading);
      }
    }
  }

  for (const auto& entry : to_emit) {
    if (on_status_) on_status_(PreloadEntry{entry.first, entry.second});
  }

  for (const auto& track : to_start) {
    auto cancel = core_->cancel[track.video_id];
    // Detached on purpose: the thread owns a shared_ptr to the core, so it
    // cannot outlive the state it touches even if the Preloader is destroyed
    // mid-download.
    std::thread([core, track, cancel, this] {
      const std::string dest = core->cache->path_for(track.video_id, "m4a");
      const std::string url = "/api/stream/" + track.video_id + "?codec=aac";
      auto res = core->api->download_ranged(url, dest, nullptr, cancel.get());

      PreloadStatus status = PreloadStatus::kFailed;
      if (res.ok()) {
        if (valid_download(dest)) {
          core->cache->record(track.video_id, "m4a", res.value());
          status = PreloadStatus::kDone;
        } else {
          std::error_code ec;
          fs::remove(dest, ec);
        }
      } else if (cancel->cancelled()) {
        status = PreloadStatus::kWaiting;
      }

      {
        std::lock_guard<std::mutex> lock(core->mu);
        core->active.erase(track.video_id);
        core->cancel.erase(track.video_id);
        const bool still_wanted =
            std::find(core->wanted.begin(), core->wanted.end(), track.video_id) !=
            core->wanted.end();
        if (still_wanted) core->status[track.video_id] = status;
      }
      if (on_status_) on_status_(PreloadEntry{track.video_id, status});
    }).detach();
  }
}

std::vector<PreloadEntry> Preloader::status_snapshot() const {
  std::lock_guard<std::mutex> lock(core_->mu);
  std::vector<PreloadEntry> out;
  out.reserve(core_->status.size());
  for (const auto& kv : core_->status) out.push_back(PreloadEntry{kv.first, kv.second});
  return out;
}

}  // namespace esm
