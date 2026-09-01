#import "IrSdk.h"
#import <CoreImage/CoreImage.h>
#import <UIKit/UIKit.h>

@implementation IrSdk
- (NSNumber *)multiply:(double)a b:(double)b {
    NSNumber *result = @(a * b);

    return result;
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
    NSData *jpeg = UIImageJPEGRepresentation(cropped, 0.92);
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
