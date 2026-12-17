// Port of public/js/spotify.js — playlist import parsing.
//
// Accepts a Spotify CSV export, a plain "Artist - Title" list, or JSON
// (array or {tracks:[...]}), then dedupes case/punctuation-insensitively and
// truncates to the import limit.
#pragma once

#include <string>
#include <vector>

namespace esm {

struct PlaylistRow {
  std::string title;
  std::string artist;
  std::string album;
  double dur_secs = 0.0;
};

struct PlaylistImport {
  std::vector<PlaylistRow> rows;
  int skipped = 0;
};

// RFC4180-ish parser: quoted fields, doubled quotes, CRLF and LF.
std::vector<std::vector<std::string>> parse_csv(const std::string& text);

// "1:23" / "1:02:03" or milliseconds ("201000").
double spotify_to_seconds(const std::string& raw);

// Full import path: JSON when the text starts with [ or {, CSV otherwise.
PlaylistImport parse_playlist_export(const std::string& text, std::size_t limit = 500);

}  // namespace esm
