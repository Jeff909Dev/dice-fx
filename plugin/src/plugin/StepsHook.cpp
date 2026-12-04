#include "StepsHook.h"

#include "../bridge/Contract.h"
#include "MacSupport.h"

#include <map>

namespace
{
    juce::var answer (std::initializer_list<std::pair<const char*, juce::var>> fields)
    {
        auto* o = new juce::DynamicObject();
        o->setProperty ("ok", true);
        for (const auto& [key, value] : fields)
            o->setProperty (key, value);
        return juce::var (o);
    }
}

std::unique_ptr<StepsHook> StepsHook::fromEnvironment (DiceFxProcessor& processor, juce::AudioProcessorEditor& editor)
{
    const auto steps = juce::SystemStats::getEnvironmentVariable ("DICEFX_STEPS", {});
    if (processor.wrapperType != juce::AudioProcessor::wrapperType_Standalone || steps.isEmpty())
        return nullptr;
    // Before the window exists: the app never shows up in the Dock or takes the screen.
    keepTestAppInBackground();
    return std::unique_ptr<StepsHook> (new StepsHook (processor, editor, juce::File (steps)));
}

StepsHook::StepsHook (DiceFxProcessor& p, juce::AudioProcessorEditor& e, juce::File steps)
    : processor (p), editor (e), stepsFile (std::move (steps))
{
}

StepsHook::~StepsHook()
{
    *alive = false;
    player.stop();
}

juce::WebBrowserComponent::Options StepsHook::withTestFunction (juce::WebBrowserComponent::Options options)
{
    // The hook goes with its editor, after the web view and so after this function.
    return options.withNativeFunction ("dfx_test", [this] (const juce::Array<juce::var>& args, Completion done)
    {
        handle (args.isEmpty() ? juce::var() : args[0], std::move (done));
    });
}

void StepsHook::windowChanged()
{
    hideTestWindow (editor);
}

void StepsHook::run (juce::WebBrowserComponent& web)
{
    if (started)
        return;
    started = true;
    processor.log ("steps: running " + stepsFile.getFullPathName());
    // Hidden again, now that the web view is in the window: its occlusion must not stop WebKit.
    hideTestWindow (editor);
    // WebKit reads the window's occlusion when its view shows: shown again, it reads it now.
    web.setVisible (false);
    web.setVisible (true);
    ignoreSystemMouse();
    web.evaluateJavascript (stepsFile.loadFileAsString(), [this, weak = std::weak_ptr<bool> (alive)] (juce::WebBrowserComponent::EvaluationResult r)
    {
        if (auto a = weak.lock(); a && *a && r.getError() != nullptr)
            processor.log ("steps: the file did not run: " + r.getError()->message);
    });
}

void StepsHook::writeSnapshot (const juce::File& file, std::function<void (bool)> onWritten)
{
    snapshotWebView (editor, [this, file, done = std::move (onWritten), weak = std::weak_ptr<bool> (alive)] (juce::Image image)
    {
        if (auto a = weak.lock(); ! a || ! *a)
            return done (false);
        if (! image.isValid())
        {
            processor.log ("steps: no web view image for " + file.getFileName());
            return done (false);
        }
        file.deleteFile();
        juce::FileOutputStream out (file);
        const bool ok = out.openedOk() && juce::PNGImageFormat().writeImageToStream (image, out);
        processor.log ("steps: " + juce::String (ok ? "wrote " : "FAILED ") + file.getFileName() + " (" + juce::String (image.getWidth()) + "x"
                       + juce::String (image.getHeight()) + ")");
        done (ok);
    });
}

