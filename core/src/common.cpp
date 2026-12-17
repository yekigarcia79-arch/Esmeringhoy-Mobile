// Esmeringhoy C++ core — portable primitives.
#include "esm/common.h"

#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <vector>

namespace esm {
namespace {

constexpr char kBase64Alphabet[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

struct Version {
  long long major = 0;
  long long minor = 0;
  long long patch = 0;
  bool has_pre = false;
  std::vector<std::string> pre;
};

bool parse_numeric(const std::string& s, long long* out) {
  if (s.empty()) return false;
  long long v = 0;
  for (char c : s) {
    if (c < '0' || c > '9') return false;
    v = v * 10 + (c - '0');
    if (v > 1000000000LL) return false;
  }
  *out = v;
  return true;
}

std::vector<std::string> split(const std::string& s, char sep) {
  std::vector<std::string> out;
  std::string cur;
  for (char c : s) {
    if (c == sep) {
      out.push_back(cur);
      cur.clear();
    } else {
      cur.push_back(c);
    }
  }
  out.push_back(cur);
  return out;
}

// Port of updater.rs::parse_version. Accepts "v1.0.2", "2.0", "2",
// "2.0.0-beta.1". Missing minor/patch default to 0. Returns false where
// semver would reject the input outright.
bool parse_version(const std::string& raw, Version* out) {
  std::string s = trim(raw);
  if (!s.empty() && (s[0] == 'v' || s[0] == 'V')) s.erase(0, 1);
  if (s.empty()) return false;

  // Build metadata is ignored; a pre-release suffix starts at the first '-'.
  const std::size_t plus = s.find('+');
  if (plus != std::string::npos) s = s.substr(0, plus);
  const std::size_t dash = s.find('-');
  std::string core = s;
  if (dash != std::string::npos) {
    core = s.substr(0, dash);
    const std::string pre = s.substr(dash + 1);
    if (!pre.empty()) {
      out->has_pre = true;
      out->pre = split(pre, '.');
    }
  }

  std::vector<std::string> parts = split(core, '.');
  if (parts.empty() || parts.size() > 3) return false;
  long long nums[3] = {0, 0, 0};
  for (std::size_t i = 0; i < parts.size(); ++i) {
    if (!parse_numeric(parts[i], &nums[i])) return false;
  }
  out->major = nums[0];
  out->minor = nums[1];
  out->patch = nums[2];
  return true;
}

int compare_pre(const std::vector<std::string>& a, const std::vector<std::string>& b) {
  const std::size_t n = std::min(a.size(), b.size());
  for (std::size_t i = 0; i < n; ++i) {
    long long na = 0, nb = 0;
    const bool a_num = parse_numeric(a[i], &na);
    const bool b_num = parse_numeric(b[i], &nb);
    if (a_num && b_num) {
      if (na != nb) return na < nb ? -1 : 1;
    } else if (a_num != b_num) {
      // Numeric identifiers sort below alphanumeric ones (semver rule 11.4.3).
      return a_num ? -1 : 1;
    } else if (a[i] != b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  if (a.size() != b.size()) return a.size() < b.size() ? -1 : 1;
  return 0;
}

}  // namespace

std::string base64_encode(const std::string& bytes) {
  std::string out;
  out.reserve((bytes.size() + 2) / 3 * 4);
  const auto* p = reinterpret_cast<const unsigned char*>(bytes.data());
  for (std::size_t i = 0; i < bytes.size(); i += 3) {
    const std::size_t remain = bytes.size() - i;
    const unsigned int b0 = p[i];
    const unsigned int b1 = remain > 1 ? p[i + 1] : 0u;
    const unsigned int b2 = remain > 2 ? p[i + 2] : 0u;
    const unsigned int n = (b0 << 16) | (b1 << 8) | b2;
    out.push_back(kBase64Alphabet[(n >> 18) & 63]);
    out.push_back(kBase64Alphabet[(n >> 12) & 63]);
    out.push_back(remain > 1 ? kBase64Alphabet[(n >> 6) & 63] : '=');
    out.push_back(remain > 2 ? kBase64Alphabet[n & 63] : '=');
  }
  return out;
}

std::string base64_decode(const std::string& text) {
  const auto value_of = [](char c) -> int {
    if (c >= 'A' && c <= 'Z') return c - 'A';
    if (c >= 'a' && c <= 'z') return c - 'a' + 26;
    if (c >= '0' && c <= '9') return c - '0' + 52;
    if (c == '+') return 62;
    if (c == '/') return 63;
    return -1;
  };
  std::string out;
  out.reserve(text.size() / 4 * 3);
  unsigned int buffer = 0;
  int bits = 0;
  for (char c : text) {
    if (c == '=' || c == '\n' || c == '\r' || c == ' ') continue;
    const int v = value_of(c);
    if (v < 0) return {};
    buffer = (buffer << 6) | static_cast<unsigned int>(v);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push_back(static_cast<char>((buffer >> bits) & 0xFF));
    }
  }
  return out;
}

std::string url_encode(const std::string& s) {
  std::string out;
  out.reserve(s.size() * 3);
  for (unsigned char c : s) {
    const bool unreserved = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                            (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~';
    if (unreserved) {
      out.push_back(static_cast<char>(c));
    } else {
      char buf[4];
      std::snprintf(buf, sizeof(buf), "%%%02X", c);
      out.append(buf);
    }
  }
  return out;
}

std::string url_decode(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (std::size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '%' && i + 2 < s.size()) {
      const auto hex = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        if (c >= 'A' && c <= 'F') return c - 'A' + 10;
        return -1;
      };
      const int hi = hex(s[i + 1]);
      const int lo = hex(s[i + 2]);
      if (hi >= 0 && lo >= 0) {
        out.push_back(static_cast<char>((hi << 4) | lo));
        i += 2;
        continue;
      }
    }
    if (s[i] == '+') {
      out.push_back(' ');
    } else {
      out.push_back(s[i]);
    }
  }
  return out;
}

std::uint64_t now_secs() {
  using namespace std::chrono;
  const auto now = system_clock::now().time_since_epoch();
  return static_cast<std::uint64_t>(duration_cast<seconds>(now).count());
}

bool looks_like_mp4(const std::string& first_bytes) {
  return first_bytes.size() >= 8 && first_bytes.compare(4, 4, "ftyp") == 0;
}

std::string read_head(const std::string& path, std::size_t n) {
  std::ifstream in(path, std::ios::binary);
  if (!in) return {};
  std::string buf(n, '\0');
  in.read(&buf[0], static_cast<std::streamsize>(n));
  buf.resize(static_cast<std::size_t>(in.gcount()));
  return buf;
}

bool same_artist(const std::string& a, const std::string& b) {
  // Rust's char::is_alphanumeric is Unicode-aware. Without ICU we approximate
  // by keeping every non-ASCII byte: dropping them would collapse distinct
  // names such as "Björk" and "Bjrk" onto the same string.
  const auto norm = [](const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (unsigned char c : s) {
      if (c >= 0x80) {
        out.push_back(static_cast<char>(c));
      } else if (std::isalnum(c)) {
        out.push_back(static_cast<char>(std::tolower(c)));
      }
    }
    return out;
  };
  const std::string x = norm(a);
  const std::string y = norm(b);
  return !x.empty() && x == y;
}

int compare_versions(const std::string& a, const std::string& b) {
  Version va, vb;
  if (!parse_version(a, &va) || !parse_version(b, &vb)) return 0;
  if (va.major != vb.major) return va.major < vb.major ? -1 : 1;
  if (va.minor != vb.minor) return va.minor < vb.minor ? -1 : 1;
  if (va.patch != vb.patch) return va.patch < vb.patch ? -1 : 1;
  if (va.has_pre != vb.has_pre) return va.has_pre ? -1 : 1;  // pre < release
  if (!va.has_pre) return 0;
  return compare_pre(va.pre, vb.pre);
}

std::string trim(std::string s) {
  const auto not_space = [](unsigned char c) { return !std::isspace(c); };
  s.erase(s.begin(), std::find_if(s.begin(), s.end(), not_space));
  s.erase(std::find_if(s.rbegin(), s.rend(), not_space).base(), s.end());
  return s;
}

std::string ascii_lower(std::string s) {
  for (char& c : s) {
    if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
  }
  return s;
}

}  // namespace esm
