// Port of engine/player.rs::PlayingTrack.
#include "esm/model.h"

#include "esm/common.h"

namespace esm {

std::optional<Track> track_from_snapshot(const nlohmann::json& value) {
  if (!value.is_object()) return std::nullopt;
  if (!value.contains("videoId") || !value["videoId"].is_string()) return std::nullopt;

  Track t;
  t.video_id = value["videoId"].get<std::string>();
  if (!valid_track_id(t.video_id)) return std::nullopt;

  const auto str_or = [&value](const char* key, const std::string& fallback) {
    if (value.contains(key) && value[key].is_string()) return value[key].get<std::string>();
    return fallback;
  };
  t.title = str_or("title", "Unknown");
  t.artist = str_or("artist", "");
  t.album = str_or("album", "");
  t.thumb = str_or("thumb", "");

  const nlohmann::json* dur = nullptr;
  if (value.contains("duration") && value["duration"].is_number()) {
    dur = &value["duration"];
  } else if (value.contains("durationSec") && value["durationSec"].is_number()) {
    dur = &value["durationSec"];
  }
  if (dur != nullptr) t.duration = dur->get<double>();
  return t;
}

nlohmann::json track_to_json(const Track& t) {
  return nlohmann::json{
      {"videoId", t.video_id}, {"title", t.title},   {"artist", t.artist},
      {"album", t.album},      {"duration", t.duration}, {"thumb", t.thumb},
  };
}

}  // namespace esm
