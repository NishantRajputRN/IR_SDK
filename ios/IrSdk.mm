#import "IrSdk.h"
#import <CoreImage/CoreImage.h>
#import <ImageIO/ImageIO.h>
#import <UIKit/UIKit.h>
#import <React/RCTUtils.h>
#include <vector>

struct IRStitchPixels {
  size_t width;
  size_t height;
  std::vector<uint8_t> rgba;
};

static UIImage *IRScaleImageToHeight(UIImage *image, CGFloat targetHeight) {
  if (fabs(image.size.height - targetHeight) < 0.5) return image;
  CGFloat targetWidth = image.size.width * targetHeight / image.size.height;
  UIGraphicsBeginImageContextWithOptions(CGSizeMake(targetWidth, targetHeight), YES, 1.0);
  [image drawInRect:CGRectMake(0, 0, targetWidth, targetHeight)];
  UIImage *scaled = UIGraphicsGetImageFromCurrentImageContext();
  UIGraphicsEndImageContext();
  return scaled;
}

static IRStitchPixels IRGetStitchPixels(UIImage *image) {
  CGImageRef cgImage = image.CGImage;
  size_t width = CGImageGetWidth(cgImage);
  size_t height = CGImageGetHeight(cgImage);
  IRStitchPixels pixels{width, height, std::vector<uint8_t>(width * height * 4)};
  CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
  CGContextRef context = CGBitmapContextCreate(
    pixels.rgba.data(), width, height, 8, width * 4, colorSpace,
    kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big
  );
  CGColorSpaceRelease(colorSpace);
  if (context != nil) {
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), cgImage);
    CGContextRelease(context);
  }
  return pixels;
}

static NSDictionary *IRFindHorizontalOverlap(
  UIImage *leftImage,
  UIImage *rightImage,
  double minimumPercent,
  NSString **errorMessage
) {
  IRStitchPixels left = IRGetStitchPixels(leftImage);
  IRStitchPixels right = IRGetStitchPixels(rightImage);
  size_t minimumWidth = MIN(left.width, right.width);
  size_t minimumOverlap = MAX(1, (size_t)(minimumWidth * minimumPercent / 100.0));
  size_t maximumOverlap = MAX(minimumOverlap, (size_t)(minimumWidth * 0.75));
  size_t overlapStep = MAX(2, minimumWidth / 55);
  size_t sampleStep = MAX(3, left.height / 90);
  size_t bestOverlap = minimumOverlap;
  double bestDifference = DBL_MAX;

  for (size_t overlap = minimumOverlap; overlap <= maximumOverlap; overlap += overlapStep) {
    double difference = 0;
    size_t samples = 0;
    for (size_t row = sampleStep; row + sampleStep < left.height; row += sampleStep) {
      for (size_t offset = 0; offset < overlap; offset += sampleStep) {
        size_t leftIndex = (row * left.width + left.width - overlap + offset) * 4;
        size_t rightIndex = (row * right.width + offset) * 4;
        for (size_t channel = 0; channel < 3; channel += 1) {
          difference += abs((int)left.rgba[leftIndex + channel] -
                            (int)right.rgba[rightIndex + channel]);
          samples += 1;
        }
      }
    }
    double averageDifference = samples > 0 ? difference / samples : DBL_MAX;
    if (averageDifference < bestDifference) {
      bestDifference = averageDifference;
      bestOverlap = overlap;
    }
  }
  double confidence = MAX(0, MIN(1, 1.0 - bestDifference / 128.0));
  if (confidence < 0.35) {
    if (errorMessage != nil) {
      *errorMessage = [NSString stringWithFormat:
        @"Images do not have enough reliable overlap. Keep at least %.0f%% of the previous image visible.",
        minimumPercent];
    }
    return nil;
  }
  return @{
    @"pixels": @(bestOverlap),
    @"overlapPercent": @((double)bestOverlap / minimumWidth * 100.0),
    @"confidence": @(confidence)
  };
}

@implementation IrSdk
- (NSNumber *)multiply:(double)a b:(double)b {
    NSNumber *result = @(a * b);

    return result;
}

