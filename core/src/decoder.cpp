// Byte sources and decoder selection.
#include "esm/decoder.h"

#include <cstdio>
#include <cstring>

#include "esm/tail.h"

namespace esm {

// ------------------------------------------------------------ FileByteSource
class FileByteSource : public IByteSource {
 public:
  explicit FileByteSource(std::FILE* f) : file_(f) {
    const long here = std::ftell(file_);
    std::fseek(file_, 0, SEEK_END);
    length_ = static_cast<std::uint64_t>(std::ftell(file_));
    std::fseek(file_, here, SEEK_SET);
  }

  std::size_t read(char* buf, std::size_t len) override {
    const std::size_t n = std::fread(buf, 1, len, file_);
    pos_ += n;
    return n;
  }

  bool seek(std::uint64_t pos) override {
    if (std::fseek(file_, static_cast<long>(pos), SEEK_SET) != 0) return false;
    pos_ = pos;
    return true;
  }

  std::uint64_t tell() const override { return pos_; }
  std::uint64_t length() const override { return length_; }

 private:
  std::FILE* file_;
  std::uint64_t pos_ = 0;
  std::uint64_t length_ = 0;
};

// ------------------------------------------------------------ TailByteSource
class TailByteSource : public IByteSource {
 public:
  explicit TailByteSource(TailFile* file) : file_(file) {}

  std::size_t read(char* buf, std::size_t len) override { return file_->read(buf, len); }
  bool seek(std::uint64_t pos) override { return file_->seek(pos); }
  std::uint64_t tell() const override { return file_->tell(); }
  std::uint64_t length() const override { return 0; }  // still growing

 private:
  TailFile* file_;
};

std::unique_ptr<IByteSource> make_file_source(std::FILE* file) {
  return std::unique_ptr<IByteSource>(new FileByteSource(file));
}

std::unique_ptr<IByteSource> make_tail_source(TailFile* file) {
  return std::unique_ptr<IByteSource>(new TailByteSource(file));
}

// ------------------------------------------------------------------- sniffing
AudioFormat sniff_format(const char* head, std::size_t len) {
  if (head == nullptr) return AudioFormat::kUnknown;
  if (len >= 4 && std::memcmp(head, "fLaC", 4) == 0) return AudioFormat::kFlac;
  if (len >= 8 && std::memcmp(head + 4, "ftyp", 4) == 0) return AudioFormat::kM4a;
  if (len >= 2) {
    const auto b0 = static_cast<unsigned char>(head[0]);
    const auto b1 = static_cast<unsigned char>(head[1]);
    // MPEG audio frame sync: 11 set bits. ID3 tags start with "ID3" instead.
    if (b0 == 0xFF && (b1 & 0xE0) == 0xE0) return AudioFormat::kMp3;
    if (len >= 3 && std::memcmp(head, "ID3", 3) == 0) return AudioFormat::kMp3;
  }
  return AudioFormat::kUnknown;
}

std::unique_ptr<IAudioDecoder> make_decoder_for(IByteSource* source,
                                                const std::string& file_path) {
  if (source == nullptr) return nullptr;
  char head[16] = {0};
  const std::uint64_t start = source->tell();
  const std::size_t n = source->read(head, sizeof(head));
  source->seek(start);
  if (n == 0) return nullptr;

  switch (sniff_format(head, n)) {
    case AudioFormat::kFlac:
      return make_flac_decoder(source);
    case AudioFormat::kMp3:
      return make_mp3_decoder(source);
    case AudioFormat::kM4a:
      return make_m4a_decoder(source, file_path);
    case AudioFormat::kUnknown:
      break;
  }
  // Fall back to FLAC's own probing: dr_flac rejects a non-FLAC stream
  // cleanly, which is cheaper than guessing again here.
  return make_flac_decoder(source);
}

}  // namespace esm
