import type { loadImage } from 'react-native-nitro-image';

type CameraImage = Awaited<ReturnType<typeof loadImage>>;
type Direction = 'down' | 'left' | 'right';

export function ghostStrip(image: CameraImage, direction: Direction, fraction: number) {
  const { width, height } = image;
  const stripWidth = Math.max(1, Math.round(width * fraction));
  const stripHeight = Math.max(1, Math.round(height * fraction));
  if (direction === 'down') {
    return image.crop(0, 0, width, stripHeight);
  }
  const left = direction === 'left' ? width - stripWidth : 0;
  return image.crop(left, 0, left + stripWidth, height);
}

export function ghostStripsAlign(reference: string, live: string, direction: Direction): boolean {
  const size = Math.sqrt(reference.length);
  if (!size || !Number.isInteger(size) || reference.length !== live.length) return false;
  // Allow a small amount of handheld drift within the displayed strip.
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (stripCorrelation(reference, live, size, dx, dy) >= 0.40) return true;

      // Require agreement across most of the strip at the same offset.
      let matchingBands = 0;
      for (let band = 0; band < 3; band++) {
        const start = Math.floor(band * size / 3);
        const end = Math.floor((band + 1) * size / 3);
        if (stripCorrelation(reference, live, size, dx, dy, {
          start, end, horizontal: direction === 'down',
        }) >= 0.55) matchingBands++;
      }
      if (matchingBands >= 2) return true;
    }
  }
  return false;
}

function stripCorrelation(reference: string, live: string, size: number, dx: number, dy: number, band?: { start: number; end: number; horizontal: boolean }) {
  let sumA = 0;
  let sumB = 0;
  let squareA = 0;
  let squareB = 0;
  let product = 0;
  let count = 0;
  for (let y = Math.max(0, -dy); y < Math.min(size, size - dy); y++) {
    for (let x = Math.max(0, -dx); x < Math.min(size, size - dx); x++) {
      const position = band?.horizontal ? x : y;
      if (band && (position < band.start || position >= band.end)) continue;
      const a = reference.charCodeAt(y * size + x);
      const b = live.charCodeAt((y + dy) * size + x + dx);
      sumA += a;
      sumB += b;
      squareA += a * a;
      squareB += b * b;
      product += a * b;
      count++;
    }
  }
  const varianceA = squareA - sumA * sumA / count;
  const varianceB = squareB - sumB * sumB / count;
  if (!count || Math.min(varianceA, varianceB) < count * 36) return 0;
  return (product - sumA * sumB / count) / Math.sqrt(varianceA * varianceB);
}
