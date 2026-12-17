// Port of public/js/spotify.js.
#include "esm/spotify.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <set>

#include "esm/common.h"
#include "json.hpp"

namespace esm {
namespace {

const char* const kTitleKeys[] = {"trackname", "title", "name", "song", "songname", "track"};
const char* const kArtistKeys[] = {"artistnames", "artistname", "artists", "artist"};
const char* const kAlbumKeys[] = {"albumname", "album"};
const char* const kDurKeys[] = {"durationms", "trackdurationms", "duration", "length"};
const char* const kHeaderWords[] = {"artist", "artists", "title", "song",
                                    "track",  "name",    "album", "duration",
                                    "length"};

std::string norm(const std::string& s) {
  std::string out;
  out.reserve(s.size());
  for (unsigned char c : s) {
    if (c >= 'A' && c <= 'Z') {
      out.push_back(static_cast<char>(c - 'A' + 'a'));
    } else if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9')) {
      out.push_back(static_cast<char>(c));
    }
  }
  return out;
}

bool is_space(char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; }

bool header_word(const std::string& w) {
  for (const char* candidate : kHeaderWords) {
    if (w == candidate) return true;
  }
  return false;
}

// Length in bytes of a dash at `i`: ASCII '-' (1) or U+2013/U+2014 (3), else 0.
std::size_t dash_len(const std::string& s, std::size_t i) {
  if (i < s.size() && s[i] == '-') return 1;
  if (i + 2 < s.size() && static_cast<unsigned char>(s[i]) == 0xE2 &&
      static_cast<unsigned char>(s[i + 1]) == 0x80) {
    const auto b = static_cast<unsigned char>(s[i + 2]);
    if (b == 0x93 || b == 0x94) return 3;
  }
  return 0;
}

// Splits on /\s+[-\u2013\u2014]\s+/, the separator the JS import uses.
std::vector<std::string> split_on_dash(const std::string& line) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  std::size_t i = 0;
  while (i < line.size()) {
    if (!is_space(line[i])) {
      ++i;
      continue;
    }
    std::size_t j = i;
    while (j < line.size() && is_space(line[j])) ++j;
    const std::size_t dl = dash_len(line, j);
    if (dl == 0) {
      i = j;
      continue;
    }
    std::size_t k = j + dl;
    if (k >= line.size() || !is_space(line[k])) {
      i = j + dl;
      continue;
    }
    while (k < line.size() && is_space(line[k])) ++k;
    parts.push_back(trim(line.substr(start, i - start)));
    start = k;
    i = k;
  }
  parts.push_back(trim(line.substr(start)));
  return parts;
}

int pick(const std::vector<std::string>& header, const char* const* keys, std::size_t count) {
  for (std::size_t k = 0; k < count; ++k) {
    for (std::size_t i = 0; i < header.size(); ++i) {
      if (header[i] == keys[k]) return static_cast<int>(i);
    }
  }
  return -1;
}

std::string cell(const std::vector<std::string>& row, int index) {
  if (index < 0 || static_cast<std::size_t>(index) >= row.size()) return {};
  return trim(row[static_cast<std::size_t>(index)]);
}

std::string join(const std::vector<std::string>& parts, std::size_t from, const std::string& sep) {
  std::string out;
  for (std::size_t i = from; i < parts.size(); ++i) {
    if (i > from) out += sep;
    out += parts[i];
  }
  return out;
}

