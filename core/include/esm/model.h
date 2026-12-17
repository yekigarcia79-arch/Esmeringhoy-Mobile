// Port of engine/player.rs::PlayingTrack.
#pragma once

#include <optional>
#include <string>

#include "json.hpp"

namespace esm {

struct Track {
  std::string video_id;
  std::string title;
  std::string artist;
  std::string album;
  double duration = 0.0;
  std::string thumb;

  bool empty() const { return video_id.empty(); }
};

// Mirrors PlayingTrack::from_snapshot_current: requires a valid videoId,
// defaults the title to "Unknown", accepts duration or durationSec.
std::optional<Track> track_from_snapshot(const nlohmann::json& value);

nlohmann::json track_to_json(const Track& track);

}  // namespace esm
