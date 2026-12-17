// Lyrics and waveform helpers.
#include "esm/lyrics.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <optional>

#include "esm/common.h"
#include "esm/waveform.h"

namespace esm {
namespace {

bool all_digits(const std::string& s, std::size_t from, std::size_t to) {
  if (from >= to) return false;
  for (std::size_t i = from; i < to; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
  }
  return true;
}

// Accepts "mm:ss.xx", "mm:ss" and "hh:mm:ss.xx".
std::optional<double> parse_lrc_time(const std::string& raw) {
  const std::string s = trim(raw);
  if (s.empty()) return std::nullopt;

  std::vector<std::string> parts;
  std::string cur;
  for (char c : s) {
    if (c == ':') {
      parts.push_back(cur);
      cur.clear();
    } else {
      cur.push_back(c);
    }
  }
  parts.push_back(cur);
  if (parts.size() < 2 || parts.size() > 3) return std::nullopt;

  // Only the last segment may carry a fractional part.
  for (std::size_t i = 0; i + 1 < parts.size(); ++i) {
    if (!all_digits(parts[i], 0, parts[i].size())) return std::nullopt;
  }
  std::string secs = parts.back();
  const std::size_t dot = secs.find('.');
  if (dot != std::string::npos) {
    if (!all_digits(secs, 0, dot)) return std::nullopt;
    const std::string frac = secs.substr(dot + 1);
    if (!frac.empty() && !all_digits(frac, 0, frac.size())) return std::nullopt;
    secs = secs.substr(0, dot);
  }
  if (!all_digits(secs, 0, secs.size())) return std::nullopt;

  double total = 0.0;
  for (std::size_t i = 0; i < parts.size(); ++i) {
    const std::string seg = (i + 1 == parts.size()) ? secs : parts[i];
    total = total * 60.0 + std::strtod(seg.c_str(), nullptr);
    if (i + 1 == parts.size() && dot != std::string::npos) {
      const std::string frac = parts[i].substr(dot + 1);
      if (!frac.empty()) {
        double scale = 1.0;
        for (std::size_t k = 0; k < frac.size(); ++k) scale *= 10.0;
        total += std::strtod(frac.c_str(), nullptr) / scale;
      }
    }
  }
  return total;
}

}  // namespace

Lyrics Lyrics::parse(const std::string& lrc) {
  Lyrics out;
  std::size_t start = 0;
  while (start <= lrc.size()) {
    const std::size_t nl = lrc.find('\n', start);
    const std::string raw =
        nl == std::string::npos ? lrc.substr(start) : lrc.substr(start, nl - start);

    std::vector<double> times;
    std::size_t pos = 0;
    while (pos < raw.size() && raw[pos] == '[') {
      const std::size_t close = raw.find(']', pos);
      if (close == std::string::npos) break;
      const std::string tag = raw.substr(pos + 1, close - pos - 1);
      if (auto t = parse_lrc_time(tag)) times.push_back(*t);
      pos = close + 1;
    }
    const std::string text = trim(raw.substr(std::min(pos, raw.size())));
    if (!times.empty() && !text.empty()) {
      for (double t : times) out.lines_.push_back(LyricLine{t, text});
    }

    if (nl == std::string::npos) break;
    start = nl + 1;
  }

  std::stable_sort(out.lines_.begin(), out.lines_.end(),
                   [](const LyricLine& a, const LyricLine& b) { return a.time < b.time; });
  return out;
}

int Lyrics::active_index(double secs) const {
  if (lines_.empty() || secs < lines_.front().time) return -1;
  std::size_t lo = 0;
  std::size_t hi = lines_.size();
  while (lo < hi) {
    const std::size_t mid = lo + (hi - lo) / 2;
    if (lines_[mid].time <= secs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return static_cast<int>(lo) - 1;
}

Waveform compute_peaks(const float* samples, std::size_t sample_count, int channels,
                       std::size_t buckets, double duration_secs) {
  Waveform w;
  w.duration_secs = duration_secs;
  if (samples == nullptr || channels <= 0 || buckets == 0) return w;

  const std::size_t frames = sample_count / static_cast<std::size_t>(channels);
  if (frames == 0) return w;

  w.peaks.assign(buckets, 0.0f);
  float global_max = 0.0f;
  for (std::size_t b = 0; b < buckets; ++b) {
    const std::size_t from = b * frames / buckets;
    const std::size_t to = (b + 1) * frames / buckets;
    float peak = 0.0f;
    for (std::size_t f = from; f < to; ++f) {
      for (int c = 0; c < channels; ++c) {
        const float v = std::fabs(samples[f * static_cast<std::size_t>(channels) +
                                           static_cast<std::size_t>(c)]);
        if (v > peak) peak = v;
      }
    }
    w.peaks[b] = peak;
    if (peak > global_max) global_max = peak;
  }

  // Normalise so a quiet master still renders a visible waveform.
  if (global_max > 0.0f) {
    for (float& p : w.peaks) p = std::min(1.0f, p / global_max);
  }
  return w;
}

double seek_seconds_from_x(double x, double width, double duration_secs) {
  if (width <= 0.0 || duration_secs <= 0.0) return 0.0;
  const double ratio = std::max(0.0, std::min(1.0, x / width));
  return ratio * duration_secs;
}

}  // namespace esm