- (void)ensureExifOrientation:(NSString *)uri
                  orientation:(NSString *)orientation
                        width:(double)width
                       height:(double)height
                      resolve:(RCTPromiseResolveBlock)resolve
                       reject:(RCTPromiseRejectBlock)reject
{
  @autoreleasepool {
    NSURL *sourceURL = [NSURL URLWithString:uri];
    if (!sourceURL.isFileURL) sourceURL = [NSURL fileURLWithPath:uri];
    CGImageSourceRef source = CGImageSourceCreateWithURL((__bridge CFURLRef)sourceURL, NULL);
    if (source == nil) {
      reject(@"E_EXIF_ORIENTATION", @"Unable to read captured image", nil);
      return;
    }

    NSDictionary *sourceProperties = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex(source, 0, NULL);
    NSNumber *currentTag = sourceProperties[(NSString *)kCGImagePropertyOrientation];
    NSInteger tag = currentTag.integerValue;
    if (currentTag != nil && tag >= 1 && tag <= 8) {
      CFRelease(source);
      resolve(currentTag);
      return;
    }

    NSInteger pixelWidth = width > 0 ? (NSInteger)width :
      [sourceProperties[(NSString *)kCGImagePropertyPixelWidth] integerValue];
    NSInteger pixelHeight = height > 0 ? (NSInteger)height :
      [sourceProperties[(NSString *)kCGImagePropertyPixelHeight] integerValue];
    if (pixelWidth <= 0 || pixelHeight <= 0) {
      CFRelease(source);
      reject(@"E_EXIF_ORIENTATION", @"Unable to read captured image dimensions", nil);
      return;
    }

    BOOL pixelsAreLandscape = pixelWidth > pixelHeight;
    NSInteger resolvedTag = [orientation isEqualToString:@"preserve"] ? 1
      : [orientation isEqualToString:@"landscape"]
      ? (pixelsAreLandscape ? 1 : 6)
      : (pixelsAreLandscape ? 8 : 1);
    CFRelease(source);

    NSError *readError = nil;
    NSData *sourceData = [NSData dataWithContentsOfURL:sourceURL
                                               options:NSDataReadingMappedIfSafe
                                                 error:&readError];
    if (sourceData.length < 2) {
      reject(@"E_EXIF_ORIENTATION", readError.localizedDescription ?: @"Captured image is empty", readError);
      return;
    }
    const uint8_t *jpegBytes = (const uint8_t *)sourceData.bytes;
    if (jpegBytes[0] != 0xFF || jpegBytes[1] != 0xD8) {
      reject(@"E_EXIF_ORIENTATION", @"Captured image is not a JPEG", nil);
      return;
    }

    // Insert a minimal EXIF APP1 segment after JPEG SOI. This adds the standard
    // TIFF Orientation tag without decoding or re-encoding any image pixels.
    const uint8_t app1Header[] = { 0xFF, 0xE1, 0x00, 0x22 };
    const uint8_t exifTiffPayload[] = {
      'E', 'x', 'i', 'f', 0x00, 0x00,
      'I', 'I', 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
      0x01, 0x00,
      0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00,
      (uint8_t)resolvedTag, 0x00, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00
    };
    NSMutableData *imageData = [sourceData mutableCopy];
    [imageData replaceBytesInRange:NSMakeRange(2, 0)
                         withBytes:app1Header
                            length:sizeof(app1Header)];
    [imageData replaceBytesInRange:NSMakeRange(6, 0)
                         withBytes:exifTiffPayload
                            length:sizeof(exifTiffPayload)];

    NSError *writeError = nil;
    NSURL *temporaryURL = [sourceURL.URLByDeletingLastPathComponent
      URLByAppendingPathComponent:[NSString stringWithFormat:@"%@.jpg", NSUUID.UUID.UUIDString]];
    if (![imageData writeToURL:temporaryURL options:NSDataWritingAtomic error:&writeError]) {
      reject(@"E_EXIF_ORIENTATION", writeError.localizedDescription, writeError);
      return;
    }
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSURL *resultURL = nil;
    if (![fileManager replaceItemAtURL:sourceURL
                         withItemAtURL:temporaryURL
                        backupItemName:nil
                               options:0
                      resultingItemURL:&resultURL
                                 error:&writeError]) {
      [fileManager removeItemAtURL:temporaryURL error:nil];
      reject(@"E_EXIF_ORIENTATION", writeError.localizedDescription, writeError);
      return;
    }

    NSURL *verifiedURL = resultURL ?: sourceURL;
    CGImageSourceRef verifiedSource = CGImageSourceCreateWithURL((__bridge CFURLRef)verifiedURL, NULL);
    if (verifiedSource == nil) {
      reject(@"E_EXIF_ORIENTATION", @"Unable to verify saved EXIF Orientation tag", nil);
      return;
    }
    NSDictionary *verifiedProperties = (__bridge_transfer NSDictionary *)
      CGImageSourceCopyPropertiesAtIndex(verifiedSource, 0, NULL);
    CFRelease(verifiedSource);
    NSInteger persistedTag = [verifiedProperties[(NSString *)kCGImagePropertyOrientation] integerValue];
    if (persistedTag != resolvedTag) {
      reject(@"E_EXIF_ORIENTATION", @"EXIF Orientation tag was not persisted", nil);
      return;
    }
    resolve(@(resolvedTag));
  }
}

