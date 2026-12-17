// Port of engine/stream.rs (Tail + TailFile).
#include "esm/tail.h"

#include <chrono>
#include <thread>

namespace esm {
namespace {
constexpr int kPollMs = 15;  // matches the Rust sleep
}  // namespace

std::optional<TailFile> TailFile::open(const std::string& path, std::shared_ptr<Tail> tail) {
  std::FILE* f = std::fopen(path.c_str(), "rb");
  if (f == nullptr) return std::nullopt;
  return TailFile(f, std::move(tail));
}

TailFile::TailFile(TailFile&& other) noexcept
    : file_(other.file_), pos_(other.pos_), tail_(std::move(other.tail_)) {
  other.file_ = nullptr;
}

TailFile& TailFile::operator=(TailFile&& other) noexcept {
  if (this != &other) {
    if (file_ != nullptr) std::fclose(file_);
    file_ = other.file_;
    pos_ = other.pos_;
    tail_ = std::move(other.tail_);
    other.file_ = nullptr;
  }
  return *this;
}

TailFile::~TailFile() {
  if (file_ != nullptr) std::fclose(file_);
}

std::size_t TailFile::read(char* buf, std::size_t len) {
  for (;;) {
    const std::uint64_t avail = tail_->available();
    if (pos_ < avail) {
      const std::size_t want =
          static_cast<std::size_t>(std::min<std::uint64_t>(avail - pos_, len));
      if (std::fseek(file_, static_cast<long>(pos_), SEEK_SET) != 0) return 0;
      const std::size_t n = std::fread(buf, 1, want, file_);
      if (n == 0) return 0;
      pos_ += n;
      return n;
    }
    if (tail_->is_done()) return 0;  // end of stream (error surfaces via tail->error())
    std::this_thread::sleep_for(std::chrono::milliseconds(kPollMs));
  }
}

bool TailFile::seek(std::uint64_t pos) {
  // Seeking forward beyond what has been written would block forever, so it
  // is refused rather than attempted.
  if (pos > tail_->available()) return false;
  pos_ = pos;
  return true;
}

}  // namespace esm
