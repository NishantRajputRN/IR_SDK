package com.irsdk

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.util.Log
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.DMatch
import org.opencv.core.MatOfKeyPoint
import org.opencv.core.Scalar
import org.opencv.core.KeyPoint
import org.opencv.core.Mat
import java.nio.FloatBuffer
import kotlin.math.max

internal object ShelfLightGlue {
  private const val EXTRACTOR = "lightglue/superpoint_512.onnx"
  private const val LIVE_EXTRACTOR = "lightglue/xfeat.onnx"
  private const val LIVE_MATCHER = "lightglue/xfeat_lighterglue.onnx"
  private const val MATCHER = "lightglue/superpoint_lightglue.onnx"
  const val FAST_POINTS = 128
  const val MAX_POINTS = 256
  private const val DESCRIPTOR_SIZE = 256
  private val environment by lazy { OrtEnvironment.getEnvironment() }
  private var extractorSession: OrtSession? = null
  private var matcherSession: OrtSession? = null
  private var liveExtractorSession: OrtSession? = null
  private var liveMatcherSession: OrtSession? = null

  private fun load(context: Context, asset: String): OrtSession {
    val model = context.assets.open(asset).use { it.readBytes() }
    return OrtSession.SessionOptions().use { options ->
      options.setIntraOpNumThreads(2)
      environment.createSession(model, options)
    }
  }

  @Synchronized
  fun describe(context: Context, gray: Mat, keys: MatOfKeyPoint, descriptors: Mat) {
    val extractor = extractorSession ?: load(context, EXTRACTOR).also { extractorSession = it }
    val padded = Mat()
    val normalized = Mat()
    try {
      val bottom = (8 - gray.rows() % 8) % 8
      val right = (8 - gray.cols() % 8) % 8
      Core.copyMakeBorder(gray, padded, 0, bottom, 0, right, Core.BORDER_CONSTANT, Scalar(0.0))
      padded.convertTo(normalized, CvType.CV_32F, 1.0 / 255)
      val pixels = FloatArray(normalized.rows() * normalized.cols())
      normalized.get(0, 0, pixels)
      val shape = longArrayOf(1, 1, normalized.rows().toLong(), normalized.cols().toLong())
      OnnxTensor.createTensor(environment, FloatBuffer.wrap(pixels), shape).use { image ->
        extractor.run(mapOf("image" to image)).use { result ->
          val points = (result[0] as OnnxTensor).longBuffer
          val scores = (result[1] as OnnxTensor).floatBuffer
          val data = (result[2] as OnnxTensor).floatBuffer
          val selected = mutableListOf<KeyPoint>()
          val values = FloatArray(scores.remaining() * DESCRIPTOR_SIZE)
          val row = FloatArray(DESCRIPTOR_SIZE)
          while (scores.hasRemaining()) {
            val x = points.get().toFloat()
            val y = points.get().toFloat()
            val score = scores.get()
            data.get(row)
            if (x < 0 || x >= gray.cols() || y < 0 || y >= gray.rows()) continue
            row.copyInto(values, selected.size * DESCRIPTOR_SIZE)
            selected.add(KeyPoint(x, y, 1f, -1f, score))
          }
          keys.fromArray(*selected.toTypedArray())
          if (selected.isNotEmpty()) {
            descriptors.create(selected.size, DESCRIPTOR_SIZE, CvType.CV_32F)
            descriptors.put(0, 0, values.copyOf(selected.size * DESCRIPTOR_SIZE))
          }
        }
      }
    } finally {
      normalized.release()
      padded.release()
    }
  }

  @Synchronized
  fun describeLive(context: Context, gray: Mat, keys: MatOfKeyPoint, descriptors: Mat) {
    val extractor = liveExtractorSession ?: load(context, LIVE_EXTRACTOR).also { liveExtractorSession = it }
    val padded = Mat()
    val normalized = Mat()
    try {
      // XFeat's descriptor grid needs dimensions divisible by 32.
      val bottom = (32 - gray.rows() % 32) % 32
      val right = (32 - gray.cols() % 32) % 32
      Core.copyMakeBorder(gray, padded, 0, bottom, 0, right, Core.BORDER_REPLICATE)
      padded.convertTo(normalized, CvType.CV_32F, 1.0 / 255)
      val area = normalized.rows() * normalized.cols()
      val pixels = FloatArray(area * 3)
      val channel = FloatArray(area)
      normalized.get(0, 0, channel)
      repeat(3) { channel.copyInto(pixels, it * area) }
      val shape = longArrayOf(1, 3, normalized.rows().toLong(), normalized.cols().toLong())
      OnnxTensor.createTensor(environment, FloatBuffer.wrap(pixels), shape).use { image ->
        extractor.run(mapOf("images" to image)).use { result ->
          val coordinates = (result.get("keypoints").get() as OnnxTensor).floatBuffer
          val scores = (result.get("scores").get() as OnnxTensor).floatBuffer
          val features = (result.get("descriptors").get() as OnnxTensor).floatBuffer
          val indices = (0 until scores.limit()).filter { index ->
            val x = coordinates[index * 2]
            val y = coordinates[index * 2 + 1]
            x >= 0 && x < gray.cols() && y >= 0 && y < gray.rows() && scores[index].isFinite()
          }.sortedByDescending { scores[it] }.take(512)
          if (indices.isEmpty()) return
          val selected = indices.map { index ->
            KeyPoint(coordinates[index * 2], coordinates[index * 2 + 1], 1f, -1f, scores[index])
          }
          val values = FloatArray(indices.size * 64)
          indices.forEachIndexed { row, index ->
            features.position(index * 64)
            features.get(values, row * 64, 64)
          }
          keys.fromArray(*selected.toTypedArray())
          descriptors.create(indices.size, 64, CvType.CV_32F)
          descriptors.put(0, 0, values)
        }
      }
    } finally {
      normalized.release()
      padded.release()
    }
  }