- (void)persistFile:(NSString *)uri
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject
{
  @try {
    NSURL *sourceURL = [NSURL URLWithString:uri];
    if (!sourceURL.isFileURL) {
      sourceURL = [NSURL fileURLWithPath:uri];
    }
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSURL *applicationSupport = [[fileManager URLsForDirectory:NSApplicationSupportDirectory
                                                     inDomains:NSUserDomainMask] firstObject];
    NSURL *directory = [applicationSupport URLByAppendingPathComponent:@"IRSDKUploads" isDirectory:YES];
    NSError *error = nil;
    [fileManager createDirectoryAtURL:directory
          withIntermediateDirectories:YES
                           attributes:nil
                                error:&error];
    if (error != nil) {
      reject(@"E_PERSIST_FILE", error.localizedDescription, error);
      return;
    }
    NSString *extension = sourceURL.pathExtension.length > 0 ? sourceURL.pathExtension : @"jpg";
    NSString *filename = [NSString stringWithFormat:@"%@.%@", NSUUID.UUID.UUIDString, extension];
    NSURL *destination = [directory URLByAppendingPathComponent:filename];
    [fileManager copyItemAtURL:sourceURL toURL:destination error:&error];
    if (error != nil) {
      reject(@"E_PERSIST_FILE", error.localizedDescription, error);
      return;
    }
    resolve(destination.absoluteString);
  } @catch (NSException *exception) {
    reject(@"E_PERSIST_FILE", exception.reason, nil);
  }
}

- (void)savePanorama:(NSString *)uri
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  reject(@"E_SAVE_PANORAMA", @"Panorama download is available on Android.", nil);
}

- (void)deleteFile:(NSString *)uri
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject
{
  @try {
    NSURL *fileURL = [NSURL URLWithString:uri];
    NSFileManager *fileManager = [NSFileManager defaultManager];
    NSURL *applicationSupport = [[fileManager URLsForDirectory:NSApplicationSupportDirectory
                                                     inDomains:NSUserDomainMask] firstObject];
    NSURL *directory = [applicationSupport URLByAppendingPathComponent:@"IRSDKUploads" isDirectory:YES];
    if (![fileURL.path hasPrefix:directory.path]) {
      resolve(@NO);
      return;
    }
    NSError *error = nil;
    BOOL deleted = ![fileManager fileExistsAtPath:fileURL.path] ||
      [fileManager removeItemAtURL:fileURL error:&error];
    if (error != nil) {
      reject(@"E_DELETE_FILE", error.localizedDescription, error);
      return;
    }
    resolve(@(deleted));
  } @catch (NSException *exception) {
    reject(@"E_DELETE_FILE", exception.reason, nil);
  }
}

