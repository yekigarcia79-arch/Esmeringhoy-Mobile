// Host fallback sink.
//
// Keeps the engine linkable and testable off-device. It never renders audio,
// so a host build is for logic tests only; real playback goes through
// aaudio_output.cpp on Android.
#include "esm/audio_out.h"

#include <algorithm>

namespace esm {
namespace {

class NullOutput : public IAudioOutput {
 public:
  bool start(int sample_rate, int channels, PullFn pull) override {
    pull_ = std::move(pull);
    sample_rate_ = sample_rate;
    channels_ = channels;
    started_ = true;
    playing_ = true;
    return true;
  }

  void pause() override { playing_ = false; }
  void resume() override {
    if (started_) playing_ = true;
  }

  void stop() override {
    started_ = false;
    playing_ = false;
    pull_ = nullptr;
  }

  bool is_playing() const override { return playing_; }
  bool is_started() const override { return started_; }
  int sample_rate() const override { return sample_rate_; }

  void set_volume(float v) override { volume_ = std::max(0.0f, std::min(1.0f, v)); }
  float volume() const override { return volume_; }

 private:
  PullFn pull_;
  int sample_rate_ = 44100;
  int channels_ = 2;
  bool started_ = false;
  bool playing_ = false;
  float volume_ = 1.0f;
};

}  // namespace

std::unique_ptr<IAudioOutput> create_audio_output() {
  return std::unique_ptr<IAudioOutput>(new NullOutput());
}

}  // namespace esm
