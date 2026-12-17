// Port of desktop/src-tauri/src/state.rs.
#include "esm/prefs.h"

#include <filesystem>
#include <fstream>
#include <system_error>

#include "esm/common.h"
#include "json.hpp"

namespace fs = std::filesystem;
using nlohmann::json;

namespace esm {
namespace {

bool in_choices(std::uint64_t gb) {
  for (std::uint64_t choice : kCacheGbChoices) {
    if (choice == gb) return true;
  }
  return false;
}

}  // namespace

bool valid_cache_choice(std::uint64_t gb) { return in_choices(gb); }

std::uint64_t cache_cap_bytes(std::uint64_t gb) {
  const std::uint64_t chosen = in_choices(gb) ? gb : kDefaultCacheGb;
  return chosen * 1024ULL * 1024ULL * 1024ULL;
}

json prefs_to_json(const Prefs& p) {
  return json{
      {"volume", p.volume},
      {"cache_limit_gb", p.cache_limit_gb},
      {"auto_update_check", p.auto_update_check},
      {"ambient_artwork", p.ambient_artwork},
      {"reduce_motion", p.reduce_motion},
      {"draggable_waveforms", p.draggable_waveforms},
      {"dynamic_island_enabled", p.dynamic_island_enabled},
      {"discord_rpc_enabled", p.discord_rpc_enabled},
      {"discord_client_id", p.discord_client_id},
      {"discord_large_image_key", p.discord_large_image_key},
      {"discord_small_image_key", p.discord_small_image_key},
  };
}

Prefs prefs_from_json(const json& doc) {
  Prefs p;  // defaults first, then overlay whatever the file provides
  if (!doc.is_object()) return p;

  if (doc.contains("volume") && doc["volume"].is_number()) {
    float v = doc["volume"].get<float>();
    if (v < 0.0f) v = 0.0f;
    if (v > 1.0f) v = 1.0f;
    p.volume = v;
  }
  if (doc.contains("cache_limit_gb") && doc["cache_limit_gb"].is_number_unsigned()) {
    const auto gb = doc["cache_limit_gb"].get<std::uint64_t>();
    p.cache_limit_gb = in_choices(gb) ? gb : kDefaultCacheGb;
  }
  const auto flag = [&doc](const char* key, bool fallback) {
    return doc.contains(key) && doc[key].is_boolean() ? doc[key].get<bool>() : fallback;
  };
  p.auto_update_check = flag("auto_update_check", p.auto_update_check);
  p.ambient_artwork = flag("ambient_artwork", p.ambient_artwork);
  p.reduce_motion = flag("reduce_motion", p.reduce_motion);
  p.draggable_waveforms = flag("draggable_waveforms", p.draggable_waveforms);
  p.dynamic_island_enabled = flag("dynamic_island_enabled", p.dynamic_island_enabled);
  p.discord_rpc_enabled = flag("discord_rpc_enabled", p.discord_rpc_enabled);

  const auto str = [&doc](const char* key, const std::string& fallback) {
    return doc.contains(key) && doc[key].is_string() ? doc[key].get<std::string>() : fallback;
  };
  p.discord_client_id = str("discord_client_id", p.discord_client_id);
  p.discord_large_image_key = str("discord_large_image_key", p.discord_large_image_key);
  p.discord_small_image_key = str("discord_small_image_key", p.discord_small_image_key);
  return p;
}

PrefsStore::PrefsStore(std::string path) : path_(std::move(path)) {}

Prefs PrefsStore::load() const {
  std::lock_guard<std::mutex> lock(mu_);
  std::ifstream in(path_, std::ios::binary);
  if (!in) return Prefs{};
  std::string body((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  json doc = json::parse(body, nullptr, /*allow_exceptions=*/false);
  if (doc.is_discarded()) return Prefs{};
  return prefs_from_json(doc);
}

bool PrefsStore::save(const Prefs& prefs) {
  std::lock_guard<std::mutex> lock(mu_);
  std::error_code ec;
  const fs::path path(path_);
  if (path.has_parent_path()) fs::create_directories(path.parent_path(), ec);

  const std::string tmp = path_ + ".tmp";
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    if (!out) return false;
    out << prefs_to_json(prefs).dump(2);
    out.flush();
    if (!out) return false;
  }
  fs::rename(tmp, path, ec);
  if (ec) {
    std::error_code ignored;
    fs::remove(tmp, ignored);
    return false;
  }
  return true;
}

}  // namespace esm