- (void)detectShelf:(NSString *)uri
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject
{
  @try {
    NSURL *fileURL = [NSURL URLWithString:uri];
    if (!fileURL.isFileURL) {
      fileURL = [NSURL fileURLWithPath:uri];
    }
    CIImage *image = [CIImage imageWithContentsOfURL:fileURL];
    if (image == nil) {
      reject(@"E_SHELF_DETECTION", @"Unable to read image for shelf detection", nil);
      return;
    }

    CIDetector *detector = [CIDetector detectorOfType:CIDetectorTypeRectangle
                                              context:nil
                                              options:@{
                                                CIDetectorAccuracy: CIDetectorAccuracyHigh,
                                                CIDetectorAspectRatio: @1.0
                                              }];
    CIRectangleFeature *bestFeature = nil;
    CGFloat bestArea = 0;
    for (CIFeature *feature in [detector featuresInImage:image]) {
      if (![feature isKindOfClass:[CIRectangleFeature class]]) continue;
      CIRectangleFeature *rectangle = (CIRectangleFeature *)feature;
      CGFloat area = rectangle.bounds.size.width * rectangle.bounds.size.height;
      if (area > bestArea) {
        bestArea = area;
        bestFeature = rectangle;
      }
    }

    CGRect extent = image.extent;
    CGPoint topLeft = CGPointMake(extent.size.width * 0.05, extent.size.height * 0.95);
    CGPoint topRight = CGPointMake(extent.size.width * 0.95, extent.size.height * 0.95);
    CGPoint bottomRight = CGPointMake(extent.size.width * 0.95, extent.size.height * 0.05);
    CGPoint bottomLeft = CGPointMake(extent.size.width * 0.05, extent.size.height * 0.05);
    BOOL detectionIsUsable = bestFeature != nil &&
      bestFeature.bounds.size.width / extent.size.width >= 0.3 &&
      bestFeature.bounds.size.height / extent.size.height >= 0.35 &&
      bestArea / (extent.size.width * extent.size.height) >= 0.18;
    if (detectionIsUsable) {
      topLeft = bestFeature.topLeft;
      topRight = bestFeature.topRight;
      bottomRight = bestFeature.bottomRight;
      bottomLeft = bestFeature.bottomLeft;
    }

    NSDictionary *(^point)(CGPoint) = ^NSDictionary *(CGPoint value) {
      return @{
        @"x": @(value.x / extent.size.width * 100.0),
        @"y": @((1.0 - value.y / extent.size.height) * 100.0)
      };
    };
    CGFloat imageArea = extent.size.width * extent.size.height;
    CGFloat confidence = detectionIsUsable && imageArea > 0
      ? MIN(1.0, bestArea / imageArea)
      : 0.0;
    resolve(@{
      @"points": @[
        point(topLeft),
        point(topRight),
        point(bottomRight),
        point(bottomLeft)
      ],
      @"confidence": @(confidence)
    });
  } @catch (NSException *exception) {
    reject(@"E_SHELF_DETECTION", exception.reason, nil);
  }
}

- (void)analyzeBlur:(NSString *)uri
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  @try {
    NSURL *fileURL = [NSURL URLWithString:uri];
    if (!fileURL.isFileURL) fileURL = [NSURL fileURLWithPath:uri];
    UIImage *image = [UIImage imageWithContentsOfFile:fileURL.path];
    if (image.CGImage == nil) {
      reject(@"E_BLUR_ANALYSIS", @"Unable to decode image for blur analysis", nil);
      return;
    }
    size_t sourceWidth = CGImageGetWidth(image.CGImage);
    size_t sourceHeight = CGImageGetHeight(image.CGImage);
    CGFloat scale = MIN(1.0, 800.0 / MAX(sourceWidth, sourceHeight));
    size_t width = MAX(3, (size_t)(sourceWidth * scale));
    size_t height = MAX(3, (size_t)(sourceHeight * scale));
    uint8_t *gray = (uint8_t *)calloc(width * height, sizeof(uint8_t));
    CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceGray();
    CGContextRef context = CGBitmapContextCreate(
      gray, width, height, 8, width, colorSpace, kCGImageAlphaNone
    );
    CGColorSpaceRelease(colorSpace);
    if (context == nil) {
      free(gray);
      reject(@"E_BLUR_ANALYSIS", @"Unable to allocate blur analysis buffer", nil);
      return;
    }
    CGContextDrawImage(context, CGRectMake(0, 0, width, height), image.CGImage);
    CGContextRelease(context);

    double sum = 0;
    double sumSquares = 0;
    NSUInteger count = 0;
    for (size_t row = 1; row + 1 < height; row += 2) {
      for (size_t column = 1; column + 1 < width; column += 2) {
        NSInteger center = gray[row * width + column];
        NSInteger laplacian = gray[(row - 1) * width + column] +
          gray[(row + 1) * width + column] +
          gray[row * width + column - 1] +
          gray[row * width + column + 1] - 4 * center;
        sum += laplacian;
        sumSquares += laplacian * laplacian;
        count += 1;
      }
    }
    free(gray);
    double mean = count > 0 ? sum / count : 0;
    double variance = count > 0 ? sumSquares / count - mean * mean : 0;
    double threshold = 85.0;
    resolve(@{
      @"variance": @(variance),
      @"threshold": @(threshold),
      @"isBlurry": @(variance < threshold)
    });
  } @catch (NSException *exception) {
    reject(@"E_BLUR_ANALYSIS", exception.reason, nil);
  }
}

