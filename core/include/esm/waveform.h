// Waveform peaks.
//
// The desktop player draws the waveform from the decoded buffer and lets the
// user drag it to seek. The engine's job is the same on Android: reduce the
// PCM to fixed-width peaks once, then map a touch x to a position.
#pragma once

#include <cstddef>
#include <vector>

namespace esm {

struct Waveform {
  std::vector<float> peaks;  // 0..1 per bucket
  double duration_secs = 0.0;

  bool empty() const { return peaks.empty(); }
};

// Max-abs reduction over interleaved float samples. `buckets` is the drawing
// resolution (typically the view width in dp).
Waveform compute_peaks(const float* samples, std::size_t sample_count, int channels,
                       std::size_t buckets, double duration_secs);

// Maps a drag position to a seek target, clamped to [0, duration].
double seek_seconds_from_x(double x, double width, double duration_secs);

}  // namespace esm
