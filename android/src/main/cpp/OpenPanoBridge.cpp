#include <jni.h>
#include <stdexcept>
#include <string>
#include <vector>
#include "lib/config.hh"
#include "lib/imgproc.hh"
#include "stitch/stitcher.hh"

namespace {
void configure() {
  config::CYLINDER = 0;
  config::TRANS = 1;
  config::ESTIMATE_CAMERA = 0;
  config::ORDERED_INPUT = true;
  config::CROP = 0;
  config::STRAIGHTEN = false;
  config::FOCAL_LENGTH = 37;
  config::MAX_OUTPUT_SIZE = 2200;
  config::LAZY_READ = 1;
  config::SIFT_WORKING_SIZE = 1000;
  config::NUM_OCTAVE = 4;
  config::NUM_SCALE = 7;
  config::SCALE_FACTOR = 1.4142135623;
  config::GAUSS_SIGMA = 1.4142135623;
  config::GAUSS_WINDOW_FACTOR = 6;
  config::JUDGE_EXTREMA_DIFF_THRES = 2e-3;
  config::CONTRAST_THRES = 4e-2;
  config::PRE_COLOR_THRES = 5e-2;
  config::EDGE_RATIO = 6;
  config::CALC_OFFSET_DEPTH = 4;
  config::OFFSET_THRES = 0.5;
  config::ORI_RADIUS = 4.5;
  config::ORI_HIST_SMOOTH_COUNT = 2;
  config::DESC_HIST_SCALE_FACTOR = 3;
  config::DESC_INT_FACTOR = 512;
  config::MATCH_REJECT_NEXT_RATIO = 0.8;
  config::RANSAC_ITERATIONS = 1500;
  config::RANSAC_INLIER_THRES = 3.5;
  config::INLIER_IN_MATCH_RATIO = 0.1;
  config::INLIER_IN_POINTS_RATIO = 0.04;
  config::SLOPE_PLAIN = 8e-3;
  config::LM_LAMBDA = 5;
  config::MULTIPASS_BA = 1;
  config::MULTIBAND = 0;
}

std::string path(JNIEnv* env, jstring value) {
  const char* chars = env->GetStringUTFChars(value, nullptr);
  if (!chars) throw std::runtime_error("Could not read image path");
  std::string result(chars);
  env->ReleaseStringUTFChars(value, chars);
  return result;
}
}

extern "C" JNIEXPORT jboolean JNICALL
Java_com_irsdk_OpenPano_stitchPng(JNIEnv* env, jobject, jobjectArray inputs, jstring output) {
  try {
    configure();
    std::vector<std::string> paths;
    for (jsize i = 0; i < env->GetArrayLength(inputs); ++i) {
      auto input = static_cast<jstring>(env->GetObjectArrayElement(inputs, i));
      paths.push_back(path(env, input));
      env->DeleteLocalRef(input);
    }
    if (paths.size() < 2) return JNI_FALSE;
    pano::Stitcher stitcher(paths);
    auto panorama = stitcher.build();
    if (panorama.width() <= 1 || panorama.height() <= 1) return JNI_FALSE;
    pano::write_rgb(path(env, output).c_str(), panorama);
    return JNI_TRUE;
  } catch (...) {
    return JNI_FALSE;
  }
}
