package com.irsdk

import android.graphics.Bitmap
import android.util.Log
import org.opencv.android.OpenCVLoader
import org.opencv.android.Utils
import org.opencv.calib3d.Calib3d
import org.opencv.core.Core
import org.opencv.core.CvType
import org.opencv.core.Mat
import org.opencv.core.MatOfDMatch
import org.opencv.core.MatOfKeyPoint
import org.opencv.core.MatOfPoint2f
import org.opencv.core.Point
import org.opencv.core.Rect
import org.opencv.core.Scalar
import org.opencv.core.Size
import org.opencv.features2d.BFMatcher
import org.opencv.features2d.SIFT
import org.opencv.imgproc.Imgproc
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

internal object ShelfPanorama {
  private const val GUIDE_EDGE_FRACTION = 0.45

  class InsufficientOverlap(message: String) : IllegalArgumentException(message)

  data class Match(val first: Int, val second: Int, val overlap: Double, val confidence: Double)
  data class Result(val bitmap: Bitmap, val matches: List<Match>)
  private data class Frame(val image: Mat, val keys: MatOfKeyPoint, val descriptors: Mat)
  private enum class Edge { TOP, BOTTOM, LEFT, RIGHT }
  private data class Alignment(val transform: Mat, val overlap: Double, val confidence: Double)

  private class Mats : AutoCloseable {
    private val items = mutableListOf<Mat>()
    fun <T : Mat> own(mat: T): T = mat.also { items.add(it) }
    fun mat(): Mat = own(Mat())
    override fun close() = items.asReversed().forEach { it.release() }
  }

  fun stitch(imageCount: Int, minimumOverlap: Double, maxSize: Int = 1200, decode: (Int) -> Bitmap): Result {
    check(OpenCVLoader.initLocal()) { "Could not initialize OpenCV for shelf stitching." }
    return Mats().use { scope ->
      val sift = SIFT.create(if (maxSize < 1200) 1000 else 1800)
      val matcher = BFMatcher.create(Core.NORM_L2, false)
      try {
        val frames = List(imageCount) { index ->
          describe(scope, sift, maxSize) { decode(index) }
        }
        val transforms = mutableListOf(scope.own(Mat.eye(3, 3, CvType.CV_64F)))
        val matches = mutableListOf<Match>()
        for (index in 1 until frames.size) {
          // A new shelf column can overlap an earlier frame in the preceding stack.
          val previous = (index - 1 downTo 0).firstNotNullOfOrNull { candidate ->
            val source = frames[index]
            val target = frames[candidate]
            val pair = "photo ${index + 1} vs ${candidate + 1}"
            val alignment = align(source, target, matcher, minimumOverlap, "$pair full frame")
              ?: alignEdges(source, target, matcher, minimumOverlap, pair)
            alignment?.let { candidate to it }
          } ?: throw InsufficientOverlap("Photo ${index + 1} has insufficient overlap. Retake with more of the previous shelf visible.")
          val (reference, alignment) = previous
          scope.own(alignment.transform)
          val transform = scope.mat()
          Core.gemm(transforms[reference], alignment.transform, 1.0, scope.mat(), 0.0, transform)
          transforms.add(transform)
          matches.add(Match(reference, index, alignment.overlap, alignment.confidence))
        }
        compose(frames, transforms, matches)
      } finally {
        sift.clear()
        matcher.clear()
      }
    }
  }

  private fun describe(scope: Mats, sift: SIFT, maxSize: Int, decode: () -> Bitmap): Frame {
    val image = scope.mat()
    return Mats().use { scratch ->
      val rgba = scratch.mat()
      val bitmap = decode()
      try {
        Utils.bitmapToMat(bitmap, rgba)
      } finally {
        bitmap.recycle()
      }
      val scale = min(1.0, maxSize.toDouble() / max(rgba.cols(), rgba.rows()))
      Imgproc.resize(rgba, rgba, Size(), scale, scale, Imgproc.INTER_AREA)
      Imgproc.cvtColor(rgba, image, Imgproc.COLOR_RGBA2RGB)
      val gray = scratch.mat()
      Imgproc.cvtColor(image, gray, Imgproc.COLOR_RGB2GRAY)
      val keys = scope.own(MatOfKeyPoint())
      val descriptors = scope.mat()
      sift.detectAndCompute(gray, scratch.mat(), keys, descriptors)
      Frame(image, keys, descriptors)
    }
  }