- (void)cropImage:(NSString *)uri
                 x:(double)x
                 y:(double)y
             width:(double)width
            height:(double)height
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject
{
  @try {
    NSURL *fileURL = [NSURL URLWithString:uri];
    if (!fileURL.isFileURL) fileURL = [NSURL fileURLWithPath:uri];
    UIImage *image = [UIImage imageWithContentsOfFile:fileURL.path];
    CGImageRef source = image.CGImage;
    if (source == nil) {
      reject(@"E_IMAGE_CROP", @"Unable to decode image for cropping", nil);
      return;
    }
    size_t pixelWidth = CGImageGetWidth(source);
    size_t pixelHeight = CGImageGetHeight(source);
    CGRect cropRect = CGRectMake(
      MAX(0, MIN(1, x)) * pixelWidth,
      MAX(0, MIN(1, y)) * pixelHeight,
      MAX(0.01, MIN(1, width)) * pixelWidth,
      MAX(0.01, MIN(1, height)) * pixelHeight
    );
    cropRect.size.width = MIN(cropRect.size.width, pixelWidth - cropRect.origin.x);
    cropRect.size.height = MIN(cropRect.size.height, pixelHeight - cropRect.origin.y);
    CGImageRef croppedRef = CGImageCreateWithImageInRect(source, cropRect);
    if (croppedRef == nil) {
      reject(@"E_IMAGE_CROP", @"Unable to crop the selected shelf area", nil);
      return;
    }
    UIImage *cropped = [UIImage imageWithCGImage:croppedRef
                                           scale:image.scale
                                     orientation:image.imageOrientation];
    CGImageRelease(croppedRef);
    NSData *jpeg = UIImageJPEGRepresentation(cropped, 1.0);
    NSString *filename = [NSString stringWithFormat:@"ir-crop-%@.jpg", NSUUID.UUID.UUIDString];
    NSString *destination = [NSTemporaryDirectory() stringByAppendingPathComponent:filename];
    if (![jpeg writeToFile:destination atomically:YES]) {
      reject(@"E_IMAGE_CROP", @"Unable to save the cropped shelf image", nil);
      return;
    }
    resolve([NSURL fileURLWithPath:destination].absoluteString);
  } @catch (NSException *exception) {
    reject(@"E_IMAGE_CROP", exception.reason, nil);
  }
}

