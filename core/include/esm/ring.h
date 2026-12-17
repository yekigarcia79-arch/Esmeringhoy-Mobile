// Port of engine/stream.rs (Ring + RingSource).
//
// Decoded samples waiting to be played. Bounded so a fast download cannot eat
// memory; starvation yields silence and only a finished decoder ends the
// stream, so a network stall never kills the output device.
#pragma once

#include <algorithm>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <mutex>

namespace esm {

class Ring {
 public:
  Ring(int sample_rate, int channels)
      : cap_(static_cast<std::size_t>(sample_rate) * static_cast<std::size_t>(channels) * 20) {}

  void push(float sample) {
    std::lock_guard<std::mutex> lock(mu_);
    buf_.push_back(sample);
  }

  // Fills `frames * channels` floats. Returns the number of samples actually
  // available; the caller pads the remainder with silence. `ended` is set once
  // the decoder is finished and the buffer is drained.
  std::size_t pop_into(float* dst, std::size_t count, bool* ended) {
    std::lock_guard<std::mutex> lock(mu_);
    std::size_t n = std::min(count, buf_.size());
    for (std::size_t i = 0; i < n; ++i) {
      dst[i] = buf_.front();
      buf_.pop_front();
    }
    if (ended != nullptr) *ended = done_.load() && buf_.empty();
    return n;
  }

  bool is_full() {
    std::lock_guard<std::mutex> lock(mu_);
    return buf_.size() >= cap_;
  }

  void finish() { done_.store(true); }
  bool is_done() const { return done_.load(); }
  std::size_t capacity() const { return cap_; }

  // Drops buffered samples. Used by a seek, where the pre-seek audio is no
  // longer what the user asked for.
  void clear() {
    std::lock_guard<std::mutex> lock(mu_);
    buf_.clear();
  }

  std::size_t size() {
    std::lock_guard<std::mutex> lock(mu_);
    return buf_.size();
  }

 private:
  std::size_t cap_;
  std::deque<float> buf_;
  std::mutex mu_;
  std::atomic<bool> done_{false};
};

}  // namespace esm
