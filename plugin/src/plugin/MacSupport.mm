#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#import <objc/message.h>
#import <objc/runtime.h>

// juce::ObjCClass, for a class whose name no other plugin in the host's process can take.
#define JUCE_CORE_INCLUDE_OBJC_HELPERS 1
#include "MacSupport.h"

static WKWebView* findWebView (NSView* view)
{
    if ([view isKindOfClass: [WKWebView class]])
        return (WKWebView*) view;
    for (NSView* child in [view subviews])
        if (auto* found = findWebView (child))
            return found;
    return nil;
}

static WKWebView* webViewOf (juce::Component& host)
{
    auto* root = (NSView*) host.getWindowHandle();
    return root != nil ? findWebView (root) : nil;
}

struct WebHoverWatch::Native
{
    WKWebView* web = nil;          // retained
    NSTrackingArea* area = nil;    // retained
    id owner = nil;                // retained: a tracking area does not retain its owner
    std::function<void (HoverRelay::Hover)> onHover;
};

namespace
{
    /** The owner of a WebHoverWatch's tracking area: where each move AppKit reports lands on the web view. */
    struct HoverOwnerClass final : juce::ObjCClass<NSObject>
    {
        HoverOwnerClass() : ObjCClass ("DiceFxHoverOwner_")
        {
            addIvar<WebHoverWatch::Native*> ("native");
            addMethod (@selector (mouseEntered:), at);
            addMethod (@selector (mouseMoved:), at);
            addMethod (@selector (mouseExited:), [] (id self, SEL, NSEvent*) { nativeOf (self)->onHover (std::nullopt); });
            registerClass();
        }

        static WebHoverWatch::Native* nativeOf (id self) { return juce::getIvar<WebHoverWatch::Native*> (self, "native"); }

        /** In the web view's CSS pixels. */
        static void at (id self, SEL, NSEvent* e)
        {
            auto* native = nativeOf (self);
            WKWebView* web = native->web;
            const NSPoint p = [web convertPoint: [e locationInWindow] fromView: nil];
            native->onHover (HoverRelay::Point { (float) p.x, (float) ([web isFlipped] ? p.y : NSHeight ([web bounds]) - p.y) });
        }
    };

    HoverOwnerClass& hoverOwnerClass()
    {
        static HoverOwnerClass cls;
        return cls;
    }
}

std::unique_ptr<WebHoverWatch> WebHoverWatch::start (juce::Component& host, std::function<void (HoverRelay::Hover)> onHover)
{
    WKWebView* web = webViewOf (host);
    if (web == nil)
        return nullptr;
    auto native = std::make_unique<Native>();
    native->web = [web retain];
    native->onHover = std::move (onHover);
    native->owner = [hoverOwnerClass().createInstance() init];
    object_setInstanceVariable (native->owner, "native", native.get());
    native->area = [[NSTrackingArea alloc] initWithRect: NSZeroRect
                                                options: NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                  owner: native->owner
                                               userInfo: nil];
    [web addTrackingArea: native->area];
    return std::unique_ptr<WebHoverWatch> (new WebHoverWatch (std::move (native)));
}

WebHoverWatch::WebHoverWatch (std::unique_ptr<Native> n) : native (std::move (n)) {}

WebHoverWatch::~WebHoverWatch()
{
    [native->web removeTrackingArea: native->area];
    [native->area release];
    [native->owner release];
    [native->web release];
}

bool WebHoverWatch::windowIsKey() const
{
    return [[native->web window] isKeyWindow];
}

void snapshotWebView (juce::Component& host, std::function<void (juce::Image)> done)
{
    WKWebView* web = webViewOf (host);
    if (web == nil)
    {
        done ({});
        return;
    }

    auto callback = std::make_shared<std::function<void (juce::Image)>> (std::move (done));
    [web takeSnapshotWithConfiguration: [[WKSnapshotConfiguration new] autorelease]
                     completionHandler: ^(NSImage* image, NSError*)
    {
        juce::Image result;
        if (image != nil)
        {
            NSData* tiff = [image TIFFRepresentation];
            NSBitmapImageRep* rep = tiff != nil ? [NSBitmapImageRep imageRepWithData: (NSData* _Nonnull) tiff] : nil;
            NSData* png = [rep representationUsingType: NSBitmapImageFileTypePNG properties: @{}];
            if (png != nil && [png bytes] != nullptr)
                result = juce::ImageFileFormat::loadFrom ((const void*) [png bytes], (size_t) [png length]);
        }
        (*callback) (result);
    }];
}

/** The buttons +[NSEvent pressedMouseButtons] reports while a test event is handed to the web view,
    -1 the rest of the time. WebKit asks it for the buttons of each mouse event it builds, so a real
    button held during a test release made that release a pointermove: the run felt the user's mouse. */
static NSInteger testButtons = -1;
static IMP systemPressedMouseButtons = nullptr;

static NSUInteger pressedMouseButtons (id self, SEL cmd)
{
    return testButtons >= 0 ? (NSUInteger) testButtons : ((NSUInteger (*) (id, SEL)) systemPressedMouseButtons) (self, cmd);
}

