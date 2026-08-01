package com.irsdk

import com.facebook.react.bridge.ReactApplicationContext

class IrSdkModule(reactContext: ReactApplicationContext) :
  NativeIrSdkSpec(reactContext) {

  override fun multiply(a: Double, b: Double): Double {
    return a * b
  }

  companion object {
    const val NAME = NativeIrSdkSpec.NAME
  }
}