- (void)shareCameraLogs:(NSString *)report
               resolve:(RCTPromiseResolveBlock)resolve
                reject:(RCTPromiseRejectBlock)reject
{
  NSURL *temporary = [NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
  NSURL *folder = [temporary URLByAppendingPathComponent:NSUUID.UUID.UUIDString isDirectory:YES];
  NSURL *file = [folder URLByAppendingPathComponent:@"logs.txt"];
  NSFileManager *files = NSFileManager.defaultManager;
  NSError *error = nil;
  if (![files createDirectoryAtURL:folder withIntermediateDirectories:YES attributes:nil error:&error] ||
      ![report writeToURL:file atomically:YES encoding:NSUTF8StringEncoding error:&error]) {
    [files removeItemAtURL:folder error:nil];
    reject(@"E_SHARE_CAMERA_LOGS", @"Could not prepare camera logs.", error);
    return;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    UIViewController *presenter = RCTPresentedViewController();
    if (!presenter) {
      [files removeItemAtURL:folder error:nil];
      reject(@"E_SHARE_CAMERA_LOGS", @"Camera screen is unavailable.", nil);
      return;
    }
    UIActivityViewController *share = [[UIActivityViewController alloc] initWithActivityItems:@[file]
                                                                       applicationActivities:nil];
    share.popoverPresentationController.sourceView = presenter.view;
    share.popoverPresentationController.sourceRect = presenter.view.bounds;
    share.completionWithItemsHandler = ^(UIActivityType activityType, BOOL completed, NSArray *items, NSError *activityError) {
      [files removeItemAtURL:folder error:nil];
    };
    [presenter presentViewController:share animated:YES completion:^{ resolve(nil); }];
  });
}

- (void)checkShelfOverlap:(NSString *)referenceUri
                 imageUri:(NSString *)imageUri
                direction:(NSString *)direction
           minimumOverlap:(double)minimumOverlap
     usePreviewResolution:(BOOL)usePreviewResolution
      allowFullPointRetry:(BOOL)allowFullPointRetry
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject
{
  reject(@"E_SHELF_OVERLAP", @"Live shelf alignment is available on Android.", nil);
}

- (void)checkLiveShelfPixels:(NSString *)referenceUri
                  direction:(NSString *)direction
             minimumOverlap:(double)minimumOverlap
                     pixels:(NSString *)pixels
                      width:(double)width
                     height:(double)height
                   stronger:(BOOL)stronger
                    resolve:(RCTPromiseResolveBlock)resolve
                     reject:(RCTPromiseRejectBlock)reject
{
  reject(@"E_SHELF_OVERLAP", @"Live shelf alignment is available on Android.", nil);
}

- (void)checkSavedShelfOverlap:(NSString *)referenceUri
                 imageUri:(NSString *)imageUri
                direction:(NSString *)direction
           minimumOverlap:(double)minimumOverlap
     usePreviewResolution:(BOOL)usePreviewResolution
             previewAspect:(double)previewAspect
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject
{
  reject(@"E_SHELF_OVERLAP", @"Live shelf alignment is available on Android.", nil);
}

- (void)stitchImagesWithOrientation:(NSArray<NSString *> *)uris
                  minOverlapPercent:(double)minOverlapPercent
                        orientation:(NSString *)orientation
                            resolve:(RCTPromiseResolveBlock)resolve
                             reject:(RCTPromiseRejectBlock)reject
{
  [self stitchImages:uris minOverlapPercent:minOverlapPercent resolve:resolve reject:reject];
}