/** Runs `dispatch` with WebKit seeing `buttons` pressed, whatever the system's mouse holds. */
static void withTestButtons (NSUInteger buttons, void (^dispatch)())
{
    static dispatch_once_t once;
    dispatch_once (&once, ^
    {
        Method method = class_getClassMethod ([NSEvent class], @selector (pressedMouseButtons));
        systemPressedMouseButtons = method_setImplementation ((Method _Nonnull) method, (IMP) pressedMouseButtons);
    });
    testButtons = (NSInteger) buttons;
    dispatch();
    testButtons = -1;
}

/** A mouse event at `x`, `y` of the web view, in its window. */
static NSEvent* mouseEvent (WKWebView* web, TestMouse type, float x, float y)
{
    const NSPoint inView = NSMakePoint (x, [web isFlipped] ? y : NSHeight ([web bounds]) - y);
    const NSEventType kinds[] = { NSEventTypeMouseMoved, NSEventTypeLeftMouseDown, NSEventTypeLeftMouseDragged, NSEventTypeLeftMouseUp };
    static NSInteger eventNumber = 0;
    return [NSEvent mouseEventWithType: kinds[(int) type]
                              location: [web convertPoint: inView toView: nil]
                         modifierFlags: 0
                             timestamp: [[NSProcessInfo processInfo] systemUptime]
                          windowNumber: [[web window] windowNumber]
                               context: nil
                           eventNumber: ++eventNumber
                            clickCount: type == TestMouse::down || type == TestMouse::up ? 1 : 0
                              pressure: type == TestMouse::down || type == TestMouse::drag ? 1.0f : 0.0f];
}

bool sendTestMouse (juce::Component& host, TestMouse type, float x, float y)
{
    WKWebView* web = webViewOf (host);
    if (web == nil || [web window] == nil)
        return false;

    NSEvent* e = mouseEvent (web, type, x, y);
    const bool pressed = type == TestMouse::down || type == TestMouse::drag;
    withTestButtons (pressed ? 1 : 0, ^
    {
        switch (type)
        {
            case TestMouse::move:
                [web mouseMoved: e];
                for (NSTrackingArea* area in [web trackingAreas])
                    if ([[area owner] isKindOfClass: hoverOwnerClass().cls])
                        [[area owner] mouseMoved: e];
                break;
            case TestMouse::down: [web mouseDown: e]; break;
            case TestMouse::drag: [web mouseDragged: e]; break;
            case TestMouse::up:   [web mouseUp: e]; break;
        }
    });
    return true;
}

bool postSystemMouse (juce::Component& host, TestMouse type, float x, float y)
{
    WKWebView* web = webViewOf (host);
    if (web == nil || [web window] == nil)
        return false;
    [NSApp postEvent: mouseEvent (web, type, x, y) atStart: NO];
    return true;
}

void keepTestAppInBackground()
{
    // Prohibited would be stricter, but macOS then never orders its window in, and WebKit paints
    // nothing ("page hidden, 0 frames a second").
    [NSApp setActivationPolicy: NSApplicationActivationPolicyAccessory];
}

void hideTestWindow (juce::Component& host)
{
    auto* view = (NSView*) host.getWindowHandle();
    NSWindow* window = [view window];
    if (window == nil)
        return;
    [window setAlphaValue: 0];
    [window setIgnoresMouseEvents: YES];
    // On every Space, so a Space the user switches to never hides it from WebKit; out of Mission Control and the window cycle.
    [window setCollectionBehavior: NSWindowCollectionBehaviorCanJoinAllSpaces | NSWindowCollectionBehaviorTransient | NSWindowCollectionBehaviorIgnoresCycle];
    // WebKit stops painting a page whose window macOS calls occluded, as a transparent one is
    // (without this, "page hidden, 0 frames a second" and every animation stuck at 0 ms).
    WKWebView* web = findWebView (view);
    const SEL occlusion = NSSelectorFromString (@"_setWindowOcclusionDetectionEnabled:");
    if (web != nil && [web respondsToSelector: occlusion])
        ((void (*) (id, SEL, BOOL)) objc_msgSend) (web, occlusion, NO);
}

static int ignoredSystemMouse = 0;

void ignoreSystemMouse()
{
    static id monitor = nil;
    if (monitor != nil)
        return;
    const NSEventMask mouse = NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp | NSEventMaskLeftMouseDragged | NSEventMaskRightMouseDown
                            | NSEventMaskRightMouseUp | NSEventMaskRightMouseDragged | NSEventMaskOtherMouseDown | NSEventMaskOtherMouseUp
                            | NSEventMaskOtherMouseDragged | NSEventMaskMouseMoved | NSEventMaskMouseEntered | NSEventMaskMouseExited
                            | NSEventMaskCursorUpdate | NSEventMaskScrollWheel | NSEventMaskGesture | NSEventMaskMagnify | NSEventMaskSwipe
                            | NSEventMaskRotate | NSEventMaskBeginGesture | NSEventMaskEndGesture | NSEventMaskSmartMagnify | NSEventMaskPressure;
    monitor = [[NSEvent addLocalMonitorForEventsMatchingMask: mouse handler: ^NSEvent* (NSEvent*)
    {
        ++ignoredSystemMouse;
        return nil;
    }] retain];
}

int systemMouseIgnored()
{
    return ignoredSystemMouse;
}
