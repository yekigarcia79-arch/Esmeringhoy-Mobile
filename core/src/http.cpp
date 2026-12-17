// Header helpers shared by every transport implementation.
#include "esm/http.h"

#include "esm/common.h"

namespace esm {

std::string header_key(const std::string& name) { return ascii_lower(name); }

std::string HttpResponse::header(const std::string& name) const {
  auto it = headers.find(header_key(name));
  return it == headers.end() ? std::string{} : it->second;
}

}  // namespace esm
