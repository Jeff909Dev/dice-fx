#pragma once

// Native hover tracking and the macOS helpers the Standalone's
// DICEFX_STEPS hook (StepsHook.h) needs to drive the real web view without the user ever seeing it.

#include "HoverRelay.h"

#include <juce_gui_basics/juce_gui_basics.h>

#include <functional>
#include <memory>

/** Where the mouse is over the WKWebView inside `host`'s window, at each move AppKit reports and
    when it leaves, for the editor's HoverRelay. JUCE's own view hears these moves but hands none on
    over the web view: NSViewComponentPeer::redirectMouseMove takes a move only where its view, not
    a subview, is under the mouse. So the watch puts a tracking area of its own on the web view,
    active always as JUCE's is, which AppKit reports to whether the window is key or not. The
    tracking area goes with the watch. */
class WebHoverWatch
{
public:
    /** Null while `host`'s window holds no web view yet. */
    static std::unique_ptr<WebHoverWatch> start (juce::Component& host, std::function<void (HoverRelay::Hover)> onHover);
    ~WebHoverWatch();

    /** The web view's window is the key one, as WebKit reads it (PageClientImplMac.mm, isViewWindowActive). */
    bool windowIsKey() const;

    struct Native;

private:
    explicit WebHoverWatch (std::unique_ptr<Native>);
    std::unique_ptr<Native> native;

    JUCE_DECLARE_NON_COPYABLE (WebHoverWatch)
};

/** Renders the WKWebView inside `host`'s window into an image (WKWebView takeSnapshot: the app's
    own pixels, no Screen Recording permission needed). Calls back on the message thread with an
    invalid image if there is no web view. */
void snapshotWebView (juce::Component& host, std::function<void (juce::Image)> done);

/** Test input for the DICEFX_STEPS hook: an AppKit event built in this process and handed straight
    to the WKWebView, as the window would hand it a real one (no Accessibility or Screen Recording
    permission). WebKit sees the event's own buttons pressed, not the system's, so a run never feels
    the Mac's real mouse. `x` and `y` are in the web view's own CSS pixels. A move also goes to the
    WebHoverWatch's tracking area, as AppKit hands it a real one. */
enum class TestMouse { move, down, drag, up };
bool sendTestMouse (juce::Component& host, TestMouse type, float x, float y);

/** The same event posted to the app's event queue instead, where macOS puts the real mouse's: the
    way a click of the user's reaches the app's window. */
bool postSystemMouse (juce::Component& host, TestMouse type, float x, float y);

/** For the DICEFX_STEPS hook, so a run leaves the desktop untouched: the app has no Dock icon nor menu bar
    (activation policy accessory) and nothing activates it, and its window, still ordered in for
    WebKit to paint, is transparent, lets every click through to the windows under it, and stays out
    of Mission Control. The app pictures its own web view, so nobody needs to see it. The window is
    never made key and isKeyWindow is never swizzled: the page runs unfocused, as in Live while the user
    works in another window. */
void keepTestAppInBackground();
void hideTestWindow (juce::Component& host);

/** From now on the app feels no mouse but the test's: every mouse event macOS hands it (the user's
    mouse crossing the window while the steps run, a click on it, a scroll) is dropped before any
    window sees it, as sendTestMouse's never pass there. For the DICEFX_STEPS hook only;
    systemMouseIgnored counts what it dropped. */
void ignoreSystemMouse();
int systemMouseIgnored();