void StepsHook::handle (const juce::var& request, Completion done)
{
    const auto op = request["op"].toString();
    const auto fail = [&done] (const juce::String& error) { done (dfx::bridge::failure (error.toStdString())); };

    if (op == "snapshot")
    {
        // A plain name only: the picture lands next to the steps file and nowhere else.
        const auto name = request["name"].toString();
        if (name.isEmpty() || ! name.containsOnly ("abcdefghijklmnopqrstuvwxyz0123456789-"))
            return fail ("snapshot: bad name " + name);
        writeSnapshot (stepsFile.getSiblingFile (name + ".png"), [done] (bool ok) { done (ok ? dfx::bridge::ok() : dfx::bridge::failure ("snapshot: not written")); });
    }
    else if (op == "resize")
    {
        editor.setSize ((int) request["width"], (int) request["height"]);
        done (dfx::bridge::ok());
    }
    else if (op == "mouse")
    {
        static const std::map<juce::String, TestMouse> types {
            { "move", TestMouse::move }, { "down", TestMouse::down }, { "drag", TestMouse::drag }, { "up", TestMouse::up }
        };
        const auto type = types.find (request["type"].toString());
        const auto send = (bool) request["system"] ? postSystemMouse : sendTestMouse;
        const bool sent = type != types.end() && send (editor, type->second, (float) request["x"], (float) request["y"]);
        done (sent ? dfx::bridge::ok() : dfx::bridge::failure ("mouse: not sent"));
    }
    else if (op == "audio")
    {
        const double seconds = request["seconds"];
        if (seconds <= 0)
        {
            player.stop();
            processor.log ("steps: audio stopped");
            return done (dfx::bridge::ok());
        }
        if (player.playing())
            return fail ("audio: already playing");
        // Logged before prepareToPlay's own "prepare: " line: shots-real.mjs pairs them, so a
        // "prepare: " without one is an audio device the app opened.
        processor.log ("steps: " + juce::String (seconds) + " s of audio without a device");
        player.start (seconds, [this, weak = std::weak_ptr<bool> (alive)]
        {
            juce::MessageManager::callAsync ([this, weak]
            {
                if (auto a = weak.lock(); a && *a)
                    processor.log ("steps: audio ended");
            });
        });
        done (dfx::bridge::ok());
    }
    else if (op == "param")
    {
        const auto id = request["id"].toString();
        auto* param = dynamic_cast<juce::RangedAudioParameter*> (processor.state().apvts.getParameter (id));
        if (param == nullptr)
            return fail ("param: no parameter " + id);
        if (const auto& v = request["value"]; ! v.isDouble() && ! v.isInt() && ! v.isInt64())
            return fail ("param: " + id + " needs a number");
        // As a host's automation or a controller moves it: one gesture, the host notified.
        param->beginChangeGesture();
        param->setValueNotifyingHost (param->convertTo0to1 ((float) (double) request["value"]));
        param->endChangeGesture();
        done (answer ({ { "value", (double) param->convertFrom0to1 (param->getValue()) } }));
    }
    else if (op == "state")
    {
        const auto action = request["action"].toString();
        if (action == "save")
        {
            savedState.reset();
            processor.getStateInformation (savedState);
            done (answer ({ { "bytes", (int) savedState.getSize() } }));
        }
        else if (action == "restore")
        {
            if (savedState.isEmpty())
                return fail ("state: nothing saved");
            // On the message thread, as a host reloading a project: applied before this answers.
            processor.setStateInformation (savedState.getData(), (int) savedState.getSize());
            done (dfx::bridge::ok());
        }
        else
        {
            fail ("state: action is save or restore, not " + action);
        }
    }
    else if (op == "quit")
    {
        stepsFile.getSiblingFile ("report.json").replaceWithText (juce::JSON::toString (request["report"]));
        processor.log ("steps: done, " + juce::String (systemMouseIgnored()) + " mouse events from macOS ignored");
        done (dfx::bridge::ok());
        // As if the user quit with Cmd-Q: the Standalone saves its settings and state the way it always does.
        juce::MessageManager::callAsync ([]
        {
            if (auto* app = juce::JUCEApplicationBase::getInstance())
                app->systemRequestedQuit();
        });
    }
    else
    {
        fail ("dfx_test: unknown op " + op);
    }
}
