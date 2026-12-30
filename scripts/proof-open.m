// Loaded into a copy of the Mac app by proof-open.mjs. Never part of the app itself.
// Keeps the window out of sight, hands it real drags, and answers questions about the page.
// Reads <LP_DIR>/<n>.json and answers in <n>.out.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <dlfcn.h>
#import <objc/runtime.h>

@interface Drag : NSObject <NSDraggingInfo>
@property(strong) NSPasteboard *board;
@property(strong) NSWindow *window;
@property NSPoint at;
@end
@implementation Drag
@synthesize draggingFormation, animatesToDestination, numberOfValidItemsForDrop;
- (NSPasteboard *)draggingPasteboard { return _board; }
- (NSWindow *)draggingDestinationWindow { return _window; }
- (NSDragOperation)draggingSourceOperationMask { return NSDragOperationCopy; }
- (NSPoint)draggingLocation { return _at; }
- (NSPoint)draggedImageLocation { return _at; }
- (NSImage *)draggedImage { return nil; }
- (id)draggingSource { return nil; }
- (NSInteger)draggingSequenceNumber { return 1; }
- (void)slideDraggedImageTo:(NSPoint)p {}
- (NSSpringLoadingHighlight)springLoadingHighlight { return NSSpringLoadingHighlightNone; }
- (void)resetSpringLoading {}
- (NSArray *)namesOfPromisedFilesDroppedAtDestination:(NSURL *)u { return @[]; }
- (void)enumerateDraggingItemsWithOptions:(NSDraggingItemEnumerationOptions)o forView:(NSView *)v classes:(NSArray *)c searchOptions:(NSDictionary *)s usingBlock:(void (^)(NSDraggingItem *, NSInteger, BOOL *))b {}
@end

@interface Promise : NSObject <NSFilePromiseProviderDelegate>
@end
@implementation Promise
- (NSString *)filePromiseProvider:(NSFilePromiseProvider *)p fileNameForType:(NSString *)t { return @"Photo.jpg"; }
- (void)filePromiseProvider:(NSFilePromiseProvider *)p writePromiseToURL:(NSURL *)u completionHandler:(void (^)(NSError *))done { done(nil); }
@end

static NSString *folder;
static int next = 1;
static WKWebView *web;

static WKWebView *findWeb(NSView *v) {
  if ([v isKindOfClass:WKWebView.class]) return (WKWebView *)v;
  for (NSView *s in v.subviews) { WKWebView *w = findWeb(s); if (w) return w; }
  return nil;
}
static NSWindow *mainOne(void) {
  for (NSWindow *w in NSApp.windows) if (w.contentView && findWeb(w.contentView)) { web = findWeb(w.contentView); return w; }
  return nil;
}
static void answer(int n, id value) {
  NSData *d = [NSJSONSerialization dataWithJSONObject:@{@"value" : value ?: NSNull.null} options:0 error:nil];
  NSString *path = [folder stringByAppendingFormat:@"/%d.out", n];
  [d writeToFile:path atomically:YES];
}
static void run(int n, NSDictionary *ask) {
  NSWindow *window = mainOne();
  NSString *what = ask[@"do"];
  if ([what isEqual:@"js"]) {
    if (!web) return answer(n, NSNull.null);
    [web callAsyncJavaScript:ask[@"code"] arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id r, NSError *e) { answer(n, e ? [@"ERROR " stringByAppendingString:e.description] : r); }];
  } else if ([what isEqual:@"window"]) {
    if ([ask[@"put"] isEqual:@"away"]) [window miniaturize:nil];
    if ([ask[@"put"] isEqual:@"back"]) [window deminiaturize:nil];
    NSMutableArray *types = [NSMutableArray array];
    for (NSString *t in web.registeredDraggedTypes) [types addObject:t];
    NSMutableArray *bar = [NSMutableArray array];
    for (NSString *t in (id<NSFastEnumeration>)[(id)window registeredDraggedTypes]) [bar addObject:t];
    NSView *hit = [window.contentView hitTest:NSMakePoint(200, 200)];
    answer(n, @{@"away" : @(window.miniaturized), @"windows" : @(NSApp.windows.count), @"types" : types, @"hit" : @(hit == web || [hit isDescendantOf:web]), @"bar" : bar, @"sheet" : @(window.attachedSheet != nil)});
  } else if ([what isEqual:@"drag"]) {
    Drag *drag = [Drag new];
    drag.board = [NSPasteboard pasteboardWithUniqueName];
    drag.window = window;
    drag.at = NSMakePoint(300, 300);
    static Promise *promise;
    promise = promise ?: [Promise new];
    if (ask[@"files"]) {
      NSMutableArray *urls = [NSMutableArray array];
      for (NSString *p in ask[@"files"]) [urls addObject:[NSURL fileURLWithPath:p]];
      [drag.board writeObjects:urls];
    } else if (ask[@"old"]) {
      [drag.board declareTypes:@[ @"NSFilenamesPboardType" ] owner:nil];
      [drag.board setPropertyList:ask[@"old"] forType:@"NSFilenamesPboardType"];
    } else if (ask[@"promise"]) {
      [drag.board writeObjects:@[ [[NSFilePromiseProvider alloc] initWithFileType:@"public.jpeg" delegate:promise] ]];
    } else {
      [drag.board writeObjects:@[ ask[@"text"] ?: @"words" ]];
    }
    id<NSDraggingDestination> to = (id<NSDraggingDestination>)web;
    NSDragOperation op = [to draggingEntered:drag];
    [to draggingUpdated:drag];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 250 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      [web callAsyncJavaScript:@"return document.querySelector('.over')?.innerText ?? null" arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:^(id over, NSError *e) {
        BOOL took = NO;
        if (ask[@"leave"]) [to draggingExited:drag];
        else { took = [to prepareForDragOperation:drag] && [to performDragOperation:drag]; if (took) [to concludeDragOperation:drag]; }
        answer(n, @{@"operation" : @(op), @"over" : over ?: NSNull.null, @"took" : @(took)});
      }];
    });
  } else if ([what isEqual:@"picture"]) {
    // The whole window with its title bar, taken while it lies under the desktop picture.
    window.level = CGWindowLevelForKey(kCGDesktopWindowLevelKey) - 1;
    window.alphaValue = 1;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 700 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
      CGImageRef (*take)(CGRect, uint32_t, uint32_t, uint32_t) = dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
      CGImageRef image = take ? take(CGRectNull, 1 << 3, (uint32_t)window.windowNumber, 1) : NULL;
      window.alphaValue = 0;
      if (!image) return answer(n, @"ERROR no picture");
      [[[[NSBitmapImageRep alloc] initWithCGImage:image] representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:ask[@"to"] atomically:YES];
      answer(n, @YES);
    });
  } else if ([what isEqual:@"quit"]) {
    answer(n, @YES);
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 50 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
  }
}
static void look(void) {
  NSString *path = [folder stringByAppendingFormat:@"/%d.json", next];
  NSData *d = [NSData dataWithContentsOfFile:path];
  NSDictionary *ask = d ? [NSJSONSerialization JSONObjectWithData:d options:0 error:nil] : nil;
  if (ask) { int n = next++; run(n, ask); }
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 20 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ look(); });
}