std::vector<PlaylistRow> from_rows(const std::vector<std::vector<std::string>>& rows) {
  std::vector<PlaylistRow> out;
  if (rows.empty()) return out;

  std::vector<std::string> header;
  header.reserve(rows[0].size());
  for (const auto& h : rows[0]) header.push_back(norm(h));

  const int ti = pick(header, kTitleKeys, std::size(kTitleKeys));
  const int ai = pick(header, kArtistKeys, std::size(kArtistKeys));
  const int li = pick(header, kAlbumKeys, std::size(kAlbumKeys));
  const int di = pick(header, kDurKeys, std::size(kDurKeys));

  if (ti < 0) {
    std::vector<std::string> lines;
    for (const auto& r : rows) {
      const std::string line = r.empty() ? std::string{} : trim(r[0]);
      if (!line.empty()) lines.push_back(line);
    }
    if (lines.size() > 1) {
      const auto parts = split_on_dash(lines[0]);
      bool all_header = !parts.empty();
      for (const auto& p : parts) {
        if (!header_word(ascii_lower(p))) {
          all_header = false;
          break;
        }
      }
      if (all_header) lines.erase(lines.begin());
    }
    for (const auto& line : lines) {
      const auto parts = split_on_dash(line);
      PlaylistRow row;
      if (parts.size() > 1) {
        row.artist = parts[0];
        row.title = join(parts, 1, " - ");
      } else {
        row.title = line;
      }
      out.push_back(row);
    }
    return out;
  }

  for (std::size_t r = 1; r < rows.size(); ++r) {
    const std::string title = cell(rows[r], ti);
    if (title.empty()) continue;
    PlaylistRow row;
    row.title = title;
    row.artist = cell(rows[r], ai);
    row.album = cell(rows[r], li);
    row.dur_secs = di >= 0 ? spotify_to_seconds(cell(rows[r], di)) : 0.0;
    out.push_back(row);
  }
  return out;
}

std::string json_str(const nlohmann::json& obj, const char* key) {
  if (!obj.contains(key)) return {};
  const auto& v = obj[key];
  if (v.is_string()) return trim(v.get<std::string>());
  return {};
}

std::string artist_from_json(const nlohmann::json& item) {
  for (const char* key : {"artist", "artists", "artistName"}) {
    if (!item.contains(key)) continue;
    const auto& v = item[key];
    if (v.is_string()) return trim(v.get<std::string>());
    if (v.is_array()) {
      std::string out;
      for (const auto& a : v) {
        std::string name;
        if (a.is_string()) {
          name = a.get<std::string>();
        } else if (a.is_object() && a.contains("name") && a["name"].is_string()) {
          name = a["name"].get<std::string>();
        }
        if (name.empty()) continue;
        if (!out.empty()) out += ", ";
        out += name;
      }
      return trim(out);
    }
    if (v.is_object() && v.contains("name") && v["name"].is_string()) {
      return trim(v["name"].get<std::string>());
    }
  }
  return {};
}

std::string album_from_json(const nlohmann::json& item) {
  for (const char* key : {"album", "albumName"}) {
    if (!item.contains(key)) continue;
    const auto& v = item[key];
    if (v.is_string()) return trim(v.get<std::string>());
    if (v.is_object() && v.contains("name") && v["name"].is_string()) {
      return trim(v["name"].get<std::string>());
    }
  }
  return {};
}

std::vector<PlaylistRow> from_json(const nlohmann::json& parsed, bool* ok) {
  const nlohmann::json* list = nullptr;
  if (parsed.is_array()) {
    list = &parsed;
  } else if (parsed.is_object() && parsed.contains("tracks") && parsed["tracks"].is_array()) {
    list = &parsed["tracks"];
  }
  if (list == nullptr) {
    *ok = false;
    return {};
  }
  *ok = true;

  std::vector<PlaylistRow> out;
  for (const auto& item : *list) {
    if (!item.is_object()) continue;
    PlaylistRow row;
    row.title = json_str(item, "title");
    if (row.title.empty()) row.title = json_str(item, "name");
    if (row.title.empty()) row.title = json_str(item, "track");
    if (row.title.empty()) continue;
    row.artist = artist_from_json(item);
    row.album = album_from_json(item);

    for (const char* key : {"duration_ms", "durationMs", "duration", "dur"}) {
      if (!item.contains(key)) continue;
      const auto& v = item[key];
      if (v.is_number()) {
        row.dur_secs = spotify_to_seconds(std::to_string(v.get<double>()));
        break;
      }
      if (v.is_string()) {
        row.dur_secs = spotify_to_seconds(v.get<std::string>());
        break;
      }
    }
    out.push_back(row);
  }
  return out;
}

}  // namespace

