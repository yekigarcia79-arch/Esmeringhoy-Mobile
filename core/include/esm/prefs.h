// Port of desktop/src-tauri/src/state.rs (Prefs + cache_cap_bytes).
#pragma once

#include <cstdint>
#include <mutex>
#include <string>

#include "json.hpp"

namespace esm {

constexpr std::uint64_t kDefaultCacheGb = 5;
constexpr std::uint64_t kCacheGbChoices[] = {5, 10};
constexpr float kDefaultVolume = 0.7f;

struct Prefs {
  float volume = kDefaultVolume;
  std::uint64_t cache_limit_gb = kDefaultCacheGb;
  bool auto_update_check = true;
  bool ambient_artwork = true;
  bool reduce_motion = false;
  bool draggable_waveforms = false;
  bool dynamic_island_enabled = true;  // Windows-only; kept for settings parity
  bool discord_rpc_enabled = false;    // Windows-only; kept for settings parity
  std::string discord_client_id = "1568194603189010562";
  std::string discord_large_image_key = "logo";
  std::string discord_small_image_key = "logo";
};

// 5 or 10 GB only; anything else falls back to the default, as in state.rs.
std::uint64_t cache_cap_bytes(std::uint64_t gb);
bool valid_cache_choice(std::uint64_t gb);

nlohmann::json prefs_to_json(const Prefs& prefs);
// Missing fields keep their default, mirroring serde's #[serde(default)].
Prefs prefs_from_json(const nlohmann::json& doc);

// Loads/saves settings.json with the same tmp-then-rename commit as state.rs.
class PrefsStore {
 public:
  explicit PrefsStore(std::string path);

  Prefs load() const;      // returns defaults when the file is absent or corrupt
  bool save(const Prefs&); // false on write failure
  const std::string& path() const { return path_; }

 private:
  std::string path_;
  mutable std::mutex mu_;
};

}  // namespace esm
