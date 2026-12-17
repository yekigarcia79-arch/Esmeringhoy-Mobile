// AAudio output sink (Android only).
//
// Replaces rodio/cpal from the Rust engine. AAudio is the platform's
// low-latency path and needs no third-party dependency; Oboe would only wrap
// the same API. minSdk 35 means AAudio is always present, so there is no
// fallback path to maintain.
#include <aaudio/AAudio.h>

#include <algorithm>
#include <atomic>
#include <cstring>

#include "esm/audio_out.h"

namespace esm {
namespace {

class AAudioOutput : public IAudioOutput {
 public:
  ~AAudioOutput() override { stop(); }

  bool start(int sample_rate, int channels, PullFn pull) override {
    stop();
    if (channels <= 0) return false;
    pull_ = std::move(pull);
    channels_ = channels;
    volume_.store(1.0f);

    AAudioStreamBuilder* builder = nullptr;
    if (AAudio_createStreamBuilder(&builder) != AAUDIO_OK || builder == nullptr) return false;

    AAudioStreamBuilder_setDirection(builder, AAUDIO_DIRECTION_OUTPUT);
    AAudioStreamBuilder_setSharingMode(builder, AAUDIO_SHARING_MODE_SHARED);
    AAudioStreamBuilder_setPerformanceMode(builder, AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setFormat(builder, AAUDIO_FORMAT_PCM_FLOAT);
    AAudioStreamBuilder_setChannelCount(builder, channels);
    if (sample_rate > 0) AAudioStreamBuilder_setSampleRate(builder, sample_rate);
    AAudioStreamBuilder_setDataCallback(builder, &AAudioOutput::on_data, this);
    AAudioStreamBuilder_setErrorCallback(builder, &AAudioOutput::on_error, this);

    const aaudio_result_t opened = AAudioStreamBuilder_openStream(builder, &stream_);
    AAudioStreamBuilder_delete(builder);
    if (opened != AAUDIO_OK || stream_ == nullptr) {
      stream_ = nullptr;
      return false;
    }

    sample_rate_ = AAudioStream_getSampleRate(stream_);
    started_ = true;
    playing_ = true;
    return AAudioStream_requestStart(stream_) == AAUDIO_OK;
  }

  void pause() override {
    if (stream_ != nullptr && started_) {
      AAudioStream_requestPause(stream_);
      playing_ = false;
    }
  }

  void resume() override {
    if (stream_ != nullptr && started_) {
      AAudioStream_requestStart(stream_);
      playing_ = true;
    }
  }

  void stop() override {
    if (stream_ != nullptr) {
      AAudioStream_requestStop(stream_);
      AAudioStream_close(stream_);
      stream_ = nullptr;
    }
    started_ = false;
    playing_ = false;
    pull_ = nullptr;
  }

  bool is_playing() const override { return playing_.load(); }
  bool is_started() const override { return started_.load(); }
  int sample_rate() const override { return sample_rate_; }

  void set_volume(float v) override { volume_.store(std::max(0.0f, std::min(1.0f, v))); }
  float volume() const override { return volume_.load(); }

 private:
  static aaudio_data_callback_result_t on_data(AAudioStream* /*stream*/, void* user,
                                               void* audio_data, int32_t num_frames) {
    auto* self = static_cast<AAudioOutput*>(user);
    auto* dst = static_cast<float*>(audio_data);
    const std::size_t want = static_cast<std::size_t>(num_frames) *
                             static_cast<std::size_t>(self->channels_);
    std::size_t got = 0;
    if (self->pull_) got = self->pull_(dst, static_cast<std::size_t>(num_frames));
    if (got < want) std::memset(dst + got, 0, (want - got) * sizeof(float));

    // AAudio has no volume call, so the sink applies the gain itself.
    const float gain = self->volume_.load();
    if (gain < 1.0f) {
      for (std::size_t i = 0; i < want; ++i) dst[i] *= gain;
    }
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
  }

  static void on_error(AAudioStream* /*stream*/, void* /*user*/, aaudio_result_t /*error*/) {}

  AAudioStream* stream_ = nullptr;
  PullFn pull_;
  int channels_ = 2;
  int sample_rate_ = 44100;
  std::atomic<bool> started_{false};
  std::atomic<bool> playing_{false};
  std::atomic<float> volume_{1.0f};
};

}  // namespace

std::unique_ptr<IAudioOutput> create_audio_output() {
  return std::unique_ptr<IAudioOutput>(new AAudioOutput());
}

}  // namespace esm
