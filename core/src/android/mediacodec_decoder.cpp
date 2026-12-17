// AAC / M4A decoding through Android's MediaCodec NDK API.
//
// This is the replacement for Symphonia's isomp4+aac path. MediaCodec is the
// only AAC decoder an Android app may ship, it is hardware accelerated, and
// it handles the M4A containers the backend serves (codec=aac).
//
// Output is 16-bit PCM, which is converted to the float format the engine's
// ring buffer expects.
#include <media/NdkMediaCodec.h>
#include <media/NdkMediaExtractor.h>
#include <media/NdkMediaFormat.h>

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <vector>

#include "esm/decoder.h"

namespace esm {
namespace {

class MediaCodecDecoder : public IAudioDecoder {
 public:
  explicit MediaCodecDecoder(const std::string& path) {
    extractor_ = AMediaExtractor_new();
    if (extractor_ == nullptr) return;
    if (AMediaExtractor_setDataSource(extractor_, path.c_str()) != AMEDIA_OK) {
      AMediaExtractor_delete(extractor_);
      extractor_ = nullptr;
      return;
    }

    const std::size_t tracks = AMediaExtractor_getTrackCount(extractor_);
    for (std::size_t i = 0; i < tracks; ++i) {
      AMediaFormat* format = AMediaExtractor_getTrackFormat(extractor_, i);
      if (format == nullptr) continue;
      const char* mime = nullptr;
      if (!AMediaFormat_getString(format, AMEDIAFORMAT_KEY_MIME, &mime) || mime == nullptr ||
          std::strncmp(mime, "audio/", 6) != 0) {
        AMediaFormat_delete(format);
        continue;
      }
      mime_ = mime;
      AMediaExtractor_selectTrack(extractor_, i);
      AMediaFormat_getInt32(format, AMEDIAFORMAT_KEY_CHANNEL_COUNT, &channels_);
      AMediaFormat_getInt32(format, AMEDIAFORMAT_KEY_SAMPLE_RATE, &sample_rate_);
      int64_t duration_us = 0;
      if (AMediaFormat_getInt64(format, AMEDIAFORMAT_KEY_DURATION, &duration_us)) {
        duration_ = static_cast<double>(duration_us) / 1e6;
      }
      AMediaFormat_delete(format);
      break;
    }

    if (mime_.empty()) return;  // no audio track

    codec_ = AMediaCodec_createDecoderByType(mime_.c_str());
    if (codec_ == nullptr) return;

    AMediaFormat* format = AMediaExtractor_getTrackFormat(extractor_, 0);
    if (format == nullptr) {
      AMediaCodec_delete(codec_);
      codec_ = nullptr;
      return;
    }
    const media_status_t configured =
        AMediaCodec_configure(codec_, format, nullptr, nullptr, 0);
    AMediaFormat_delete(format);
    if (configured != AMEDIA_OK || AMediaCodec_start(codec_) != AMEDIA_OK) {
      AMediaCodec_delete(codec_);
      codec_ = nullptr;
      return;
    }
    ok_ = true;
  }

  ~MediaCodecDecoder() override {
    if (codec_ != nullptr) {
      AMediaCodec_stop(codec_);
      AMediaCodec_delete(codec_);
    }
    if (extractor_ != nullptr) AMediaExtractor_delete(extractor_);
  }

  bool valid() const { return ok_; }

  int sample_rate() const override { return sample_rate_; }
  int channels() const override { return channels_; }
  double duration_secs() const override { return duration_; }

  bool seek(double secs) override {
    if (!ok_) return false;
    const int64_t us = static_cast<int64_t>(std::max(0.0, secs) * 1e6);
    if (AMediaExtractor_seekTo(extractor_, us, AMEDIAEXTRACTOR_SEEK_CLOSEST_SYNC) != AMEDIA_OK) {
      return false;
    }
    AMediaCodec_flush(codec_);
    pcm_.clear();
    pcm_pos_ = 0;
    input_done_ = false;
    output_done_ = false;
    return true;
  }

