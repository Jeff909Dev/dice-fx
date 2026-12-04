// DiceFxTests: every unit test, or those whose name contains the filter; or a file through the
// processor (Cli.h).
//   DiceFxTests [filter]
//   DiceFxTests --process <in.wav> <out.wav> --bpm N [options]

#include "Cli.h"
#include "Test.h"

#include "../src/plugin/PluginProcessor.h"

#include <juce_events/juce_events.h>

// The tests run the processor without its editor: the plugin's factory is in PluginEntry.cpp.
juce::AudioProcessorEditor* DiceFxProcessor::createEditor() { return nullptr; }

int main (int argc, char** argv)
{
    // The APVTS flushes its values on a timer: a message manager must exist, never a window.
    const juce::ScopedJuceInitialiser_GUI juce;
    if (argc > 1 && std::string (argv[1]) == "--process")
        return dfxtest::processCommand ({ argv + 2, argv + argc }, std::cout, std::cerr);
    const juce::String filter = argc > 1 ? juce::String::fromUTF8 (argv[1]) : juce::String();

    int run = 0;
    for (const auto& c : dfxtest::cases())
    {
        if (filter.isNotEmpty() && ! juce::String (c.name).contains (filter))
            continue;
        const int before = dfxtest::failures();
        c.fn();
        ++run;
        std::cout << (dfxtest::failures() == before ? "ok   " : "FAIL ") << c.name << "\n";
    }

    std::cout << "\n" << run << " tests, " << dfxtest::failures() << " failed checks\n";
    return dfxtest::failures() == 0 && run > 0 ? 0 : 1;
}
