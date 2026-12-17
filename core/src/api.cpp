// Port of desktop/src-tauri/src/api.rs.
#include "esm/api.h"

#include <filesystem>
#include <fstream>
#include <mutex>

#include "esm/common.h"

namespace fs = std::filesystem;

namespace esm {
namespace {

constexpr std::uint64_t kChunk = 1ULL << 20;  // 1 MiB, as in api.rs

bool is_absolute_url(const std::string& s) {
  return s.rfind("http://", 0) == 0 || s.rfind("https://", 0) == 0;
}

std::string part_path_for(const std::string& dest) {
  // Mirrors Rust's Path::with_extension("part"): the last extension is
  // replaced, so "abc.m4a" becomes "abc.part".
  const fs::path p(dest);
  fs::path out = p;
  out.replace_extension("part");
  return out.string();
}

std::optional<std::uint64_t> parse_content_range_total(const std::string& value) {
  const std::size_t slash = value.rfind('/');
  if (slash == std::string::npos || slash + 1 >= value.size()) return std::nullopt;
  const std::string tail = value.substr(slash + 1);
  if (tail.empty() || tail == "*") return std::nullopt;
  std::uint64_t total = 0;
  for (char c : tail) {
    if (c < '0' || c > '9') return std::nullopt;
    total = total * 10 + static_cast<std::uint64_t>(c - '0');
  }
  return total;
}

}  // namespace

ApiClient::ApiClient(std::shared_ptr<IHttpTransport> transport, std::string base_url,
                     std::string user_agent)
    : transport_(std::move(transport)), user_agent_(std::move(user_agent)) {
  std::string b = base_url;
  while (!b.empty() && b.back() == '/') b.pop_back();
  base_url_ = std::move(b);
}

void ApiClient::set_token(std::optional<std::string> token) {
  std::lock_guard<std::mutex> lock(token_mu_);
  token_ = std::move(token);
}

std::optional<std::string> ApiClient::token() const {
  std::lock_guard<std::mutex> lock(token_mu_);
  return token_;
}

Result<ApiResponse> ApiClient::call(const std::string& method, const std::string& path,
                                    const Json* body) {
  std::string trimmed = path;
  while (!trimmed.empty() && trimmed.front() == '/') trimmed.erase(trimmed.begin());

  HttpRequest req;
  req.method = method;
  req.url = base_url_ + "/" + trimmed;
  req.headers.emplace_back("user-agent", user_agent_);
  req.headers.emplace_back("accept", "application/json");
  if (body != nullptr) {
    req.body = body->dump();
    req.has_body = true;
    req.headers.emplace_back("content-type", "application/json");
  }
  if (auto t = token()) {
    req.headers.emplace_back("authorization", "Bearer " + *t);
  }

  auto res = transport_->perform(req, nullptr, nullptr);
  if (!res.ok()) return error(res.error());

  ApiResponse out;
  out.status = res.value().status;
  out.json = Json::parse(res.value().body, nullptr, /*allow_exceptions=*/false);
  if (out.json.is_discarded()) out.json = Json();
  return out;
}

Result<ApiResponse> ApiClient::get(const std::string& path) { return call("GET", path, nullptr); }

Result<std::string> ApiClient::backend_thumb(const std::string& name) {
  const std::string url = base_url_ + "/api/thumb?name=" + url_encode(name);

  HttpRequest req;
  req.url = url;
  req.headers.emplace_back("user-agent", user_agent_);
  if (auto t = token()) req.headers.emplace_back("authorization", "Bearer " + *t);

  auto res = transport_->perform(req, nullptr, nullptr);
  if (!res.ok()) return error(res.error());
  const HttpResponse& r = res.value();
  if (!r.ok()) return error("thumb HTTP " + std::to_string(r.status));

  std::string mime = r.header("content-type");
  if (mime.rfind("image/", 0) != 0) mime = "image/jpeg";
  if (r.body.empty()) return error("empty thumb");
  return "data:" + mime + ";base64," + base64_encode(r.body);
}

Result<std::string> ApiClient::deezer_artist_art(const std::string& name) {
  HttpRequest req;
  req.url = "https://api.deezer.com/search/artist?q=" + url_encode(name) + "&limit=1";
  req.headers.emplace_back("user-agent", user_agent_);

  auto res = transport_->perform(req, nullptr, nullptr);
  if (!res.ok()) return error(res.error());
  const HttpResponse& r = res.value();
  if (!r.ok()) return error("deezer HTTP " + std::to_string(r.status));

  Json doc = Json::parse(r.body, nullptr, false);
  if (doc.is_discarded() || !doc.contains("data") || !doc["data"].is_array() ||
      doc["data"].empty()) {
    return error("no deezer match for " + name);
  }
  const Json& hit = doc["data"][0];
  const std::string found = hit.value("name", std::string{});
  if (!same_artist(found, name)) return error("no deezer match for " + name);

  std::string art;
  for (const char* key : {"picture_medium", "picture_big", "picture"}) {
    if (hit.contains(key) && hit[key].is_string()) {
      art = hit[key].get<std::string>();
      break;
    }
  }
  if (art.empty()) return error("deezer has no picture for " + name);

  const std::string from = "/250x250-";
  const std::size_t at = art.find(from);
  if (at != std::string::npos) art.replace(at, from.size(), "/500x500-");
  return art;
}

Result<std::string> ApiClient::image_data_url(const std::string& url) {
  HttpRequest req;
  req.url = url;
  req.headers.emplace_back("user-agent", user_agent_);

  auto res = transport_->perform(req, nullptr, nullptr);
  if (!res.ok()) return error(res.error());
  const HttpResponse& r = res.value();
  if (!r.ok()) return error("image HTTP " + std::to_string(r.status));

  std::string mime = r.header("content-type");
  if (mime.rfind("image/", 0) != 0) mime = "image/jpeg";
  if (r.body.empty()) return error("empty image");
  return "data:" + mime + ";base64," + base64_encode(r.body);
}

Result<std::string> ApiClient::thumb_data_url(const std::string& name) {
  auto backend = backend_thumb(name);
  if (backend.ok()) return backend;
  auto art = deezer_artist_art(name);
  if (!art.ok()) return error(art.error());
  return image_data_url(art.value());
}

Result<std::uint64_t> ApiClient::download_ranged(const std::string& url_or_path,
                                                 const std::string& dest,
                                                 const ProgressFn& on_progress,
                                                 CancelToken* cancel) {
  const bool absolute = is_absolute_url(url_or_path);
  const std::string url =
      absolute ? url_or_path : base_url_ + "/" + url_or_path.substr(url_or_path.find_first_not_of('/'));

  std::error_code ec;
  const fs::path dest_path(dest);
  if (dest_path.has_parent_path()) fs::create_directories(dest_path.parent_path(), ec);

  const std::string tmp = part_path_for(dest);
  std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
  if (!out) return error("creating part file");

  std::uint64_t off = 0;
  std::optional<std::uint64_t> total;
  bool finished = false;

  while (!finished) {
    if (cancel != nullptr && cancel->cancelled()) {
      out.close();
      fs::remove(tmp, ec);
      return error("download cancelled");
    }

    HttpRequest req;
    req.method = "GET";
    req.url = url;
    req.headers.emplace_back("user-agent", user_agent_);
    req.headers.emplace_back("range",
                             "bytes=" + std::to_string(off) + "-" + std::to_string(off + kChunk - 1));
    if (!absolute) {
      if (auto t = token()) req.headers.emplace_back("authorization", "Bearer " + *t);
    }

    std::uint64_t wrote = 0;
    std::string failure;
    const ChunkSink sink = [&](const char* data, std::size_t len) -> bool {
      if (cancel != nullptr && cancel->cancelled()) {
        failure = "download cancelled";
        return false;
      }
      out.write(data, static_cast<std::streamsize>(len));
      out.flush();
      if (!out) {
        failure = "writing part file";
        return false;
      }
      wrote += len;
      if (on_progress) on_progress(off + wrote, total);
      return true;
    };

    auto res = transport_->perform(req, cancel, sink);
    if (!res.ok()) {
      out.close();
      fs::remove(tmp, ec);
      return error(res.error());
    }
    if (!failure.empty()) {
      out.close();
      fs::remove(tmp, ec);
      return error(failure);
    }

    const HttpResponse& r = res.value();
    if (r.status == 416) break;  // nothing left to read
    if (r.status != 200 && r.status != 206) {
      out.close();
      fs::remove(tmp, ec);
      return error("range request failed: HTTP " + std::to_string(r.status) + " " +
                                   trim(r.body));
    }
    const bool from_200 = r.status == 200;
    if (from_200 && off > 0) {
      out.close();
      fs::remove(tmp, ec);
      return error("server ignored the Range header mid-download");
    }
    if (!total.has_value()) {
      total = parse_content_range_total(r.header("content-range"));
    }
    if (wrote == 0) break;
    off += wrote;
    if (from_200 || wrote < kChunk) finished = true;
  }

  out.flush();
  out.close();
  std::error_code rename_ec;
  fs::rename(tmp, dest_path, rename_ec);
  if (rename_ec) {
    fs::remove(tmp, ec);
    return error("committing download");
  }
  return off;
}

}  // namespace esm
