// Ported from engine/player.rs::on_track_ended and commands.rs.
#include "esm/queue.h"

namespace esm {

Result<ApiResponse> QueueClient::send(const std::string& cmd, const Json& extra) {
  Json body = extra.is_object() ? extra : Json::object();
  body["cmd"] = cmd;
  return api_->call("POST", "/api/cmd", &body);
}

std::optional<Track> QueueClient::current_from(const ApiResponse& response) {
  if (!response.json.is_object()) return std::nullopt;
  auto it = response.json.find("current");
  if (it == response.json.end()) return std::nullopt;
  return track_from_snapshot(*it);
}

Result<std::optional<Track>> QueueClient::report_ended() {
  auto res = send("ended");
  if (!res.ok()) return error(res.error());
  if (!res.value().ok()) {
    return error("the server refused the track end (HTTP " +
                 std::to_string(res.value().status) + ")");
  }
  return std::optional<Track>(current_from(res.value()));
}

Result<ApiResponse> QueueClient::next(double pos, double duration) {
  Json extra{{"pos", pos}, {"dur", duration}};
  return send("next", extra);
}

Result<ApiResponse> QueueClient::prev() { return send("prev"); }

Result<ApiResponse> QueueClient::toggle_play() { return send("togglePlay"); }

Result<ApiResponse> QueueClient::set_transport(const std::string& state) {
  Json extra{{"state", state}};
  return send("transport", extra);
}

}  // namespace esm
