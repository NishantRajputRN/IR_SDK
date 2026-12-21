import { loadImage } from 'react-native-nitro-image';

const SIZE = 32;
const BLOCK_SIZE = 8;
const MIN_PATCH_SIMILARITY = 0.85;
const MIN_TEXTURE_VARIANCE = 36;
const STRONG_DUPLICATE_COVERAGE = 0.9;
export const DUPLICATE_SIMILARITY_THRESHOLD = STRONG_DUPLICATE_COVERAGE;
const MAX_EXPOSURE_CHANGE = 32;
const MAX_PATCH_NOISE = 7;
const MAX_PIXEL_OFFSET = 2;
type DuplicateVerifier = (
  firstUri: string,
  secondUri: string
) => Promise<boolean | undefined>;
let duplicateVerifier: DuplicateVerifier | undefined;

export function setDuplicateVerifier(verifier: DuplicateVerifier) {
  duplicateVerifier = verifier;
}

export async function verifyDuplicateMatch(
  firstUri: string,
  secondUri: string
): Promise<boolean | undefined> {
  try {
    return await duplicateVerifier?.(firstUri, secondUri);
  } catch (error) {
    console.warn('[IR SDK][Camera] Model verification unavailable', error);
    return undefined;
  }
}

export async function createImageFingerprint(uri: string): Promise<string> {
  return fingerprintImage(await loadImage({ filePath: uri }));
}

export async function fingerprintImage(image: Awaited<ReturnType<typeof loadImage>>): Promise<string> {
  const raw = await image.resize(SIZE, SIZE).toRawPixelDataAsync();
  const channels = raw.pixelFormat;
  const red = channels.indexOf('R');
  const green = channels.indexOf('G');
  const blue = channels.indexOf('B');
  const bytes = new Uint8Array(raw.buffer);
  const stride = bytes.length / raw.height;
  if (
    raw.width !== SIZE || raw.height !== SIZE ||
    red < 0 || green < 0 || blue < 0 ||
    !Number.isInteger(stride) || stride < SIZE * channels.length
  ) {
    throw new Error('Unsupported pixel data for duplicate detection.');
  }

  const luminance: number[] = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const index = y * stride + x * channels.length;
      luminance.push(Math.round(
        0.299 * bytes[index + red]! +
        0.587 * bytes[index + green]! +
        0.114 * bytes[index + blue]!
      ));
    }
  }
  return String.fromCharCode(...luminance);
}

// Keep the live capture check cheap by measuring sharpness on the same 32x32
// luminance sample already used for duplicate detection.
export const FAST_BLUR_VARIANCE_THRESHOLD = 12;

export function fastBlurVariance(fingerprint: string): number {
  if (fingerprint.length !== SIZE * SIZE) return 0;
  let sum = 0;
  let sumSquares = 0;
  for (let y = 1; y < SIZE - 1; y++) {
    for (let x = 1; x < SIZE - 1; x++) {
      const i = y * SIZE + x;
      const laplacian = 4 * fingerprint.charCodeAt(i) -
        fingerprint.charCodeAt(i - 1) - fingerprint.charCodeAt(i + 1) -
        fingerprint.charCodeAt(i - SIZE) - fingerprint.charCodeAt(i + SIZE);
      sum += laplacian;
      sumSquares += laplacian * laplacian;
    }
  }
  const count = (SIZE - 2) ** 2;
  return sumSquares / count - (sum / count) ** 2;
}

export function isSeverelyBlurry(fingerprint: string): boolean {
  return fastBlurVariance(fingerprint) < FAST_BLUR_VARIANCE_THRESHOLD;
}

