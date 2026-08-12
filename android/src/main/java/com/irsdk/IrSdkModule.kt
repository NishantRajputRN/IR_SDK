package com.irsdk

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.Promise
import java.io.File
import java.util.UUID

class IrSdkModule(reactContext: ReactApplicationContext) :
  NativeIrSdkSpec(reactContext) {

  override fun multiply(a: Double, b: Double): Double {
    return a * b
  }

  override fun persistFile(uri: String, promise: Promise) {
    try {
      val source = File(uri.removePrefix("file://"))
      if (!source.exists()) throw IllegalArgumentException("Source image does not exist: $uri")
      val directory = File(reactApplicationContext.filesDir, "ir-sdk-uploads")
      if (!directory.exists() && !directory.mkdirs()) {
        throw IllegalStateException("Could not create persistent upload directory")
      }
      val extension = source.extension.ifBlank { "jpg" }
      val destination = File(directory, "${UUID.randomUUID()}.$extension")
      source.copyTo(destination, overwrite = false)
      promise.resolve("file://${destination.absolutePath}")
    } catch (error: Exception) {
      promise.reject("E_PERSIST_FILE", error.message, error)
    }
  }

  override fun deleteFile(uri: String, promise: Promise) {
    try {
      val file = File(uri.removePrefix("file://"))
      val uploadDirectory = File(reactApplicationContext.filesDir, "ir-sdk-uploads")
      val isOwnedFile = file.canonicalPath.startsWith(uploadDirectory.canonicalPath + File.separator)
      promise.resolve(isOwnedFile && (!file.exists() || file.delete()))
    } catch (error: Exception) {
      promise.reject("E_DELETE_FILE", error.message, error)
    }
  }

  companion object {
    const val NAME = NativeIrSdkSpec.NAME
  }
}
