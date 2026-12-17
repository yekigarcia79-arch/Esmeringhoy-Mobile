// Port of desktop/src-tauri/src/engine/stream.rs (Tail + TailFile).
//
// Play-while-downloading: the downloader appends to a `.part` file and
// publishes how far it has got; the decoder thread blocks in TailFile::read
// until bytes arrive. Blocking is fine there — it is not the audio thread.
#pragma once

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

namespace esm {

// How many bytes must exist before the decoder may open the file:
// ftyp/moov/sidx plus a couple of fragments (~20 s of audio).
constexpr std::uint64_t kPrebufferBytes = 400 * 1024;

class Tail {
 public:
  static std::shared_ptr<Tail> create() { return std::make_shared<Tail>(); }

  void advance(std::uint64_t bytes) { avail_.store(bytes); }
  void finish() { done_.store(true); }
  void fail(const std::string& message) {
    {
      std::lock_guard<std::mutex> lock(error_mu_);
      error_ = message;
    }
    finish();
  }

  std::uint64_t available() const { return avail_.load(); }
  bool is_done() const { return done_.load(); }

  std::optional<std::string> error() const {
    std::lock_guard<std::mutex> lock(error_mu_);
    return error_;
  }

 private:
  std::atomic<std::uint64_t> avail_{0};
  std::atomic<bool> done_{false};
  mutable std::mutex error_mu_;
  std::optional<std::string> error_;
};

// A file that grows while it is being read. Only ever used from the decoder
// thread, so the blocking loop is intentional.
class TailFile {
 public:
  static std::optional<TailFile> open(const std::string& path, std::shared_ptr<Tail> tail);

  // Returns bytes read; 0 means end of stream. Blocks while the writer is
  // still behind the read position.
  std::size_t read(char* buf, std::size_t len);
  // Returns false for a seek past the end (the length is unknown mid-stream).
  bool seek(std::uint64_t pos);
  std::uint64_t tell() const { return pos_; }

  TailFile(TailFile&& other) noexcept;
  TailFile& operator=(TailFile&& other) noexcept;
  TailFile(const TailFile&) = delete;
  TailFile& operator=(const TailFile&) = delete;
  ~TailFile();

 private:
  TailFile(std::FILE* file, std::shared_ptr<Tail> tail) : file_(file), tail_(std::move(tail)) {}

  std::FILE* file_ = nullptr;
  std::uint64_t pos_ = 0;
  std::shared_ptr<Tail> tail_;
};

}  // namespace esm
