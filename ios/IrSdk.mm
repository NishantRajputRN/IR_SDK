#import "IrSdk.h"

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