std::vector<std::vector<std::string>> parse_csv(const std::string& text) {
  std::string s = text;
  if (s.rfind("\xEF\xBB\xBF", 0) == 0) s.erase(0, 3);  // UTF-8 BOM

  std::vector<std::vector<std::string>> rows;
  std::vector<std::string> row;
  std::string field;
  bool quoted = false;
  bool touched = false;

  for (std::size_t i = 0; i < s.size(); ++i) {
    const char c = s[i];
    if (quoted) {
      if (c == '"') {
        if (i + 1 < s.size() && s[i + 1] == '"') {
          field.push_back('"');
          ++i;
        } else {
          quoted = false;
        }
      } else {
        field.push_back(c);
      }
      continue;
    }
    if (c == '"') {
      quoted = true;
      touched = true;
      continue;
    }
    if (c == ',') {
      row.push_back(field);
      field.clear();
      touched = true;
      continue;
    }
    if (c == '\r') continue;
    if (c == '\n') {
      row.push_back(field);
      rows.push_back(row);
      row.clear();
      field.clear();
      touched = false;
      continue;
    }
    field.push_back(c);
    touched = true;
  }
  if (touched || !field.empty() || !row.empty()) {
    row.push_back(field);
    rows.push_back(row);
  }

  std::vector<std::vector<std::string>> kept;
  for (auto& r : rows) {
    bool any = false;
    for (const auto& c : r) {
      if (!trim(c).empty()) {
        any = true;
        break;
      }
    }
    if (any) kept.push_back(r);
  }
  return kept;
}

double spotify_to_seconds(const std::string& raw) {
  const std::string s = trim(raw);
  if (s.empty()) return 0.0;

  // mm:ss or h:mm:ss
  if (s.find(':') != std::string::npos) {
    std::vector<std::string> parts;
    std::string cur;
    bool numeric = true;
    for (char c : s) {
      if (c == ':') {
        parts.push_back(cur);
        cur.clear();
      } else {
        cur.push_back(c);
      }
    }
    parts.push_back(cur);
    if (parts.size() == 2 || parts.size() == 3) {
      for (const auto& p : parts) {
        if (p.empty() || p.size() > 2) {
          numeric = false;
          break;
        }
        for (char c : p) {
          if (c < '0' || c > '9') {
            numeric = false;
            break;
          }
        }
      }
      if (numeric) {
        double total = 0.0;
        for (const auto& p : parts) total = total * 60.0 + std::strtod(p.c_str(), nullptr);
        return total;
      }
    }
  }

  std::string digits;
  for (char c : s) {
    if ((c >= '0' && c <= '9') || c == '.') digits.push_back(c);
  }
  if (digits.empty()) return 0.0;
  const double n = std::strtod(digits.c_str(), nullptr);
  if (!std::isfinite(n) || n <= 0.0) return 0.0;
  return std::round(n > 10000.0 ? n / 1000.0 : n);
}

PlaylistImport parse_playlist_export(const std::string& text, std::size_t limit) {
  PlaylistImport result;
  const std::string raw = trim(text);
  if (raw.empty()) return result;

  std::vector<PlaylistRow> rows;
  bool have_rows = false;
  if (raw[0] == '[' || raw[0] == '{') {
    nlohmann::json parsed = nlohmann::json::parse(raw, nullptr, /*allow_exceptions=*/false);
    if (!parsed.is_discarded()) {
      bool ok = false;
      auto from_doc = from_json(parsed, &ok);
      if (ok) {
        rows = std::move(from_doc);
        have_rows = true;
      }
    }
  }
  if (!have_rows) rows = from_rows(parse_csv(raw));

  std::vector<PlaylistRow> titled;
  for (auto& r : rows) {
    if (!r.title.empty()) titled.push_back(r);
  }

  std::set<std::string> seen;
  for (auto& r : titled) {
    const std::string key = norm(r.title) + "|" + norm(r.artist);
    if (seen.count(key) != 0) continue;
    seen.insert(key);
    if (result.rows.size() >= limit) break;
    result.rows.push_back(r);
  }
  result.skipped = static_cast<int>(titled.size()) - static_cast<int>(result.rows.size());
  if (result.skipped < 0) result.skipped = 0;
  return result;
}

}  // namespace esm