  long read_frames(float* out, std::size_t frames) override {
    if (!ok_ || out == nullptr) return -1;
    const std::size_t channels = static_cast<std::size_t>(std::max(1, channels_));
    std::size_t produced = 0;

    while (produced < frames) {
      if (pcm_pos_ < pcm_.size()) {
        const std::size_t available = (pcm_.size() - pcm_pos_) / channels;
        const std::size_t take = std::min(frames - produced, available);
        for (std::size_t i = 0; i < take * channels; ++i) {
          out[produced * channels + i] = pcm_[pcm_pos_ + i];
        }
        pcm_pos_ += take * channels;
        produced += take;
        continue;
      }
      if (output_done_) break;
      if (!pump()) break;  // no output ready right now
    }

    pcm_.clear();
    pcm_pos_ = 0;
    return static_cast<long>(produced);
  }

 private:
  // Feeds one input buffer and drains one output buffer. Returns true when
  // new PCM was produced.
  bool pump() {
    if (!input_done_) {
      const ssize_t in_index = AMediaCodec_dequeueInputBuffer(codec_, 0);
      if (in_index >= 0) {
        std::size_t capacity = 0;
        uint8_t* buffer = AMediaCodec_getInputBuffer(codec_, static_cast<size_t>(in_index),
                                                     &capacity);
        const ssize_t read = AMediaExtractor_readSampleData(extractor_, buffer, capacity);
        if (read < 0) {
          AMediaCodec_queueInputBuffer(codec_, static_cast<size_t>(in_index), 0, 0, 0,
                                       AMEDIACODEC_BUFFER_FLAG_END_OF_STREAM);
          input_done_ = true;
        } else {
          const int64_t pts = AMediaExtractor_getSampleTime(extractor_);
          AMediaCodec_queueInputBuffer(codec_, static_cast<size_t>(in_index), 0,
                                       static_cast<size_t>(read), static_cast<uint64_t>(pts), 0);
          AMediaExtractor_advance(extractor_);
        }
      }
    }

    AMediaCodecBufferInfo info;
    std::memset(&info, 0, sizeof(info));
    const ssize_t out_index = AMediaCodec_dequeueOutputBuffer(codec_, &info, 1000);
    if (out_index >= 0) {
      if ((info.flags & AMEDIACODEC_BUFFER_FLAG_END_OF_STREAM) != 0) output_done_ = true;
      if (info.size > 0) {
        std::size_t capacity = 0;
        uint8_t* buffer = AMediaCodec_getOutputBuffer(codec_, static_cast<size_t>(out_index),
                                                      &capacity);
        const std::size_t samples = static_cast<std::size_t>(info.size) / sizeof(int16_t);
        const auto* pcm16 = reinterpret_cast<const int16_t*>(buffer + info.offset);
        pcm_.reserve(samples);
        for (std::size_t i = 0; i < samples; ++i) {
          pcm_.push_back(static_cast<float>(pcm16[i]) / 32768.0f);
        }
      }
      AMediaCodec_releaseOutputBuffer(codec_, static_cast<size_t>(out_index), false);
      return info.size > 0;
    }
    if (out_index == AMEDIACODEC_INFO_OUTPUT_FORMAT_CHANGED) {
      AMediaFormat* format = AMediaCodec_getOutputFormat(codec_);
      if (format != nullptr) {
        AMediaFormat_getInt32(format, AMEDIAFORMAT_KEY_CHANNEL_COUNT, &channels_);
        AMediaFormat_getInt32(format, AMEDIAFORMAT_KEY_SAMPLE_RATE, &sample_rate_);
        AMediaFormat_delete(format);
      }
      return false;
    }
    return false;
  }

  AMediaExtractor* extractor_ = nullptr;
  AMediaCodec* codec_ = nullptr;
  std::string mime_;
  int channels_ = 2;
  int sample_rate_ = 44100;
  double duration_ = 0.0;
  bool ok_ = false;
  bool input_done_ = false;
  bool output_done_ = false;
  std::vector<float> pcm_;
  std::size_t pcm_pos_ = 0;
};

}  // namespace

std::unique_ptr<IAudioDecoder> make_m4a_decoder(IByteSource* /*source*/,
                                                const std::string& file_path) {
  // MediaCodec reads the file itself: feeding it through IByteSource would
  // mean re-implementing the extractor's seeking for no benefit.
  std::unique_ptr<MediaCodecDecoder> d(new MediaCodecDecoder(file_path));
  if (!d->valid()) return nullptr;
  return std::unique_ptr<IAudioDecoder>(d.release());
}

}  // namespace esm
