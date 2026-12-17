// Audio output.
//
// Rust used rodio/cpal. On Android the equivalent low-latency path is AAudio
// (API 26+, and this app requires API 35). Oboe would add a dependency for a
// thin wrapper over the same API, so the sink talks to AAudio directly.
#pragma once

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>

namespace esm {

class IAudioOutput {
 public:
  // Pulls interleaved float frames. Return the number of frames written;
  // the sink pads with silence when fewer arrive.
  using PullFn = std::function<std::size_t(float* dst, std::size_t frames)>;

  virtual ~IAudioOutput() = default;

  virtual bool start(int sample_rate, int channels, PullFn pull) = 0;
  virtual void pause() = 0;
  virtual void resume() = 0;
  virtual void stop() = 0;

  virtual bool is_playing() const = 0;
  virtual bool is_started() const = 0;

  // The engine counts frames itself inside PullFn, so a seek can reset the
  // counter without the sink having to know about playback position.
  virtual int sample_rate() const = 0;

  virtual void set_volume(float volume) = 0;
  virtual float volume() const = 0;
};

// Android: AAudio low-latency stream. Other platforms: a silent sink that
// exists so the engine can be linked and tested on a host.
std::unique_ptr<IAudioOutput> create_audio_output();

}  // namespace esm
