#include "PluginEditor.h"

#include "../bridge/Contract.h"
#include "MacSupport.h"

namespace
{
    const char* mimeFor (const juce::String& path)
    {
        const auto ext = path.fromLastOccurrenceOf (".", false, false).toLowerCase();
        if (ext == "html") return "text/html";
        if (ext == "js" || ext == "mjs") return "text/javascript";
        if (ext == "css") return "text/css";
        if (ext == "json" || ext == "map") return "application/json";
        if (ext == "svg") return "image/svg+xml";
        if (ext == "png") return "image/png";
        if (ext == "woff2") return "font/woff2";
        if (ext == "woff") return "font/woff";
        if (ext == "ttf") return "font/ttf";
        if (ext == "ico") return "image/x-icon";
        return "text/plain";
    }

    /** Contents/Resources/webapp of the bundle this binary lives in (.vst3, .component or .app). */
    juce::File findWebRoot()
    {
        auto f = juce::File::getSpecialLocation (juce::File::currentApplicationFile);
        for (int i = 0; i < 6 && f != f.getParentDirectory(); ++i, f = f.getParentDirectory())
            if (auto root = f.getChildFile ("Contents/Resources/webapp"); root.isDirectory())
                return root;
        return {};
    }
}

DiceFxEditor::DiceFxEditor (DiceFxProcessor& p)
    : AudioProcessorEditor (&p), owner (p), webRoot (findWebRoot())
{
    setResizable (true, true);
    setResizeLimits (912, 424, 1600, 1000);

    if (! webRoot.isDirectory())
        owner.log ("editor: webapp not found next to " + juce::File::getSpecialLocation (juce::File::currentApplicationFile).getFullPathName());

    juce::Component::SafePointer<DiceFxEditor> safe (this);
    const auto root = webRoot;
    auto options = juce::WebBrowserComponent::Options {}
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withNativeIntegrationEnabled (true)
        .withInitialisationData ("pluginVersion", JucePlugin_VersionString)
        .withInitialisationData ("pluginBuild", DICEFX_BUILD_NUMBER)
        .withInitialisationData ("pluginCommit", DICEFX_COMMIT)
        .withInitialisationData ("wrapper", juce::AudioProcessor::getWrapperTypeDescription (p.wrapperType))
        .withResourceProvider ([root] (const juce::String& url) -> std::optional<juce::WebBrowserComponent::Resource>
        {
            const auto path = url.isEmpty() || url == "/" ? juce::String ("/index.html") : url.upToFirstOccurrenceOf ("?", false, false);
            const auto file = root.getChildFile (path.substring (1));
            // getChildFile resolves "..": serve only what is inside the webapp folder.
            if (! file.isAChildOf (root) || ! file.existsAsFile())
                return std::nullopt;
            juce::MemoryBlock mb;
            file.loadFileAsData (mb);
            std::vector<std::byte> bytes (mb.getSize());
            std::memcpy (bytes.data(), mb.getData(), mb.getSize());
            return juce::WebBrowserComponent::Resource { std::move (bytes), mimeFor (path) };
        })
        .withNativeFunction (dfx::bridge::kNativeCommand, [safe] (const juce::Array<juce::var>& args, Completion done)
        {
            if (auto* self = safe.getComponent())
                self->handleCommand (args.isEmpty() ? juce::var() : args[0], std::move (done));
            else
                done (dfx::bridge::failure ("Editor closed"));
        });
    // Verification hook, Standalone only: DICEFX_STEPS=<steps.js> (StepsHook.h, ui/scripts/shots-real.mjs).
    steps = StepsHook::fromEnvironment (p, *this);
    if (steps != nullptr)
        options = steps->withTestFunction (std::move (options));

    web = std::make_unique<juce::WebBrowserComponent> (options);
    addAndMakeVisible (*web);
    // The size last, once the web view exists, so resized() gives it the editor's bounds: a host
    // that opens the window at this size never resizes it, and the page stayed 0 by 0.
    setSize (976, 448);
    const auto url = juce::WebBrowserComponent::getResourceProviderRoot();
    web->goToURL (url);
    owner.log ("editor: open " + url);
    startTimerHz (dfx::spectrum::kFps);
}

DiceFxEditor::~DiceFxEditor()
{
    stopTimer();
}

void DiceFxEditor::relayHover()
{
    if (hoverWatch == nullptr)
        hoverWatch = WebHoverWatch::start (*this, [this] (HoverRelay::Hover at) { hover.mouse (at); });
    if (hoverWatch == nullptr)
        return;
    // For the page's tooltips only: tooltip-layer.tsx takes the point for a mouse resting there. CSS
    // :hover follows WebKit alone, so in a window that is not key no control lights up under the mouse.
    hover.tick (hoverWatch->windowIsKey(), juce::Time::getMillisecondCounterHiRes(), [this] (HoverRelay::Hover at)
    {
        juce::var point;   // null: the mouse left the web view
        if (at)
        {
            auto* o = new juce::DynamicObject();
            o->setProperty ("x", (double) at->x);
            o->setProperty ("y", (double) at->y);
            point = juce::var (o);
        }
        web->emitEventIfBrowserIsVisible (dfx::bridge::kEventHover, point);
    });
}

void DiceFxEditor::paint (juce::Graphics& g)
{
    g.fillAll (juce::Colour (0xff0e0e10));
}

void DiceFxEditor::resized()
{
    if (web != nullptr)
        web->setBounds (getLocalBounds());
}

void DiceFxEditor::parentHierarchyChanged()
{
    // In the Standalone's window, before it first shows: a run never shows the user a window.
    if (steps != nullptr)
        steps->windowChanged();
}

void DiceFxEditor::handleCommand (const juce::var& value, Completion done)
{
    auto parsed = dfx::bridge::parseCommand (value);
    if (const auto* error = std::get_if<std::string> (&parsed))
        return done (dfx::bridge::failure (*error));
    const auto& command = std::get<dfx::Command> (parsed);
    if (const auto error = owner.state().apply (command))
        return done (dfx::bridge::failure (*error));
    if (std::holds_alternative<dfx::cmd::UiReady> (command))
    {
        uiReady = true;
        sendState();
    }
    done (dfx::bridge::ok());
}

void DiceFxEditor::sendState()
{
    sentSerial = owner.state().serial();
    web->emitEventIfBrowserIsVisible (dfx::bridge::kEventState, dfx::bridge::toVar (owner.state().view()));
}

void DiceFxEditor::timerCallback()
{
    // The transport and the frame go out before ui.ready too: the page draws them as soon as it listens.
    const auto& t = owner.state().transport;
    web->emitEventIfBrowserIsVisible (dfx::bridge::kEventTransport,
                                      dfx::bridge::transportTick (t.ppq.load(), t.bpm.load(), t.playing.load(), t.fromHost.load()));
    web->emitEventIfBrowserIsVisible (dfx::bridge::kEventSpectrum, dfx::bridge::toVar (owner.takeFrame()));
    if (! uiReady)
        return;
    if (owner.state().serial() != sentSerial)
        sendState();
    relayHover();
    if (steps != nullptr)
        steps->run (*web);
}
