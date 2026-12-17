// Port of desktop/src-tauri/src/api.rs (ApiClient).
#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

#include "esm/common.h"
#include "esm/http.h"
#include "json.hpp"

namespace esm {

using Json = nlohmann::json;

struct ApiResponse {
  int status = 0;
  Json json;
  bool ok() const { return status >= 200 && status < 300; }
};

// (bytes_written, total_or_nullopt)
using ProgressFn = std::function<void(std::uint64_t, std::optional<std::uint64_t>)>;

class ApiClient {
 public:
  static constexpr const char* kDefaultBaseUrl = "https://esmeringhoy.pages.dev";

  ApiClient(std::shared_ptr<IHttpTransport> transport, std::string base_url, std::string user_agent);

  const std::string& base_url() const { return base_url_; }
  void set_token(std::optional<std::string> token);
  std::optional<std::string> token() const;

  Result<ApiResponse> call(const std::string& method, const std::string& path,
                           const Json* body = nullptr);
  Result<ApiResponse> get(const std::string& path);

  // Backend thumbnail, falling back to Deezer artwork, both returned as a
  // data: URL so the webview/native layer needs no extra fetch.
  Result<std::string> thumb_data_url(const std::string& name);
  Result<std::string> backend_thumb(const std::string& name);
  Result<std::string> deezer_artist_art(const std::string& name);
  Result<std::string> image_data_url(const std::string& url);

  // Resumable, range-based download straight into `dest`. Writes `dest.part`
  // and only renames it once the transfer completes, so a half file is never
  // visible as a cached track. Returns the byte count written.
  Result<std::uint64_t> download_ranged(const std::string& url_or_path, const std::string& dest,
                                        const ProgressFn& on_progress, CancelToken* cancel);

 private:
  std::shared_ptr<IHttpTransport> transport_;
  std::string base_url_;
  std::string user_agent_;
  mutable std::mutex token_mu_;
  std::optional<std::string> token_;
};

}  // namespace esm
