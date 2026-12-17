// FLAC and MP3 decoding through dr_libs (vendored single-header, public
// domain). These replace Symphonia's flac/mp3 paths from the Rust engine.
#define DR_FLAC_IMPLEMENTATION
#define DR_MP3_IMPLEMENTATION
#include "dr_flac.h"
#include "dr_mp3.h"

#include "esm/decoder.h"

namespace esm {
namespace {

// --------------------------------------------------------------- callbacks
std::size_t flac_read_cb(void* user, void* out, std::size_t bytes) {
  return static_cast<IByteSource*>(user)->read(static_cast<char*>(out), bytes);
}

drflac_bool32 flac_seek_cb(void* user, int offset, drflac_seek_origin origin) {
  auto* src = static_cast<IByteSource*>(user);
  const long long base = origin == DRFLAC_SEEK_SET ? 0LL : static_cast<long long>(src->tell());
  const long long target = base + offset;
  if (target < 0) return DRFLAC_FALSE;
  return src->seek(static_cast<std::uint64_t>(target)) ? DRFLAC_TRUE : DRFLAC_FALSE;
}

drflac_bool32 flac_tell_cb(void* user, drflac_int64* cursor) {
  *cursor = static_cast<drflac_int64>(static_cast<IByteSource*>(user)->tell());
  return DRFLAC_TRUE;
}

std::size_t mp3_read_cb(void* user, void* out, std::size_t bytes) {
  return static_cast<IByteSource*>(user)->read(static_cast<char*>(out), bytes);
}

drmp3_bool32 mp3_seek_cb(void* user, int offset, drmp3_seek_origin origin) {
  auto* src = static_cast<IByteSource*>(user);
  const long long base = origin == DRMP3_SEEK_SET ? 0LL : static_cast<long long>(src->tell());
  const long long target = base + offset;
  if (target < 0) return DRMP3_FALSE;
  return src->seek(static_cast<std::uint64_t>(target)) ? DRMP3_TRUE : DRMP3_FALSE;
}

drmp3_bool32 mp3_tell_cb(void* user, drmp3_int64* cursor) {
  *cursor = static_cast<drmp3_int64>(static_cast<IByteSource*>(user)->tell());
  return DRMP3_TRUE;
}

// ------------------------------------------------------------------ FLAC
class FlacDecoder : public IAudioDecoder {
 public:
  explicit FlacDecoder(IByteSource* source) : source_(source) {
    flac_ = drflac_open(flac_read_cb, flac_seek_cb, flac_tell_cb, source_, nullptr);
  }
  ~FlacDecoder() override {
    if (flac_ != nullptr) drflac_close(flac_);
  }

  bool valid() const { return flac_ != nullptr; }

  int sample_rate() const override { return flac_ ? static_cast<int>(flac_->sampleRate) : 0; }
  int channels() const override { return flac_ ? static_cast<int>(flac_->channels) : 0; }

  double duration_secs() const override {
    if (flac_ == nullptr || flac_->sampleRate == 0) return 0.0;
    return static_cast<double>(flac_->totalPCMFrameCount) /
           static_cast<double>(flac_->sampleRate);
  }

  bool seek(double secs) override {
    if (flac_ == nullptr) return false;
    if (secs < 0.0) secs = 0.0;
    const auto frame = static_cast<drflac_uint64>(secs * flac_->sampleRate);
    return drflac_seek_to_pcm_frame(flac_, frame) == DRFLAC_TRUE;
  }

  long read_frames(float* out, std::size_t frames) override {
    if (flac_ == nullptr) return -1;
    return static_cast<long>(drflac_read_pcm_frames_f32(flac_, frames, out));
  }

 private:
  IByteSource* source_;
  drflac* flac_ = nullptr;
};

// ------------------------------------------------------------------- MP3
class Mp3Decoder : public IAudioDecoder {
 public:
  explicit Mp3Decoder(IByteSource* source) : source_(source) {
    ok_ = drmp3_init(&mp3_, mp3_read_cb, mp3_seek_cb, mp3_tell_cb, nullptr, source_, nullptr) ==
          DRMP3_TRUE;
  }

  bool valid() const { return ok_; }

  int sample_rate() const override { return ok_ ? static_cast<int>(mp3_.sampleRate) : 0; }
  int channels() const override { return ok_ ? static_cast<int>(mp3_.channels) : 0; }

  double duration_secs() const override {
    if (!ok_ || mp3_.sampleRate == 0) return 0.0;
    if (mp3_.totalPCMFrameCount == DRMP3_UINT64_MAX) return 0.0;  // unknown length
    return static_cast<double>(mp3_.totalPCMFrameCount) / static_cast<double>(mp3_.sampleRate);
  }

  bool seek(double secs) override {
    if (!ok_) return false;
    if (secs < 0.0) secs = 0.0;
    const auto frame = static_cast<drmp3_uint64>(secs * mp3_.sampleRate);
    return drmp3_seek_to_pcm_frame(&mp3_, frame) == DRMP3_TRUE;
  }

  long read_frames(float* out, std::size_t frames) override {
    if (!ok_) return -1;
    return static_cast<long>(drmp3_read_pcm_frames_f32(&mp3_, frames, out));
  }

 private:
  IByteSource* source_;
  drmp3 mp3_{};
  bool ok_ = false;
};

}  // namespace

std::unique_ptr<IAudioDecoder> make_flac_decoder(IByteSource* source) {
  if (source == nullptr) return nullptr;
  std::unique_ptr<FlacDecoder> d(new FlacDecoder(source));
  if (!d->valid()) return nullptr;
  return std::unique_ptr<IAudioDecoder>(d.release());
}

std::unique_ptr<IAudioDecoder> make_mp3_decoder(IByteSource* source) {
  if (source == nullptr) return nullptr;
  std::unique_ptr<Mp3Decoder> d(new Mp3Decoder(source));
  if (!d->valid()) return nullptr;
  return std::unique_ptr<IAudioDecoder>(d.release());
}

#ifndef __ANDROID__
// AAC/M4A is decoded by MediaCodec on Android (mediacodec_decoder.cpp). On a
// host build there is no AAC decoder, so the factory reports "unavailable"
// instead of pretending the track played.
std::unique_ptr<IAudioDecoder> make_m4a_decoder(IByteSource* /*source*/,
                                                const std::string& /*file_path*/) {
  return nullptr;
}
#endif

}  // namespace esm
