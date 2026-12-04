#pragma once

#include "HoverRelay.h"
#include "PluginProcessor.h"
#include "StepsHook.h"

#include <juce_gui_extra/juce_gui_extra.h>

class WebHoverWatch;

/** The WebView host and the bridge of shared/contract.ts: the native function dfx_command and the
    events dfx_state (when PluginState::serial moves, at most 30 Hz), dfx_transport and dfx_spectrum
    (30 Hz). Its own word to the page is dfx_hover, where the mouse is while the window is not key
    (HoverRelay.h). The page is ui/dist, served from the bundle's Contents/Resources/webapp. */
class DiceFxEditor final : public juce::AudioProcessorEditor,
                           private juce::Timer
{
public:
    explicit DiceFxEditor (DiceFxProcessor&);
    ~DiceFxEditor() override;

    void paint (juce::Graphics&) override;
    void resized() override;
    void parentHierarchyChanged() override;

private:
    using Completion = juce::WebBrowserComponent::NativeFunctionCompletion;

    void timerCallback() override;
    void handleCommand (const juce::var& command, Completion done);
    void sendState();
    void relayHover();

    DiceFxProcessor& owner;
    juce::File webRoot;
    std::unique_ptr<StepsHook> steps;   // DICEFX_STEPS, the Standalone only; before `web`, whose dfx_test calls it
    std::unique_ptr<juce::WebBrowserComponent> web;
    bool uiReady = false;
    std::uint64_t sentSerial = 0;
    HoverRelay hover;
    std::unique_ptr<WebHoverWatch> hoverWatch;   // after `web`: its tracking area goes first

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (DiceFxEditor)
};
