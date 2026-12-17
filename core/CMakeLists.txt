cmake_minimum_required(VERSION 3.22)
project(esm_core CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(ESM_CORE_SOURCES
    src/common.cpp
    src/cache.cpp
    src/prefs.cpp
    src/http.cpp
    src/api.cpp
    src/model.cpp
    src/queue.cpp
    src/tail.cpp
    src/decoder.cpp
    src/decoder_dr.cpp
    src/engine.cpp
    src/preloader.cpp
    src/media.cpp
    src/spotify.cpp
)

# Platform sink: AAudio on Android, a silent sink everywhere else so the
# engine still links for host tests.
if(ANDROID)
  list(APPEND ESM_CORE_SOURCES
       src/android/aaudio_output.cpp
       src/android/mediacodec_decoder.cpp)
else()
  list(APPEND ESM_CORE_SOURCES src/null_output.cpp)
endif()

add_library(esm_core STATIC ${ESM_CORE_SOURCES})
target_include_directories(esm_core
    PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include
    PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/third_party)

if(ANDROID)
  target_link_libraries(esm_core PUBLIC aaudio mediandk log)
else()
  target_link_libraries(esm_core PUBLIC)
endif()

option(ESM_BUILD_TESTS "Build the host test binary" OFF)
if(ESM_BUILD_TESTS)
  enable_testing()
  add_executable(esm_core_tests tests/test_main.cpp)
  target_link_libraries(esm_core_tests PRIVATE esm_core)
  add_test(NAME esm_core_tests COMMAND esm_core_tests)
endif()