function matchingArea(first: string, second: string, dx: number, dy: number): number {
  const right = Math.min(SIZE, SIZE - dx);
  const bottom = Math.min(SIZE, SIZE - dy);
  let matchedPixels = 0;
  let texturedMatchedPixels = 0;
  for (let top = Math.max(0, -dy); top < bottom; top += BLOCK_SIZE) {
    for (let left = Math.max(0, -dx); left < right; left += BLOCK_SIZE) {
      const patchBottom = Math.min(top + BLOCK_SIZE, bottom);
      const patchRight = Math.min(left + BLOCK_SIZE, right);
      const count = (patchBottom - top) * (patchRight - left);
      let sumA = 0;
      let sumB = 0;
      let squareA = 0;
      let squareB = 0;
      let product = 0;
      for (let y = top; y < patchBottom; y++) {
        for (let x = left; x < patchRight; x++) {
          const a = first.charCodeAt(y * SIZE + x);
          const b = second.charCodeAt((y + dy) * SIZE + x + dx);
          sumA += a;
          sumB += b;
          squareA += a * a;
          squareB += b * b;
          product += a * b;
        }
      }
      const meanA = sumA / count;
      const meanB = sumB / count;
      const varianceA = squareA / count - meanA * meanA;
      const varianceB = squareB / count - meanB * meanB;
      const covariance = product / count - meanA * meanB;
      const brightness = (2 * meanA * meanB + 6.5) / (meanA ** 2 + meanB ** 2 + 6.5);
      const structure = (2 * covariance + 58.5) / (varianceA + varianceB + 58.5);
      if (brightness * structure >= MIN_PATCH_SIMILARITY) {
        matchedPixels += count;
        if (Math.min(varianceA, varianceB) >= MIN_TEXTURE_VARIANCE) {
          texturedMatchedPixels += count;
        }
      }
    }
  }
  // Similar blank backgrounds alone do not establish a shelf match.
  return texturedMatchedPixels >= SIZE * SIZE / 8
    ? matchedPixels / (SIZE * SIZE)
    : 0;
}

/** Match near-identical framing despite a modest global exposure change. */
function sameFramingCoverage(first: string, second: string): number {
  let exposureChange = 0;
  for (let i = 0; i < first.length; i++) {
    exposureChange += first.charCodeAt(i) - second.charCodeAt(i);
  }
  exposureChange /= first.length;
  if (Math.abs(exposureChange) > MAX_EXPOSURE_CHANGE) return 0;

  const patchPixels = BLOCK_SIZE * BLOCK_SIZE;
  let matchingPixels = 0;
  for (let top = 0; top < SIZE; top += BLOCK_SIZE) {
    for (let left = 0; left < SIZE; left += BLOCK_SIZE) {
      let squaredError = 0;
      for (let y = top; y < top + BLOCK_SIZE; y++) {
        for (let x = left; x < left + BLOCK_SIZE; x++) {
          const i = y * SIZE + x;
          const error = first.charCodeAt(i) - second.charCodeAt(i) - exposureChange;
          squaredError += error * error;
        }
      }
      if (squaredError <= patchPixels * MAX_PATCH_NOISE ** 2) {
        matchingPixels += patchPixels;
      }
    }
  }
  return matchingPixels / first.length;
}

/** Compare photo pixels with a small tolerance for handheld framing drift. */
export function imageSimilarity(first: string, second: string) {
  if (first.length !== SIZE * SIZE || second.length !== SIZE * SIZE) {
    return 0;
  }
  if (first === second) return 1;
  const sameFramingScore = sameFramingCoverage(first, second);
  if (sameFramingScore >= STRONG_DUPLICATE_COVERAGE) return sameFramingScore;

  let bestScore = matchingArea(first, second, 0, 0);
  for (let dy = -MAX_PIXEL_OFFSET; dy <= MAX_PIXEL_OFFSET; dy++) {
    for (let dx = -MAX_PIXEL_OFFSET; dx <= MAX_PIXEL_OFFSET; dx++) {
      if (dx === 0 && dy === 0) continue;
      const maxCoverage = (SIZE - Math.abs(dx)) * (SIZE - Math.abs(dy)) / (SIZE * SIZE);
      if (maxCoverage <= bestScore) continue;
      bestScore = Math.max(bestScore, matchingArea(first, second, dx, dy));
    }
  }
  return bestScore;
}
