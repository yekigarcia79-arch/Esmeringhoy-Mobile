// Port of desktop/src-tauri/src/cache.rs (TrackCache).
//
// Behaviour preserved from the Rust engine:
//  - entries are keyed by "{videoId}.{ext}" so one track can hold both an
//    .m4a and a .flac copy;
//  - a legacy index keyed by bare video id is migrated on open;
//  - LRU eviction orders by (last_used, seq) and stops once total <= cap;
//  - `is_cached` never bumps the LRU position (the preloader depends on that);
//  - `lookup` does bump it, and persists;
//  - orphaned .part files are swept on open;
//  - the index is written to index.json via a .tmp rename.
#pragma once

#include <cstdint>
#include <map>
#include <mutex>
#include <string>
#include <vector>

namespace esm {

struct CacheEntry {
  std::uint64_t bytes = 0;
  std::uint64_t last_used = 0;
  std::string ext;
  std::uint64_t seq = 0;
};

struct CacheStats {
  std::uint64_t bytes = 0;
  std::size_t entries = 0;
};

class TrackCache {
 public:
  // Creates `root` if needed, loads and migrates index.json, sweeps orphans.
  TrackCache(std::string root, std::uint64_t max_bytes);

  CacheStats stats() const;
  std::uint64_t total_bytes() const;
  std::uint64_t cap() const;
  void set_cap(std::uint64_t bytes);  // clamps to >= 1, evicts, persists

  void remove(const std::string& video_id, const std::string& ext);
  std::string path_for(const std::string& video_id, const std::string& ext) const;

  bool is_cached(const std::string& video_id, const std::string& ext) const;
  // Returns the absolute path when a playable file exists, bumping LRU.
  std::string lookup(const std::string& video_id, const std::string& ext);
  void record(const std::string& video_id, const std::string& ext, std::uint64_t bytes);

  // Deletes every cached file. Returns the number of bytes freed.
  std::uint64_t clear_all();

  // Full path of index.json (exposed for diagnostics and tests).
  std::string index_path() const;

 private:
  void persist_locked() const;
  void evict_to_cap_locked();
  void sweep_orphans_locked();
  std::uint64_t next_seq_hint_locked() const;

  std::string root_;
  std::uint64_t max_bytes_;
  std::uint64_t seq_;
  mutable std::mutex mu_;
  std::map<std::string, CacheEntry> entries_;
};

// Port of cache.rs::key_for / split_key.
std::string cache_key_for(const std::string& video_id, const std::string& ext);
bool cache_split_key(const std::string& key, std::string* id, std::string* ext);

}  // namespace esm
