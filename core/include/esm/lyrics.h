// Synchronised lyrics.
//
// The desktop app renders LRC from the backend in public/js/app.js; the
// timing logic lives here so the mobile UI only has to ask "which line is
// active at t" instead of re-deriving it per frame.
#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace esm {

struct LyricLine {
  double time = 0.0;  // seconds from track start
  std::string text;
};

class Lyrics {
 public:
  // Parses [mm:ss.xx] / [mm:ss] tags. Multiple tags on one line share the
  // text, which is how LRC files repeat a chorus. Lines without a tag are
  // dropped; metadata tags such as [ar:...] are ignored.
  static Lyrics parse(const std::string& lrc);

  bool empty() const { return lines_.empty(); }
  const std::vector<LyricLine>& lines() const { return lines_; }

  // Index of the line that should be highlighted at `secs`, or -1 before the
  // first line. Binary search: the UI calls this on every position tick.
  int active_index(double secs) const;

  // True when the track has timed lyrics at all (vs. plain text).
  bool synced() const { return !lines_.empty(); }

 private:
  std::vector<LyricLine> lines_;
};

}  // namespace esm
