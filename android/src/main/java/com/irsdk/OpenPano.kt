package com.irsdk

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File

internal object OpenPano {
  private val loaded by lazy {
    try {
      System.loadLibrary("ir_openpano")
      true
    } catch (_: LinkageError) {
      false
    }
  }

  private external fun stitchPng(inputs: Array<String>, output: String): Boolean

  fun stitch(cacheDir: File, count: Int, decode: (Int) -> Bitmap): Bitmap? {
    if (count !in 2..8 || !loaded) return null
    val directory = java.nio.file.Files.createTempDirectory(cacheDir.toPath(), "ir-openpano-").toFile()
    try {
      val inputs = Array(count) { index ->
        val file = File(directory, "input-$index.png")
        val bitmap = decode(index)
        try {
          file.outputStream().use { stream ->
            check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream))
          }
        } finally {
          bitmap.recycle()
        }
        file.absolutePath
      }
      val output = File(directory, "panorama.png")
      return if (stitchPng(inputs, output.absolutePath)) {
        BitmapFactory.decodeFile(output.absolutePath)
      } else null
    } finally {
      directory.deleteRecursively()
    }
  }
}
