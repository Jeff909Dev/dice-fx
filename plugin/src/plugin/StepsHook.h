#pragma once

#include "DevicelessPlayer.h"
#include "PluginProcessor.h"

#include <juce_gui_extra/juce_gui_extra.h>

#include <memory>

/** The Standalone's verification hook:
    DICEFX_STEPS=<steps.js> runs that file in the page once the UI is ready, and the file drives the
    real WKWebView and the real engine through the native function dfx_test, which exists only then.
    Its pictures and report land next to the file (ui/scripts/shots-real.mjs writes and reads them).

    The app leaves the desktop untouched from the editor's constructor on: no Dock icon and nothing activates
    it, its window is transparent and lets every click through, every mouse event macOS hands it is
    dropped, and the window is never made key (MacSupport.h). It opens no audio device (the run's
    settings name none), so `audio` plays the processor itself (DevicelessPlayer.h).

    The ops, each a { op, ... } object answered with { ok: true, ... } or { ok: false, error }:
    - snapshot { name }: the web view's own pixels as <name>.png next to the steps file.
    - resize { width, height }: the editor's size, as the user drags the window's corner.
    - mouse { type: move | down | drag | up, x, y, system? }: an AppKit event handed to the web view
      at x, y (CSS pixels), WebKit seeing only the test's button; with `system`, posted to the app's
      event queue instead, where the user's real mouse arrives (and is dropped).
    - audio { seconds }: seconds > 0 starts playing the processor in real time and answers at once;
      0 stops it and answers once it has stopped.
    - param { id, value }: a host parameter set as a host sets it, inside a gesture, with
      setValueNotifyingHost on the APVTS parameter, in its spec's units; answers its value.
    - state { action: save | restore }: getStateInformation into the hook, or setStateInformation
      from what it saved, as a host saves and reloads a project.
    - quit { report }: writes report.json next to the steps file and quits as Cmd-Q would, so the
      Standalone saves its settings. */
class StepsHook
{
public:
    using Completion = juce::WebBrowserComponent::NativeFunctionCompletion;

    /** The hook when DICEFX_STEPS is set and this is the Standalone, the app already put in the
        background; null otherwise. */
    static std::unique_ptr<StepsHook> fromEnvironment (DiceFxProcessor&, juce::AudioProcessorEditor&);
    ~StepsHook();

    /** `options` with the native function dfx_test. */
    juce::WebBrowserComponent::Options withTestFunction (juce::WebBrowserComponent::Options options);
    /** The editor went into a window: hidden there before the window first shows. */
    void windowChanged();
    /** Once the page has said ui.ready: runs the steps file in it, the first time only. */
    void run (juce::WebBrowserComponent& web);

private:
    StepsHook (DiceFxProcessor&, juce::AudioProcessorEditor&, juce::File steps);
    void handle (const juce::var& request, Completion done);
    void writeSnapshot (const juce::File& file, std::function<void (bool)> onWritten);

    DiceFxProcessor& processor;
    juce::AudioProcessorEditor& editor;
    const juce::File stepsFile;
    bool started = false;
    juce::MemoryBlock savedState;
    DevicelessPlayer player { processor };
    std::shared_ptr<bool> alive = std::make_shared<bool> (true);

    JUCE_DECLARE_NON_COPYABLE (StepsHook)
};
