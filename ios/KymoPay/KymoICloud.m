/**
 * Apple (iCloud) wallet backup for the page inside the app (app.kymopay.com appleICloud.ts, via bridge.ts).
 *
 * CloudKit JS signs in through a popup, which a WebView cannot open, so the app reads / writes the same record
 * natively with the iPhone's own iCloud account: container iCloud.com.kymopay.app, private database, default zone,
 * record type WalletRecoverySecret, String fields bPub and secret (the website uses exactly the same record).
 * The secret is never logged or kept here.
 *
 * Every method resolves (never rejects): { ok: true, ... } or { ok: false, code: 'no_account' | 'network' | 'quota' | 'failed' }.
 */
#import <React/RCTBridgeModule.h>
@import CloudKit;

static NSString *const kContainer = @"iCloud.com.kymopay.app";
static NSString *const kRecordType = @"WalletRecoverySecret";

@interface KymoICloud : NSObject <RCTBridgeModule>
@end

@implementation KymoICloud

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

static CKContainer *container(void)
{
  return [CKContainer containerWithIdentifier:kContainer];
}

static NSDictionary *failure(NSError *error)
{
  NSString *code = @"failed";
  switch (error.code) {
    case CKErrorNotAuthenticated:
      code = @"no_account";
      break;
    case CKErrorNetworkUnavailable:
    case CKErrorNetworkFailure:
    case CKErrorServiceUnavailable:
    case CKErrorRequestRateLimited:
      code = @"network";
      break;
    case CKErrorQuotaExceeded:
      code = @"quota";
      break;
    default:
      break;
  }
  return @{@"ok" : @NO, @"code" : code};
}

static id stringOrNull(id value)
{
  return [value isKindOfClass:[NSString class]] ? value : [NSNull null];
}

// Is the iPhone signed in to iCloud (with iCloud allowed for this app)?
RCT_EXPORT_METHOD(status : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  [container() accountStatusWithCompletionHandler:^(CKAccountStatus status, NSError *error) {
    if (status == CKAccountStatusAvailable) {
      resolve(@{@"ok" : @YES});
    } else if (error && error.code != CKErrorNotAuthenticated) {
      resolve(failure(error));
    } else {
      resolve(@{@"ok" : @NO, @"code" : @"no_account"});
    }
  }];
}

// -> { ok: true, found: false } | { ok: true, found: true, bPub, secret }
RCT_EXPORT_METHOD(fetch : (NSString *)name resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  CKRecordID *recordID = [[CKRecordID alloc] initWithRecordName:name];
  [container().privateCloudDatabase fetchRecordWithID:recordID
                                    completionHandler:^(CKRecord *record, NSError *error) {
                                      if (error) {
                                        resolve(error.code == CKErrorUnknownItem ? @{@"ok" : @YES, @"found" : @NO} : failure(error));
                                        return;
                                      }
                                      resolve(@{
                                        @"ok" : @YES,
                                        @"found" : @YES,
                                        @"bPub" : stringOrNull(record[@"bPub"]),
                                        @"secret" : stringOrNull(record[@"secret"]),
                                      });
                                    }];
}

// Creates the record or overwrites the one with this name (same recovery key -> same name)
RCT_EXPORT_METHOD(save : (NSString *)name bPub : (NSString *)bPub secret : (NSString *)secret resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  CKDatabase *database = container().privateCloudDatabase;
  CKRecordID *recordID = [[CKRecordID alloc] initWithRecordName:name];
  [database fetchRecordWithID:recordID
            completionHandler:^(CKRecord *existing, NSError *error) {
              if (error && error.code != CKErrorUnknownItem) {
                resolve(failure(error));
                return;
              }
              CKRecord *record = existing ?: [[CKRecord alloc] initWithRecordType:kRecordType recordID:recordID];
              record[@"bPub"] = bPub;
              record[@"secret"] = secret;
              [database saveRecord:record
                 completionHandler:^(CKRecord *saved, NSError *saveError) {
                   resolve(saveError ? failure(saveError) : @{@"ok" : @YES});
                 }];
            }];
}

@end
