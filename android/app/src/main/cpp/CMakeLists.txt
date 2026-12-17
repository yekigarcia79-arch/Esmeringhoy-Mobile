cmake_minimum_required(VERSION 3.22)
project(esm_engine CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Portable engine lives outside the Android tree so host tests can build it.
set(ESM_CORE_DIR ${CMAKE_CURRENT_LIST_DIR}/../../../../../core)
add_subdirectory(${ESM_CORE_DIR} ${CMAKE_CURRENT_BINARY_DIR}/esm_core)

add_library(esm_engine SHARED
    jni_bridge.cpp
    jni_common.cpp
    http_jni.cpp
)

target_include_directories(esm_engine PRIVATE
    ${ESM_CORE_DIR}/include
    ${ESM_CORE_DIR}/third_party
)

target_link_libraries(esm_engine PRIVATE esm_core android log)