  // Used only by the serialized overlap executor. Keep one reference in memory.
  private var referenceKey: Pair<String, Int>? = null
  private var referenceScope: Mats? = null
  private var referenceFrame: Frame? = null

  data class Overlap(val percent: Double, val drift: Double)

  fun checkPair(
    reference: String, direction: String, minimumOverlap: Double, maxSize: Int,
    decode: (Boolean) -> Bitmap
  ): Overlap? {
    check(OpenCVLoader.initLocal()) { "Could not initialize shelf alignment." }
    val sift = SIFT.create(if (maxSize < 1200) 1000 else 1800)
    val matcher = BFMatcher.create(Core.NORM_L2, false)
    try {
      val key = reference to maxSize
      if (referenceKey != key) {
        val next = Mats()
        try {
          val frame = describe(next, sift, maxSize) { decode(true) }
          referenceScope?.close()
          referenceScope = next
          referenceFrame = frame
          referenceKey = key
        } catch (error: Throwable) {
          next.close()
          throw error
        }
      }
      return Mats().use { scope ->
        val target = checkNotNull(referenceFrame)
        val source = describe(scope, sift, maxSize) { decode(false) }
        val edges = when (direction) {
          "down" -> Edge.TOP to Edge.BOTTOM
          "left" -> Edge.RIGHT to Edge.LEFT
          "right" -> Edge.LEFT to Edge.RIGHT
          else -> throw IllegalArgumentException("Unknown capture direction")
        }
        // Include the 40% ghost strip plus a margin for handheld framing.
        val alignment = align(source, target, matcher, minimumOverlap, "capture pair", edges.first)
          ?: align(edgeFrame(source, edges.first, scope, GUIDE_EDGE_FRACTION),
            edgeFrame(target, edges.second, scope, GUIDE_EDGE_FRACTION),
            matcher, minimumOverlap, "capture edges", edges.first)
          ?: return@use null
        scope.own(alignment.transform)
        val center = scope.own(MatOfPoint2f(Point(source.image.cols() / 2.0, source.image.rows() / 2.0)))
        val mapped = scope.own(MatOfPoint2f())
        Core.perspectiveTransform(center, mapped, alignment.transform)
        val point = mapped.toArray().single()
        val drift = if (direction == "down") point.x / target.image.cols() - 0.5
          else point.y / target.image.rows() - 0.5
        Overlap(alignment.overlap, drift)
      }
    } finally {
      sift.clear()
      matcher.clear()
    }
  }

  private fun corners(image: Mat) = arrayOf(
    Point(0.0, 0.0), Point(image.cols().toDouble(), 0.0),
    Point(image.cols().toDouble(), image.rows().toDouble()), Point(0.0, image.rows().toDouble())
  )

  private fun project(image: Mat, transform: Mat, scope: Mats): MatOfPoint2f {
    val points = scope.own(MatOfPoint2f(*corners(image)))
    val projected = scope.own(MatOfPoint2f())
    Core.perspectiveTransform(points, projected, transform)
    return projected
  }

  private fun edgeFrame(frame: Frame, edge: Edge, scope: Mats, fraction: Double = GUIDE_EDGE_FRACTION): Frame {
    val keys = scope.own(MatOfKeyPoint())
    val descriptors = scope.mat()
    val selected = frame.keys.toArray().filterIndexed { index, key ->
      val x = key.pt.x / frame.image.cols()
      val y = key.pt.y / frame.image.rows()
      val inside = when (edge) {
        Edge.TOP -> y <= fraction
        Edge.BOTTOM -> y >= 1 - fraction
        Edge.LEFT -> x <= fraction
        Edge.RIGHT -> x >= 1 - fraction
      }
      if (inside) {
        val row = frame.descriptors.row(index)
        try {
          descriptors.push_back(row)
        } finally {
          row.release()
        }
      }
      inside
    }
    keys.fromArray(*selected.toTypedArray())
    return Frame(frame.image, keys, descriptors)
  }