  private data class Features(val indices: List<Int>, val points: FloatArray, val descriptors: FloatArray)

  @Synchronized
  fun match(
    context: Context,
    source: Mat, sourceKeys: Array<KeyPoint>, sourceDescriptors: Mat,
    target: Mat, targetKeys: Array<KeyPoint>, targetDescriptors: Mat, maxPoints: Int, useLiveModel: Boolean, spreadAlongX: Boolean
  ): List<DMatch> {
    return try {
      runMatcher(context, source, sourceKeys, sourceDescriptors, target, targetKeys, targetDescriptors, maxPoints, useLiveModel, spreadAlongX)
    } catch (error: Exception) {
      Log.w("IRShelfPanorama", "LightGlue could not match the shelf strips", error)
      emptyList()
    } catch (error: LinkageError) {
      Log.w("IRShelfPanorama", "LightGlue runtime unavailable", error)
      emptyList()
    }
  }

  private fun runMatcher(
    context: Context,
    source: Mat, sourceKeys: Array<KeyPoint>, sourceDescriptors: Mat,
    target: Mat, targetKeys: Array<KeyPoint>, targetDescriptors: Mat, maxPoints: Int, useLiveModel: Boolean, spreadAlongX: Boolean
  ): List<DMatch> {
    val matcher = if (useLiveModel) {
      liveMatcherSession ?: load(context, LIVE_MATCHER).also { liveMatcherSession = it }
    } else {
      matcherSession ?: load(context, MATCHER).also { matcherSession = it }
    }
    val first = features(source, sourceKeys, sourceDescriptors, maxPoints, if (useLiveModel) spreadAlongX else null)
    val second = features(target, targetKeys, targetDescriptors, maxPoints, if (useLiveModel) spreadAlongX else null)
    val inputs = linkedMapOf<String, OnnxTensor>()
    try {
      inputs["kpts0"] = tensor(first.points, first.indices.size, 2)
      inputs["kpts1"] = tensor(second.points, second.indices.size, 2)
      inputs["desc0"] = tensor(first.descriptors, first.indices.size, sourceDescriptors.cols())
      inputs["desc1"] = tensor(second.descriptors, second.indices.size, targetDescriptors.cols())
      matcher.run(inputs).use { result ->
        if (useLiveModel) {
          val pairs = (result.get("matches").get() as OnnxTensor).longBuffer
          val scores = (result.get("scores").get() as OnnxTensor).floatBuffer
          return (0 until scores.limit()).mapNotNull { index ->
            val sourceIndex = first.indices.getOrNull(pairs[index * 2].toInt())
            val targetIndex = second.indices.getOrNull(pairs[index * 2 + 1].toInt())
            if (sourceIndex == null || targetIndex == null) null
            else DMatch(sourceIndex, targetIndex, 1f - scores[index])
          }
        }
        val indices = (result.get("matches0").get() as OnnxTensor).longBuffer
        val scores = (result.get("mscores0").get() as OnnxTensor).floatBuffer
        return first.indices.mapIndexedNotNull { index, sourceIndex ->
          val targetIndex = indices[index]
          if (targetIndex < 0 || targetIndex >= second.indices.size) null
          else DMatch(sourceIndex, second.indices[targetIndex.toInt()], 1f - scores[index])
        }
      }
    } finally {
      inputs.values.forEach { it.close() }
    }
  }

  private fun tensor(data: FloatArray, count: Int, dimensions: Int): OnnxTensor =
    OnnxTensor.createTensor(environment, FloatBuffer.wrap(data), longArrayOf(1, count.toLong(), dimensions.toLong()))

  private fun features(image: Mat, keys: Array<KeyPoint>, descriptors: Mat, maxPoints: Int, spreadAlongX: Boolean?): Features {
    val ranked = keys.indices.sortedByDescending { keys[it].response }
    val indices = if (spreadAlongX == null || ranked.size <= maxPoints) ranked.take(maxPoints) else {
      val dimension = if (spreadAlongX) image.cols() else image.rows()
      val groups = ranked.groupBy {
        val position = if (spreadAlongX) keys[it].pt.x else keys[it].pt.y
        (position * 3 / dimension).toInt().coerceIn(0, 2)
      }
      val distributed = groups.values.flatMap { it.take(maxPoints / 3) }.toSet()
      val fill = ranked.filterNot { it in distributed }.take(maxPoints - distributed.size)
      val selected = distributed + fill
      ranked.filter { it in selected }
    }
    val points = FloatArray(indices.size * 2)
    val data = FloatArray(indices.size * descriptors.cols())
    val row = FloatArray(descriptors.cols())
    val halfLongestSide = max(image.cols(), image.rows()) / 2.0
    indices.forEachIndexed { position, index ->
      val key = keys[index]
      points[position * 2] = ((key.pt.x - image.cols() / 2.0) / halfLongestSide).toFloat()
      points[position * 2 + 1] = ((key.pt.y - image.rows() / 2.0) / halfLongestSide).toFloat()
      descriptors.get(index, 0, row)
      row.copyInto(data, position * row.size)
    }
    return Features(indices, points, data)
  }
}
