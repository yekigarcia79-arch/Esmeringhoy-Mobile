// Transport commands.
//
// The Esmeringhoy backend owns the queue: the client never reorders it
// locally, it reports what happened and plays whatever the server names next.
// Ported from engine/player.rs::on_track_ended and commands.rs (cmd bodies).
#pragma once

#include <optional>
#include <string>

#include "esm/api.h"
#include "esm/model.h"

namespace esm {

class QueueClient {
 public:
  explicit QueueClient(ApiClient* api) : api_(api) {}

  // POST /api/cmd {"cmd": ...}. `extra` is merged into the body.
  Result<ApiResponse> send(const std::string& cmd, const Json& extra = Json::object());

  // Reports that the current track finished; returns the next track the
  // server picked, or nullopt when the queue is exhausted.
  Result<std::optional<Track>> report_ended();

  Result<ApiResponse> next(double pos, double duration);
  Result<ApiResponse> prev();
  Result<ApiResponse> toggle_play();
  Result<ApiResponse> set_transport(const std::string& state);

  // Extracts "current" from a command response.
  static std::optional<Track> current_from(const ApiResponse& response);

 private:
  ApiClient* api_;
};

}  // namespace esm