- (void)stitchImages:(NSArray<NSString *> *)uris
    minOverlapPercent:(double)minOverlapPercent
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  @try {
    if (uris.count == 0) {
      reject(@"E_IMAGE_STITCH", @"At least one image is required", nil);
      return;
    }
    NSMutableArray<UIImage *> *originals = [NSMutableArray array];
    CGFloat targetHeight = CGFLOAT_MAX;
    for (NSUInteger index = 0; index < uris.count; index += 1) {
      NSURL *url = [NSURL URLWithString:uris[index]];
      if (!url.isFileURL) url = [NSURL fileURLWithPath:uris[index]];
      UIImage *image = [UIImage imageWithContentsOfFile:url.path];
      if (image == nil) {
        reject(@"E_IMAGE_STITCH",
               [NSString stringWithFormat:@"Unable to decode image %lu", (unsigned long)index + 1],
               nil);
        return;
      }
      [originals addObject:image];
      targetHeight = MIN(targetHeight, image.size.height);
    }
    targetHeight = MIN(targetHeight, 1600);
    NSMutableArray<UIImage *> *images = [NSMutableArray array];
    for (UIImage *image in originals) {
      [images addObject:IRScaleImageToHeight(image, targetHeight)];
    }

    double requiredOverlap = MAX(10, MIN(70, minOverlapPercent));
    NSMutableArray<NSDictionary *> *matches = [NSMutableArray array];
    CGFloat outputWidth = images.firstObject.size.width;
    for (NSUInteger index = 1; index < images.count; index += 1) {
      NSString *overlapError = nil;
      NSDictionary *match = IRFindHorizontalOverlap(
        images[index - 1], images[index], requiredOverlap, &overlapError
      );
      if (match == nil) {
        reject(@"E_IMAGE_STITCH", overlapError, nil);
        return;
      }
      [matches addObject:match];
      outputWidth += images[index].size.width - [match[@"pixels"] doubleValue];
    }

    UIGraphicsBeginImageContextWithOptions(CGSizeMake(outputWidth, targetHeight), YES, 1.0);
    [[UIColor blackColor] setFill];
    UIRectFill(CGRectMake(0, 0, outputWidth, targetHeight));
    CGFloat x = 0;
    [images.firstObject drawAtPoint:CGPointZero];
    x = images.firstObject.size.width;
    for (NSUInteger index = 1; index < images.count; index += 1) {
      CGFloat overlap = [matches[index - 1][@"pixels"] doubleValue];
      x -= overlap;
      UIImage *image = images[index];
      NSUInteger strips = 24;
      CGFloat stripWidth = MAX(1, overlap / strips);
      for (NSUInteger strip = 0; strip < strips; strip += 1) {
        CGFloat sourceX = strip * stripWidth;
        if (sourceX >= overlap) break;
        CGFloat width = MIN(stripWidth, overlap - sourceX);
        CGImageRef stripImage = CGImageCreateWithImageInRect(
          image.CGImage,
          CGRectMake(sourceX, 0, width, targetHeight)
        );
        if (stripImage != nil) {
          UIImage *part = [UIImage imageWithCGImage:stripImage];
          [part drawInRect:CGRectMake(x + sourceX, 0, width, targetHeight)
                blendMode:kCGBlendModeNormal
                     alpha:(CGFloat)(strip + 1) / strips];
          CGImageRelease(stripImage);
        }
      }
      if (overlap < image.size.width) {
        CGImageRef remainderRef = CGImageCreateWithImageInRect(
          image.CGImage,
          CGRectMake(overlap, 0, image.size.width - overlap, targetHeight)
        );
        if (remainderRef != nil) {
          UIImage *remainder = [UIImage imageWithCGImage:remainderRef];
          [remainder drawAtPoint:CGPointMake(x + overlap, 0)];
          CGImageRelease(remainderRef);
        }
      }
      x += image.size.width;
    }
    UIImage *combined = UIGraphicsGetImageFromCurrentImageContext();
    UIGraphicsEndImageContext();
    NSData *jpeg = UIImageJPEGRepresentation(combined, 0.92);
    NSString *filename = [NSString stringWithFormat:@"ir-stitched-%@.jpg", NSUUID.UUID.UUIDString];
    NSString *destination = [NSTemporaryDirectory() stringByAppendingPathComponent:filename];
    if (![jpeg writeToFile:destination atomically:YES]) {
      reject(@"E_IMAGE_STITCH", @"Unable to save stitched image", nil);
      return;
    }
    NSMutableArray *overlapResults = [NSMutableArray array];
    for (NSUInteger index = 0; index < matches.count; index += 1) {
      [overlapResults addObject:@{
        @"first": @(index),
        @"second": @(index + 1),
        @"overlapPercent": matches[index][@"overlapPercent"],
        @"confidence": matches[index][@"confidence"]
      }];
    }
    resolve(@{
      @"combinedImagePath": [NSURL fileURLWithPath:destination].absoluteString,
      @"overlapResults": overlapResults
    });
  } @catch (NSException *exception) {
    reject(@"E_IMAGE_STITCH", exception.reason, nil);
  }
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
    return std::make_shared<facebook::react::NativeIrSdkSpecJSI>(params);
}

+ (NSString *)moduleName
{
  return @"IrSdk";
}

@end