static void replace(Class c, SEL s, id block) { Method m = class_getInstanceMethod(c, s); method_setImplementation(m, imp_implementationWithBlock(block)); }
__attribute__((constructor)) static void begin(void) {
  const char *dir = getenv("LP_DIR");
  if (!dir) return;
  folder = @(dir);
  // Nobody at this Mac should notice the test: no focus taken, no Dock icon, nothing to see or hit.
  replace(NSApplication.class, @selector(activateIgnoringOtherApps:), ^(id s, BOOL f) {});
  replace(NSApplication.class, @selector(activate), ^(id s) {});
  Method policy = class_getInstanceMethod(NSApplication.class, @selector(setActivationPolicy:));
  BOOL (*set)(id, SEL, NSApplicationActivationPolicy) = (void *)method_getImplementation(policy);
  method_setImplementation(policy, imp_implementationWithBlock(^BOOL(id s, NSApplicationActivationPolicy p) { return set(s, @selector(setActivationPolicy:), NSApplicationActivationPolicyAccessory); }));
  for (NSString *name in @[ @"makeKeyAndOrderFront:", @"orderFront:" ]) {
    SEL sel = NSSelectorFromString(name);
    Method m = class_getInstanceMethod(NSWindow.class, sel);
    void (*show)(id, SEL, id) = (void *)method_getImplementation(m);
    method_setImplementation(m, imp_implementationWithBlock(^(NSWindow *w, id sender) { w.alphaValue = 0; w.ignoresMouseEvents = YES; show(w, @selector(orderBack:), sender); }));
  }
  // The page draws and moves only while WebKit believes that somebody sees it.
  replace(NSWindow.class, @selector(occlusionState), ^NSWindowOcclusionState(id s) { return NSWindowOcclusionStateVisible; });
  // Printing goes into a file, without its window.
  Method m = class_getInstanceMethod(WKWebView.class, @selector(printOperationWithPrintInfo:));
  NSPrintOperation *(*make)(id, SEL, NSPrintInfo *) = (void *)method_getImplementation(m);
  method_setImplementation(m, imp_implementationWithBlock(^NSPrintOperation *(WKWebView *v, NSPrintInfo *info) {
    info = [info copy];
    info.jobDisposition = NSPrintSaveJob;
    info.dictionary[NSPrintJobSavingURL] = [NSURL fileURLWithPath:[folder stringByAppendingString:@"/../printed.pdf"].stringByStandardizingPath];
    NSPrintOperation *op = make(v, @selector(printOperationWithPrintInfo:), info);
    op.showsPrintPanel = NO;
    op.showsProgressPanel = NO;
    return op;
  }));
  // The window for saving is answered at once, with the name it suggests.
  replace(NSSavePanel.class, @selector(runModal), ^NSModalResponse(id s) { return NSModalResponseOK; });
  replace(NSSavePanel.class, @selector(beginWithCompletionHandler:), ^(id s, void (^done)(NSModalResponse)) { done(NSModalResponseOK); });
  replace(NSSavePanel.class, @selector(beginSheetModalForWindow:completionHandler:), ^(id s, NSWindow *w, void (^done)(NSModalResponse)) { done(NSModalResponseOK); });
  replace(NSSavePanel.class, @selector(URL), ^NSURL *(NSSavePanel *s) { return [NSURL fileURLWithPath:[[folder stringByAppendingString:@"/../saved/"].stringByStandardizingPath stringByAppendingPathComponent:s.nameFieldStringValue]]; });
  dispatch_async(dispatch_get_main_queue(), ^{ look(); });
}
