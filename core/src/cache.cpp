// Port of desktop/src-tauri/src/cache.rs.
#include "esm/cache.h"

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <system_error>

#include "esm/common.h"
#include "json.hpp"

namespace fs = std::filesystem;
using nlohmann::json;

namespace esm {
namespace {

constexpr const char* kIndexName = "index.json";

bool has_extension(const std::string& key) { return key.find('.') != std::string::npos; }

}  // namespace

std::string cache_key_for(const std::string& video_id, const std::string& ext) {
  return video_id + "." + ext;
}

bool cache_split_key(const std::string& key, std::string* id, std::string* ext) {
  const std::size_t dot = key.rfind('.');
  if (dot == std::string::npos) return false;
  *id = key.substr(0, dot);
  *ext = key.substr(dot + 1);
  return true;
}

TrackCache::TrackCache(std::string root, std::uint64_t max_bytes)
    : root_(std::move(root)), max_bytes_(max_bytes), seq_(1) {
  std::error_code ec;
  fs::create_directories(root_, ec);

  const fs::path index_path = fs::path(root_) / kIndexName;
  std::ifstream in(index_path, std::ios::binary);
  if (in) {
    std::string body((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    json parsed = json::parse(body, nullptr, /*allow_exceptions=*/false);
    if (parsed.is_object() && parsed.contains("entries") && parsed["entries"].is_object()) {
      for (auto it = parsed["entries"].begin(); it != parsed["entries"].end(); ++it) {
        const json& v = it.value();
        if (!v.is_object()) continue;
        CacheEntry e;
        e.bytes = v.value("bytes", 0ULL);
        e.last_used = v.value("last_used", 0ULL);
        e.ext = v.value("ext", std::string{});
        e.seq = v.value("seq", 0ULL);
        if (e.ext.empty()) continue;
        // Migrate the pre-FLAC index: a bare video id key becomes composite.
        const std::string key = has_extension(it.key()) ? it.key() : cache_key_for(it.key(), e.ext);
        entries_[key] = e;
      }
    }
  }

  seq_ = next_seq_hint_locked();
  sweep_orphans_locked();
}

std::uint64_t TrackCache::next_seq_hint_locked() const {
  std::uint64_t max_seq = 0;
  for (const auto& kv : entries_) max_seq = std::max(max_seq, kv.second.seq);
  return max_seq + 1;
}

CacheStats TrackCache::stats() const {
  std::lock_guard<std::mutex> lock(mu_);
  CacheStats s;
  s.entries = entries_.size();
  for (const auto& kv : entries_) s.bytes += kv.second.bytes;
  return s;
}

std::uint64_t TrackCache::total_bytes() const { return stats().bytes; }

std::uint64_t TrackCache::cap() const {
  std::lock_guard<std::mutex> lock(mu_);
  return max_bytes_;
}

std::string TrackCache::index_path() const { return (fs::path(root_) / kIndexName).string(); }

void TrackCache::set_cap(std::uint64_t bytes) {
  std::lock_guard<std::mutex> lock(mu_);
  max_bytes_ = std::max<std::uint64_t>(bytes, 1);
  evict_to_cap_locked();
  persist_locked();
}

std::string TrackCache::path_for(const std::string& video_id, const std::string& ext) const {
  return (fs::path(root_) / (video_id + "." + ext)).string();
}

void TrackCache::remove(const std::string& video_id, const std::string& ext) {
  std::lock_guard<std::mutex> lock(mu_);
  const std::string key = cache_key_for(video_id, ext);
  auto it = entries_.find(key);
  if (it == entries_.end()) return;
  std::error_code ec;
  fs::remove(fs::path(root_) / key, ec);
  entries_.erase(it);
  persist_locked();
}

bool TrackCache::is_cached(const std::string& video_id, const std::string& ext) const {
  std::lock_guard<std::mutex> lock(mu_);
  auto it = entries_.find(cache_key_for(video_id, ext));
  if (it == entries_.end()) return false;
  std::error_code ec;
  return fs::is_regular_file(fs::path(root_) / (video_id + "." + it->second.ext), ec);
}

std::string TrackCache::lookup(const std::string& video_id, const std::string& ext) {
  std::lock_guard<std::mutex> lock(mu_);
  const std::string key = cache_key_for(video_id, ext);
  auto it = entries_.find(key);
  if (it == entries_.end()) return {};
  const fs::path p = fs::path(root_) / (video_id + "." + it->second.ext);
  std::error_code ec;
  if (!fs::is_regular_file(p, ec)) return {};

  it->second.last_used = now_secs();
  it->second.seq = seq_++;
  persist_locked();
  return p.string();
}

void TrackCache::record(const std::string& video_id, const std::string& ext, std::uint64_t bytes) {
  {
    std::lock_guard<std::mutex> lock(mu_);
    CacheEntry e;
    e.bytes = bytes;
    e.last_used = now_secs();
    e.ext = ext;
    e.seq = seq_++;
    entries_[cache_key_for(video_id, ext)] = e;
    evict_to_cap_locked();
    persist_locked();
  }
}

std::uint64_t TrackCache::clear_all() {
  std::lock_guard<std::mutex> lock(mu_);
  std::uint64_t freed = 0;
  std::vector<std::string> kept;
  for (const auto& kv : entries_) {
    std::string id, ext;
    if (!cache_split_key(kv.first, &id, &ext)) {
      id = kv.first;
      ext = kv.second.ext;
    }
    const fs::path p = fs::path(root_) / (id + "." + ext);
    std::error_code ec;
    const bool removed = fs::remove(p, ec);
    if (removed) {
      freed += kv.second.bytes;
    } else if (fs::is_regular_file(p, ec)) {
      kept.push_back(kv.first);  // still on disk: keep tracking it
    }
  }
  for (auto it = entries_.begin(); it != entries_.end();) {
    if (std::find(kept.begin(), kept.end(), it->first) == kept.end()) {
      it = entries_.erase(it);
    } else {
      ++it;
    }
  }
  persist_locked();
  return freed;
}

void TrackCache::evict_to_cap_locked() {
  for (;;) {
    std::uint64_t total = 0;
    for (const auto& kv : entries_) total += kv.second.bytes;
    if (total <= max_bytes_) return;
    if (entries_.empty()) return;

    auto oldest = entries_.begin();
    for (auto it = entries_.begin(); it != entries_.end(); ++it) {
      const CacheEntry& a = it->second;
      const CacheEntry& b = oldest->second;
      if (a.last_used < b.last_used || (a.last_used == b.last_used && a.seq < b.seq)) oldest = it;
    }
    const std::string key = oldest->first;
    std::string id, ext;
    if (!cache_split_key(key, &id, &ext)) {
      id = key;
      ext = oldest->second.ext;
    }
    std::error_code ec;
    fs::remove(fs::path(root_) / (id + "." + ext), ec);
    entries_.erase(oldest);
    persist_locked();
  }
}

void TrackCache::sweep_orphans_locked() {
  std::error_code ec;
  for (fs::directory_iterator it(root_, ec), end; !ec && it != end; it.increment(ec)) {
    const fs::path p = it->path();
    if (p.extension() == ".part") {
      std::error_code rm;
      fs::remove(p, rm);
    }
  }

  bool changed = false;
  for (auto it = entries_.begin(); it != entries_.end();) {
    std::string id, ext;
    if (!cache_split_key(it->first, &id, &ext)) {
      id = it->first;
      ext = it->second.ext;
    }
    std::error_code file_ec;
    const bool ok = valid_track_id(id) &&
                    fs::is_regular_file(fs::path(root_) / (id + "." + ext), file_ec);
    if (!ok) {
      it = entries_.erase(it);
      changed = true;
    } else {
      ++it;
    }
  }
  if (changed) persist_locked();
}

void TrackCache::persist_locked() const {
  json doc;
  doc["entries"] = json::object();
  for (const auto& kv : entries_) {
    doc["entries"][kv.first] = {
        {"bytes", kv.second.bytes},
        {"last_used", kv.second.last_used},
        {"ext", kv.second.ext},
        {"seq", kv.second.seq},
    };
  }
  const fs::path path = fs::path(root_) / kIndexName;
  const fs::path tmp = path.string() + ".tmp";
  std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
  if (!out) return;
  out << doc.dump();
  out.flush();
  out.close();
  std::error_code ec;
  fs::rename(tmp, path, ec);
  if (ec) {
    std::error_code ignored;
    fs::remove(tmp, ignored);
  }
}

}  // namespace esm
