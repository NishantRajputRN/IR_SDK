package com.irsdk

import android.content.ContentValues
import android.graphics.BitmapFactory
import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.MediaScannerConnection
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import androidx.exifinterface.media.ExifInterface
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.Promise
import java.io.File
import java.util.UUID
import java.io.FileOutputStream
import java.util.concurrent.Executors

class IrSdkModule(reactContext: ReactApplicationContext) :
  NativeIrSdkSpec(reactContext) {

  /**
   * Vision Camera may store the sensor pixels unrotated and describe the
   * intended display rotation in EXIF. BitmapFactory ignores that metadata.
   * Normalize it before processing because a newly encoded crop no longer
   * carries the source EXIF orientation.
   */
  private fun decodeOrientedBitmap(path: String, maxEdge: Int? = null): Bitmap {
    val options = BitmapFactory.Options()
    if (maxEdge != null) {
      options.inJustDecodeBounds = true
      BitmapFactory.decodeFile(path, options)
      options.inJustDecodeBounds = false
      options.inSampleSize = 1
      val edge = maxOf(options.outWidth, options.outHeight)
      while (edge / options.inSampleSize > maxEdge * 2) options.inSampleSize *= 2
    }
    val source = BitmapFactory.decodeFile(path, options)
      ?: throw IllegalArgumentException("Unable to decode image")
    val orientation = try {
      ExifInterface(path).getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_NORMAL
      )
    } catch (_: Exception) {
      ExifInterface.ORIENTATION_NORMAL
    }
    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> {
        matrix.setRotate(90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> {
        matrix.setRotate(-90f)
        matrix.postScale(-1f, 1f)
      }
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
      else -> return source
    }
    val normalized = Bitmap.createBitmap(
      source,
      0,
      0,
      source.width,
      source.height,
      matrix,
      true
    )
    if (normalized !== source) source.recycle()
    return normalized
  }

  override fun multiply(a: Double, b: Double): Double {
    return a * b
  }

  override fun ensureExifOrientation(
    uri: String,
    orientation: String,
    width: Double,
    height: Double,
    promise: Promise
  ) {
    try {
      val path = uri.removePrefix("file://")
      val file = File(path)
      if (!file.exists()) throw IllegalArgumentException("Image file does not exist: $uri")

      val exif = ExifInterface(path)
      val currentOrientation = exif.getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_UNDEFINED
      )
      // Queued JPEGs may have no capture metadata. Preserve their display orientation.
      if (orientation == "preserve") {
        if (currentOrientation in ExifInterface.ORIENTATION_NORMAL..ExifInterface.ORIENTATION_ROTATE_270) {
          promise.resolve(currentOrientation)
        } else {
          writeUprightExif(file)
          promise.resolve(ExifInterface.ORIENTATION_NORMAL)
        }
        return
      }

      val normalizedExpectedOrientation = orientation.lowercase()
      if (normalizedExpectedOrientation != "portrait" && normalizedExpectedOrientation != "landscape") {
        throw IllegalArgumentException("Unsupported capture orientation: $orientation")
      }

      if (!width.isFinite() || !height.isFinite() || width <= 0 || height <= 0) {
        throw IllegalArgumentException("Unable to read captured image dimensions")
      }

      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      require(bounds.outWidth > 0 && bounds.outHeight > 0) {
        "Unable to read captured JPEG dimensions"
      }
      val pixelsAreLandscape = bounds.outWidth > bounds.outHeight
      val currentTagIsValid = currentOrientation in
        ExifInterface.ORIENTATION_NORMAL..ExifInterface.ORIENTATION_ROTATE_270
      val currentTagSwapsDimensions = currentOrientation in
        ExifInterface.ORIENTATION_TRANSPOSE..ExifInterface.ORIENTATION_ROTATE_270
      val currentDisplaysLandscape = pixelsAreLandscape != currentTagSwapsDimensions
      val currentMatchesExpected = currentTagIsValid &&
        currentDisplaysLandscape == (normalizedExpectedOrientation == "landscape")
      val resolvedOrientation = if (currentMatchesExpected) {
        currentOrientation
      } else {
        when {
          pixelsAreLandscape && normalizedExpectedOrientation == "landscape" ->
            ExifInterface.ORIENTATION_NORMAL
          pixelsAreLandscape -> ExifInterface.ORIENTATION_ROTATE_270
          normalizedExpectedOrientation == "portrait" -> ExifInterface.ORIENTATION_NORMAL
          else -> ExifInterface.ORIENTATION_ROTATE_90
        }
      }

      // Persist an explicit tag even when the vendor reports a default value.
      exif.setAttribute(ExifInterface.TAG_ORIENTATION, resolvedOrientation.toString())
      exif.saveAttributes()
      val verifiedOrientation = ExifInterface(path).getAttributeInt(
        ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_UNDEFINED
      )
      check(verifiedOrientation == resolvedOrientation) {
        "Could not verify saved JPEG EXIF orientation"
      }
      promise.resolve(resolvedOrientation)
    } catch (error: Exception) {
      promise.reject("E_EXIF_ORIENTATION", error.message, error)
    }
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

  override fun detectShelf(uri: String, promise: Promise) {
    try {
      val path = uri.removePrefix("file://")
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
        throw IllegalArgumentException("Unable to read image for shelf detection")
      }

      var sampleSize = 1
      while (bounds.outWidth / sampleSize > 640 || bounds.outHeight / sampleSize > 640) {
        sampleSize *= 2
      }
      val bitmap = BitmapFactory.decodeFile(
        path,
        BitmapFactory.Options().apply { inSampleSize = sampleSize }
      ) ?: throw IllegalArgumentException("Unable to decode image for shelf detection")

      val width = bitmap.width
      val height = bitmap.height
      val pixels = IntArray(width * height)
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
      bitmap.recycle()

      fun luminance(pixel: Int): Int {
        val red = pixel shr 16 and 0xff
        val green = pixel shr 8 and 0xff
        val blue = pixel and 0xff
        return (red * 30 + green * 59 + blue * 11) / 100
      }

      val columnEdges = DoubleArray(width)
      val rowEdges = DoubleArray(height)
      var edgeTotal = 0.0
      var edgeSamples = 0
      for (y in 2 until height - 2 step 2) {
        for (x in 2 until width - 2 step 2) {
          val horizontal = kotlin.math.abs(
            luminance(pixels[y * width + x + 1]) -
              luminance(pixels[y * width + x - 1])
          )
          val vertical = kotlin.math.abs(
            luminance(pixels[(y + 1) * width + x]) -
              luminance(pixels[(y - 1) * width + x])
          )
          columnEdges[x] += horizontal.toDouble()
          rowEdges[y] += vertical.toDouble()
          edgeTotal += horizontal + vertical
          edgeSamples += 1
        }
      }

      fun strongest(values: DoubleArray, startRatio: Double, endRatio: Double): Int {
        val start = (values.size * startRatio).toInt().coerceIn(0, values.lastIndex)
        val end = (values.size * endRatio).toInt().coerceIn(start, values.lastIndex)
        var selected = start
        for (index in start..end) {
          if (values[index] > values[selected]) selected = index
        }
        return selected
      }

      val left = strongest(columnEdges, 0.03, 0.45)
      val right = strongest(columnEdges, 0.55, 0.97)
      val top = strongest(rowEdges, 0.03, 0.4)
      val bottom = strongest(rowEdges, 0.6, 0.97)
      val detectedWidthRatio = (right - left).toDouble() / width
      val detectedHeightRatio = (bottom - top).toDouble() / height
      val detectionIsUsable = detectedWidthRatio >= 0.3 &&
        detectedHeightRatio >= 0.35 &&
        detectedWidthRatio * detectedHeightRatio >= 0.18
      val averageEdge = if (edgeSamples > 0) edgeTotal / edgeSamples else 0.0
      val boundaryEdge = (
        columnEdges[left] / (height / 2.0).coerceAtLeast(1.0) +
          columnEdges[right] / (height / 2.0).coerceAtLeast(1.0) +
          rowEdges[top] / (width / 2.0).coerceAtLeast(1.0) +
          rowEdges[bottom] / (width / 2.0).coerceAtLeast(1.0)
        ) / 4.0
      val confidence = if (averageEdge > 0 && detectionIsUsable) {
        (boundaryEdge / (averageEdge * 2.5)).coerceIn(0.0, 1.0)
      } else 0.0

      val safeLeft = if (detectionIsUsable) left else (width * 0.05).toInt()
      val safeRight = if (detectionIsUsable) right else (width * 0.95).toInt()
      val safeTop = if (detectionIsUsable) top else (height * 0.05).toInt()
      val safeBottom = if (detectionIsUsable) bottom else (height * 0.95).toInt()

      fun point(x: Int, y: Int) = Arguments.createMap().apply {
        putDouble("x", x.toDouble() / width * 100.0)
        putDouble("y", y.toDouble() / height * 100.0)
      }
      val points = Arguments.createArray().apply {
        pushMap(point(safeLeft, safeTop))
        pushMap(point(safeRight, safeTop))
        pushMap(point(safeRight, safeBottom))
        pushMap(point(safeLeft, safeBottom))
      }
      promise.resolve(Arguments.createMap().apply {
        putArray("points", points)
        putDouble("confidence", confidence)
      })
    } catch (error: Exception) {
      promise.reject("E_SHELF_DETECTION", error.message, error)
    }
  }

  override fun analyzeBlur(uri: String, promise: Promise) {
    try {
      val path = uri.removePrefix("file://")
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      var sampleSize = 1
      while (bounds.outWidth / sampleSize > 800 || bounds.outHeight / sampleSize > 800) {
        sampleSize *= 2
      }
      val bitmap = BitmapFactory.decodeFile(
        path,
        BitmapFactory.Options().apply { inSampleSize = sampleSize }
      ) ?: throw IllegalArgumentException("Unable to decode image for blur analysis")
      val width = bitmap.width
      val height = bitmap.height
      val pixels = IntArray(width * height)
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
      bitmap.recycle()
      fun gray(pixel: Int): Double {
        val red = pixel shr 16 and 0xff
        val green = pixel shr 8 and 0xff
        val blue = pixel and 0xff
        return (red * 30 + green * 59 + blue * 11) / 100.0
      }
      var count = 0
      var sum = 0.0
      var sumSquares = 0.0
      for (y in 1 until height - 1 step 2) {
        for (x in 1 until width - 1 step 2) {
          val center = gray(pixels[y * width + x])
          val laplacian = gray(pixels[(y - 1) * width + x]) +
            gray(pixels[(y + 1) * width + x]) +
            gray(pixels[y * width + x - 1]) +
            gray(pixels[y * width + x + 1]) - 4.0 * center
          sum += laplacian
          sumSquares += laplacian * laplacian
          count += 1
        }
      }
      val mean = if (count > 0) sum / count else 0.0
      val variance = if (count > 0) sumSquares / count - mean * mean else 0.0
      val threshold = 85.0
      promise.resolve(Arguments.createMap().apply {
        putDouble("variance", variance)
        putDouble("threshold", threshold)
        putBoolean("isBlurry", variance < threshold)
      })
    } catch (error: Exception) {
      promise.reject("E_BLUR_ANALYSIS", error.message, error)
    }
  }

  private fun writeUprightExif(file: File) {
    ExifInterface(file.absolutePath).apply {
      setAttribute(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL.toString())
      saveAttributes()
    }
  }

  override fun cropImage(
    uri: String,
    x: Double,
    y: Double,
    width: Double,
    height: Double,
    promise: Promise
  ) {
    try {
      val source = decodeOrientedBitmap(uri.removePrefix("file://"))
      val left = (x.coerceIn(0.0, 1.0) * source.width).toInt()
      val top = (y.coerceIn(0.0, 1.0) * source.height).toInt()
      val cropWidth = (width.coerceIn(0.01, 1.0) * source.width).toInt()
        .coerceAtMost(source.width - left)
      val cropHeight = (height.coerceIn(0.01, 1.0) * source.height).toInt()
        .coerceAtMost(source.height - top)
      val cropped = Bitmap.createBitmap(source, left, top, cropWidth, cropHeight)
      val output = File(reactApplicationContext.cacheDir, "ir-crop-${UUID.randomUUID()}.jpg")
      FileOutputStream(output).use { stream ->
        cropped.compress(Bitmap.CompressFormat.JPEG, 100, stream)
      }
      if (cropped !== source) cropped.recycle()
      source.recycle()
      writeUprightExif(output)
      promise.resolve("file://${output.absolutePath}")
    } catch (error: Exception) {
      promise.reject("E_IMAGE_CROP", error.message, error)
    }
  }

  override fun savePanorama(uri: String, promise: Promise) {
    panoramaExecutor.execute {
      try {
        val context = reactApplicationContext
        val source = File(uri.removePrefix("file://")).canonicalFile
        require(source.parentFile == context.cacheDir.canonicalFile &&
          source.name.startsWith("ir-stitched-") && source.extension == "jpg" && source.isFile) {
          "The panorama is no longer available. Generate the preview again."
        }
        val fileName = "Shelf-panorama-${UUID.randomUUID()}.jpg"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          val resolver = context.contentResolver
          val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
            put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
            put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Performics")
            put(MediaStore.Images.Media.IS_PENDING, 1)
          }
          val target = checkNotNull(resolver.insert(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values
          )) { "Could not create the panorama file." }
          try {
            checkNotNull(resolver.openOutputStream(target)).use { output ->
              source.inputStream().use { it.copyTo(output) }
            }
            val published = ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }
            check(resolver.update(target, published, null, null) == 1) {
              "Could not publish the panorama file."
            }
          } catch (error: Exception) {
            resolver.delete(target, null, null)
            throw error
          }
        } else {
          val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES), "Performics")
          check(folder.isDirectory || folder.mkdirs()) { "Could not create the Performics album." }
          val target = File(folder, fileName)
          try {
            source.copyTo(target)
          } catch (error: Exception) {
            target.delete()
            throw error
          }
          MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf("image/jpeg"), null)
        }
        promise.resolve("Pictures/Performics")
      } catch (error: Exception) {
        promise.reject("E_SAVE_PANORAMA", error.message, error)
      }
    }
  }

  override fun checkShelfOverlap(
    referenceUri: String, imageUri: String, direction: String,
    minimumOverlap: Double, live: Boolean, promise: Promise
  ) {
    overlapExecutor.execute {
      try {
        ensureShelfVisionReady()
        val maxSize = if (live) 800 else 1200
        val overlap = ShelfPanorama.checkPair(referenceUri, direction, minimumOverlap, maxSize) { reference ->
          val uri = if (reference) referenceUri else imageUri
          decodeOrientedBitmap(uri.removePrefix("file://"), maxSize)
        }
        promise.resolve(Arguments.createMap().apply {
          putBoolean("matches", overlap != null)
          putDouble("overlapPercent", overlap?.percent ?: 0.0)
          putDouble("drift", overlap?.drift ?: 0.0)
        })
      } catch (error: Exception) {
        promise.reject("E_SHELF_OVERLAP", error.message, error)
      } catch (error: LinkageError) {
        promise.reject("E_SHELF_OVERLAP", "Could not load shelf alignment.", error)
      }
    }
  }

  override fun stitchImages(
    uris: com.facebook.react.bridge.ReadableArray,
    minOverlapPercent: Double,
    promise: Promise
  ) {
    try {
      val paths = (0 until uris.size()).map { index ->
        uris.getString(index)?.removePrefix("file://")
          ?: throw IllegalArgumentException("Image ${index + 1} has no URI")
      }
      require(paths.isNotEmpty()) { "At least one image is required" }
      panoramaExecutor.execute {
        try {
          ensureShelfVisionReady()
          // OpenPano is tuned for shelf captures. Other thresholds retain
          // the existing stitcher, which enforces the requested minimum.
          val panorama = if (minOverlapPercent == 15.0) {
            try {
              OpenPano.stitch(reactApplicationContext.cacheDir, paths.size) {
                decodeOrientedBitmap(paths[it], 1200)
              }
            } catch (error: Exception) {
              android.util.Log.w(NAME, "OpenPano failed; trying shelf stitcher", error)
              null
            } catch (error: LinkageError) {
              android.util.Log.w(NAME, "OpenPano unavailable; trying shelf stitcher", error)
              null
            }
          } else null
          val result = if (panorama != null) {
            android.util.Log.i(NAME, "Shelf panorama stitched with OpenPano")
            ShelfPanorama.Result(panorama, emptyList())
          } else {
            val minimumOverlap = minOverlapPercent.coerceIn(10.0, 70.0)
            try {
              ShelfPanorama.stitch(paths.size, minimumOverlap) {
                decodeOrientedBitmap(paths[it], 1200)
              }
            } catch (_: ShelfPanorama.InsufficientOverlap) {
              // Retry at the same feature scale used by live overlap validation.
              ShelfPanorama.stitch(paths.size, minimumOverlap, maxSize = 800) {
                decodeOrientedBitmap(paths[it], 800)
              }
            }
          }
          val outputFile = File(reactApplicationContext.cacheDir, "ir-stitched-${UUID.randomUUID()}.jpg")
          try {
            FileOutputStream(outputFile).use { stream ->
              check(result.bitmap.compress(Bitmap.CompressFormat.JPEG, 92, stream)) {
                "Could not save the shelf panorama."
              }
            }
            writeUprightExif(outputFile)
          } catch (error: Exception) {
            outputFile.delete()
            throw error
          } finally {
            result.bitmap.recycle()
          }

          val overlapResults = Arguments.createArray()
          result.matches.forEach { match ->
            overlapResults.pushMap(Arguments.createMap().apply {
              putInt("first", match.first)
              putInt("second", match.second)
              putDouble("overlapPercent", match.overlap)
              putDouble("confidence", match.confidence)
            })
          }
          promise.resolve(Arguments.createMap().apply {
            putString("combinedImagePath", "file://${outputFile.absolutePath}")
            putArray("overlapResults", overlapResults)
          })
        } catch (error: Exception) {
          promise.reject("E_IMAGE_STITCH", error.message, error)
        } catch (error: LinkageError) {
          promise.reject("E_IMAGE_STITCH", "Could not load the shelf stitching library.", error)
        }
      }
    } catch (error: Exception) {
      promise.reject("E_IMAGE_STITCH", error.message, error)
    }
  }

  private fun ensureShelfVisionReady() {
    val delivery = try {
      Class.forName("com.performics.ShelfVisionDelivery")
    } catch (_: ClassNotFoundException) { return }
    try {
      delivery.getMethod("ensureReady", android.content.Context::class.java, android.app.Activity::class.java)
        .invoke(null, reactApplicationContext, reactApplicationContext.currentActivity)
    } catch (error: java.lang.reflect.InvocationTargetException) {
      throw IllegalStateException(error.targetException.message ?: "Could not prepare image processing.", error.targetException)
    }
  }

  companion object {
    private val overlapExecutor = Executors.newSingleThreadExecutor()
    private val panoramaExecutor = Executors.newSingleThreadExecutor()
    const val NAME = NativeIrSdkSpec.NAME
  }
}
