// HTTP transport abstraction.
//
// The Rust engine used reqwest directly. On Android the socket layer is
// supplied by Kotlin/OkHttp over JNI (see android/app/src/main/cpp/http_jni.cpp)
// so the app inherits platform TLS, proxy and VPN behaviour instead of
// shipping a second TLS stack inside the APK. Everything above the socket —
// request construction, Range chunking, resume, integrity checks, JSON
// parsing — stays in C++.
//
// Host builds and tests use MockTransport (see tests/).
#pragma once

#include <atomic>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "esm/common.h"

namespace esm {

struct CancelToken {
  void cancel() { flag.store(true); }
  void reset() { flag.store(false); }
  bool cancelled() const { return flag.load(); }
  std::atomic<bool> flag{false};
};

struct HttpRequest {
  std::string method = "GET";
  std::string url;
  std::vector<std::pair<std::string, std::string>> headers;
  std::string body;  // empty means no body
  bool has_body = false;
};

struct HttpResponse {
  int status = 0;
  std::string body;
  // Header names are lowercased so lookups are case-insensitive, matching the
  // reqwest behaviour the Rust code relied on.
  std::map<std::string, std::string> headers;

  bool ok() const { return status >= 200 && status < 300; }
  std::string header(const std::string& name) const;
};

// Receives body bytes as they arrive. Returning false aborts the transfer.
using ChunkSink = std::function<bool(const char* data, std::size_t len)>;

class IHttpTransport {
 public:
  virtual ~IHttpTransport() = default;

  // Performs the request. When `on_chunk` is set the implementation must call
  // it for each received block instead of buffering, and `response.body` may
  // stay empty. Implementations must honour `cancel` between blocks.
  virtual Result<HttpResponse> perform(const HttpRequest& req, CancelToken* cancel,
                                       const ChunkSink& on_chunk) = 0;
};

// Lowercases a header name (ASCII only).
std::string header_key(const std::string& name);

}  // namespace esm
