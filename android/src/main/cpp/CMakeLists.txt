cmake_minimum_required(VERSION 3.22)
project(ir_openpano LANGUAGES CXX)

set(PANO vendor/openpano)
file(GLOB PANO_SOURCES "${PANO}/feature/*.cc" "${PANO}/stitch/*.cc" "${PANO}/lib/*.cc")
add_library(ir_openpano SHARED OpenPanoBridge.cpp ${PANO_SOURCES}
  ${PANO}/third-party/lodepng/lodepng.cc)
target_compile_features(ir_openpano PRIVATE cxx_std_14)
# Required for Android devices using 16 KB memory pages.
target_link_options(ir_openpano PRIVATE "-Wl,-z,max-page-size=16384" "-Wl,-z,common-page-size=16384")
target_compile_definitions(ir_openpano PRIVATE EIGEN_MPL2_ONLY
  _LIBCPP_ENABLE_CXX17_REMOVED_RANDOM_SHUFFLE DISABLE_JPEG)
target_include_directories(ir_openpano PRIVATE ${PANO} ${PANO}/third-party vendor/eigen)
