OpenPano source: https://github.com/ppwwyyxx/OpenPano/tree/f9b246945e891b67e200def47e399bf591422c9e
Eigen source: https://gitlab.com/libeigen/eigen/-/tree/3.4.0

The Android build uses OpenPano's translation mode with ordered, EXIF-oriented
PNG inputs. The bridge sets configuration directly. The vendored image I/O is
PNG-only, and OpenPano's fatal error handlers throw exceptions so JNI can report
a failed stitch to Kotlin. Upstream licenses are included with the sources.
