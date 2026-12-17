// Audio decoding.
//
// The Rust engine used Symphonia (aac/flac/mp3/vorbis/isomp4) through rodio.
// The C++ engine keeps the same split: a byte source, a decoder that yields
// interleaved float frames, and a sink that pulls them.
//
// Implementations:
//   flac -> dr_flac   (vendored, public domain, host + Android)
//   mp3  -> dr_mp3    (vendored, public domain, host + Android)
//   m4a/aac -> Android MediaCodec through the NDK C API (Android only)
//              MediaCodec is the only AAC decoder an app may legally ship on
//              Android, and it is hardware accelerated; fdk-aac would add a
//              licence obligation for no gain.
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <string>

namespace esm {

enum class AudioFormat { kUnknown, kFlac, kMp3, kM4a };

// Random-access byte stream. Both the whole-file and growing-file readers
// implement this so a decoder does not care which one it got.
class IByteSource {
 public:
  virtual ~IByteSource() = default;
  virtual std::size_t read(char* buf, std::size_t len) = 0;
  virtual bool seek(std::uint64_t pos) = 0;
  virtual std::uint64_t tell() const = 0;
  // Total length when known; 0 while a stream is still growing.
  virtual std::uint64_t length() const = 0;
};

class IAudioDecoder {
 public:
  virtual ~IAudioDecoder() = default;

  virtual int sample_rate() const = 0;
  virtual int channels() const = 0;
  // 0 when the container does not carry a duration (live stream).
  virtual double duration_secs() const = 0;

  virtual bool seek(double secs) = 0;
  // Reads up to `frames` frames of interleaved float samples.
  // Returns frames read; 0 at end of stream; -1 on error.
  virtual long read_frames(float* out, std::size_t frames) = 0;
};

// Container sniffing on the first bytes: 'fLaC', an MPEG frame sync, or an
// ISO-BMFF 'ftyp' box.
AudioFormat sniff_format(const char* head, std::size_t len);

class TailFile;

// Byte sources handed to the decoders. The FILE* stays owned by the caller.
std::unique_ptr<IByteSource> make_file_source(std::FILE* file);
std::unique_ptr<IByteSource> make_tail_source(TailFile* file);

std::unique_ptr<IAudioDecoder> make_flac_decoder(IByteSource* source);
std::unique_ptr<IAudioDecoder> make_mp3_decoder(IByteSource* source);

// Returns nullptr on non-Android builds.
std::unique_ptr<IAudioDecoder> make_m4a_decoder(IByteSource* source, const std::string& file_path);

// Picks a decoder for `source` using the sniffed container. `file_path` is
// needed only by MediaCodec, which wants a real descriptor.
std::unique_ptr<IAudioDecoder> make_decoder_for(IByteSource* source, const std::string& file_path);

}  // namespace esm