  private fun alignEdges(
    source: Frame, target: Frame, matcher: BFMatcher, minimumOverlap: Double, pair: String
  ): Alignment? {
    val edges = listOf(Edge.TOP to Edge.BOTTOM, Edge.LEFT to Edge.RIGHT, Edge.RIGHT to Edge.LEFT)
    return edges.firstNotNullOfOrNull { (from, to) ->
      Mats().use { scope ->
        align(edgeFrame(source, from, scope), edgeFrame(target, to, scope),
          matcher, minimumOverlap, "$pair $from/$to", from)
      }
    }
  }

  private fun align(
    source: Frame, target: Frame, matcher: BFMatcher, minimumOverlap: Double, attempt: String, sourceEdge: Edge? = null
  ): Alignment? {
    fun reject(reason: String): Alignment? {
      Log.d("IRShelfPanorama", "$attempt rejected: $reason")
      return null
    }
    if (source.descriptors.rows() < 12 || target.descriptors.rows() < 12) {
      return reject("too few descriptors: ${source.descriptors.rows()}/${target.descriptors.rows()}")
    }
    return Mats().use { scope ->
      val pairs = mutableListOf<MatOfDMatch>()
      try {
        matcher.knnMatch(source.descriptors, target.descriptors, pairs, 2)
        val good = pairs.mapNotNull {
          val neighbors = it.toArray()
          neighbors.firstOrNull()?.takeIf { match ->
            neighbors.size == 2 && match.distance < 0.75f * neighbors[1].distance
          }
        }.sortedBy { it.distance }.distinctBy { it.trainIdx }
        if (good.size < 12) return reject("only ${good.size} distinct matches")
        val sourceKeys = source.keys.toArray()
        val targetKeys = target.keys.toArray()
        val from = scope.own(MatOfPoint2f(*good.map { sourceKeys[it.queryIdx].pt }.toTypedArray()))
        val to = scope.own(MatOfPoint2f(*good.map { targetKeys[it.trainIdx].pt }.toTypedArray()))
        val inliers = scope.mat()
        val homography = scope.own(Calib3d.findHomography(from, to, Calib3d.RANSAC, 3.0, inliers))
        if (homography.empty()) return reject("homography could not be estimated")
        val count = Core.countNonZero(inliers)
        if (count < 12 || count.toDouble() / good.size < 0.35) {
          return reject("only $count/${good.size} RANSAC inliers")
        }
        val projected = project(source.image, homography, scope)
        val area = Imgproc.contourArea(projected, true)
        val sourceArea = source.image.total().toDouble()
        val polygon = projected.toArray()
        if (polygon.any { !it.x.isFinite() || !it.y.isFinite() } ||
          area !in (sourceArea * 0.35)..(sourceArea * 2.8)) return reject("invalid projected frame area: $area")
        val contour = scope.own(org.opencv.core.MatOfPoint(*polygon))
        if (!Imgproc.isContourConvex(contour)) return reject("non-convex projected frame")
        val targetCorners = scope.own(MatOfPoint2f(*corners(target.image)))
        val sharedArea = Imgproc.intersectConvexConvex(projected, targetCorners, scope.mat())
        val overlap = sharedArea.toDouble() / min(area, target.image.total().toDouble()) * 100
        if (overlap < minimumOverlap) return reject("overlap $overlap% below $minimumOverlap%")
        if (sourceEdge != null) {
          val center = scope.own(MatOfPoint2f(Point(source.image.cols() / 2.0, source.image.rows() / 2.0)))
          val mapped = scope.own(MatOfPoint2f())
          Core.perspectiveTransform(center, mapped, homography)
          val point = mapped.toArray().single()
          val dx = point.x - target.image.cols() / 2.0
          val dy = point.y - target.image.rows() / 2.0
          val directionMatches = when (sourceEdge) {
            Edge.TOP -> dy >= target.image.rows() * 0.15 && kotlin.math.abs(dx) <= dy
            Edge.LEFT -> dx >= target.image.cols() * 0.15 && kotlin.math.abs(dy) <= dx
            Edge.RIGHT -> -dx >= target.image.cols() * 0.15 && kotlin.math.abs(dy) <= -dx
            Edge.BOTTOM -> false
          }
          if (!directionMatches) return reject("projected frame moved in the wrong direction")
        }
        val agreement = pixelAgreement(source.image, target.image, homography, scope)
        if (agreement < 0.35) return reject("pixel agreement $agreement below 0.35")
        Alignment(homography.clone(), overlap.coerceAtMost(100.0), count.toDouble() / good.size)
      } finally {
        pairs.forEach { it.release() }
      }
    }
  }

  // Compare luminance only where both aligned photos have valid pixels.
  private fun pixelAgreement(source: Mat, target: Mat, transform: Mat, scope: Mats): Double {
    val sourceGray = scope.mat()
    val targetGray = scope.mat()
    val warped = scope.mat()
    val mask = scope.mat()
    Imgproc.cvtColor(source, sourceGray, Imgproc.COLOR_RGB2GRAY)
    Imgproc.cvtColor(target, targetGray, Imgproc.COLOR_RGB2GRAY)
    Imgproc.warpPerspective(sourceGray, warped, transform, target.size())
    val sourceMask = scope.own(Mat(source.size(), CvType.CV_8UC1, Scalar(255.0)))
    Imgproc.warpPerspective(sourceMask, mask, transform, target.size(), Imgproc.INTER_NEAREST)
    val kernel = scope.own(Mat.ones(5, 5, CvType.CV_8UC1))
    Imgproc.erode(mask, mask, kernel)
    val size = target.total().toInt()
    val first = ByteArray(size)
    val second = ByteArray(size)
    val valid = ByteArray(size)
    targetGray.get(0, 0, first)
    warped.get(0, 0, second)
    mask.get(0, 0, valid)
    var count = 0
    var sumA = 0.0
    var sumB = 0.0
    var squareA = 0.0
    var squareB = 0.0
    var product = 0.0
    for (index in valid.indices) {
      if (valid[index] == 0.toByte()) continue
      val a = (first[index].toInt() and 255).toDouble()
      val b = (second[index].toInt() and 255).toDouble()
      count++
      sumA += a
      sumB += b
      squareA += a * a
      squareB += b * b
      product += a * b
    }
    if (count < 400) return 0.0
    val denominator = kotlin.math.sqrt(
      (squareA - sumA * sumA / count) * (squareB - sumB * sumB / count)
    )
    return if (denominator > 0) (product - sumA * sumB / count) / denominator else 0.0
  }

  private fun compose(frames: List<Frame>, transforms: List<Mat>, matches: List<Match>): Result {
    return Mats().use { scope ->
      val bounds = frames.indices.map { index ->
        Mats().use { scratch -> project(frames[index].image, transforms[index], scratch).toArray() }
      }.flatMap { it.toList() }
      check(bounds.all { it.x.isFinite() && it.y.isFinite() }) { "Invalid panorama alignment." }
      val left = floor(bounds.minOf { it.x })
      val top = floor(bounds.minOf { it.y })
      val width = ceil(bounds.maxOf { it.x } - left)
      val height = ceil(bounds.maxOf { it.y } - top)
      check(width in 1.0..24000.0 && height in 1.0..24000.0) { "Panorama dimensions are invalid." }
      val scale = min(1.0, kotlin.math.sqrt(5_000_000.0 / (width * height)))
      val canvas = Size(ceil(width * scale), ceil(height * scale))
      val offset = scope.own(Mat.eye(3, 3, CvType.CV_64F))
      offset.put(0, 0, scale, 0.0, -left * scale, 0.0, scale, -top * scale, 0.0, 0.0, 1.0)
      val output = scope.own(Mat.zeros(canvas, CvType.CV_8UC3))
      val occupied = scope.own(Mat.zeros(canvas, CvType.CV_8UC1))
      for (index in frames.indices) {
        Mats().use { scratch ->
          val image = frames[index].image
          val transform = scratch.mat()
          Core.gemm(offset, transforms[index], 1.0, scratch.mat(), 0.0, transform)
          val warped = scratch.mat()
          Imgproc.warpPerspective(image, warped, transform, canvas)
          val sourceMask = scratch.own(Mat(image.size(), CvType.CV_8UC1, Scalar(255.0)))
          val mask = scratch.mat()
          Imgproc.warpPerspective(sourceMask, mask, transform, canvas, Imgproc.INTER_NEAREST)
          val overlap = scratch.mat()
          Core.bitwise_and(mask, occupied, overlap)
          if (Core.countNonZero(overlap) == 0) {
            warped.copyTo(output, mask)
          } else {
            val roi = Imgproc.boundingRect(overlap)
            val oldPixels = scratch.own(output.submat(roi))
            val newPixels = scratch.own(warped.submat(roi))
            val shared = scratch.own(overlap.submat(roi))
            blend(oldPixels, newPixels, occupied, mask, roi, shared)
            val onlyNew = scratch.mat()
            Core.bitwise_xor(mask, overlap, onlyNew)
            warped.copyTo(output, onlyNew)
          }
          Core.bitwise_or(mask, occupied, occupied)
        }
      }
      val bitmap = Bitmap.createBitmap(output.cols(), output.rows(), Bitmap.Config.ARGB_8888)
      try {
        Utils.matToBitmap(output, bitmap)
        Result(bitmap, matches)
      } catch (error: Throwable) {
        bitmap.recycle()
        throw error
      }
    }
  }

  private fun blend(old: Mat, new: Mat, oldMask: Mat, newMask: Mat, roi: Rect, shared: Mat) {
    Mats().use { scope ->
      fun distance(mask: Mat): Mat {
        val padded = scope.mat()
        Core.copyMakeBorder(mask, padded, 1, 1, 1, 1, Core.BORDER_CONSTANT, Scalar(0.0))
        val distances = scope.mat()
        Imgproc.distanceTransform(padded, distances, Imgproc.DIST_L2, 3)
        return scope.own(distances.submat(Rect(roi.x + 1, roi.y + 1, roi.width, roi.height)))
      }
      val weight = scope.mat()
      Core.compare(distance(oldMask), distance(newMask), weight, Core.CMP_GE)
      weight.convertTo(weight, CvType.CV_32F, 1.0 / 255)
      val oldPyramid = mutableListOf(scope.mat().also { old.convertTo(it, CvType.CV_32F) })
      val newPyramid = mutableListOf(scope.mat().also { new.convertTo(it, CvType.CV_32F) })
      val weights = mutableListOf(weight)
      repeat(4) {
        if (min(weights.last().rows(), weights.last().cols()) < 16) return@repeat
        oldPyramid.add(scope.mat().also { Imgproc.pyrDown(oldPyramid.last(), it) })
        newPyramid.add(scope.mat().also { Imgproc.pyrDown(newPyramid.last(), it) })
        weights.add(scope.mat().also { Imgproc.pyrDown(weights.last(), it) })
      }
      var merged: Mat? = null
      for (level in weights.indices.reversed()) {
        val oldLevel = oldPyramid[level]
        val newLevel = newPyramid[level]
        Mats().use { scratch ->
          val oldBand = scratch.mat()
          val newBand = scratch.mat()
          if (level == weights.lastIndex) {
            oldLevel.copyTo(oldBand)
            newLevel.copyTo(newBand)
          } else {
            Imgproc.pyrUp(oldPyramid[level + 1], oldBand, oldLevel.size())
            Imgproc.pyrUp(newPyramid[level + 1], newBand, newLevel.size())
            Core.subtract(oldLevel, oldBand, oldBand)
            Core.subtract(newLevel, newBand, newBand)
          }
          val rgbWeight = scratch.mat()
          Imgproc.cvtColor(weights[level], rgbWeight, Imgproc.COLOR_GRAY2RGB)
          val band = scope.mat()
          Core.subtract(oldBand, newBand, band)
          Core.multiply(band, rgbWeight, band)
          Core.add(newBand, band, band)
          merged?.let {
            val expanded = scratch.mat()
            Imgproc.pyrUp(it, expanded, band.size())
            Core.add(expanded, band, band)
          }
          merged = band
        }
      }
      val pixels = scope.mat()
      checkNotNull(merged).convertTo(pixels, CvType.CV_8U)
      pixels.copyTo(old, shared)
    }
  }
}
