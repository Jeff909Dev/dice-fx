#include "Cli.h"

#include "../src/bridge/Contract.h"
#include "../src/plugin/PluginProcessor.h"

#include <juce_audio_formats/juce_audio_formats.h>

#include <cmath>
#include <cstdlib>
#include <memory>

namespace dfxtest
{

namespace
{
    constexpr const char* kUsage =
        "usage: DiceFxTests --process <in.wav> <out.wav> --bpm N [--preset NAME] [--mode single|step] [--set id=value ...]\n"
        "                   [--grid JSON] [--dice SEED [--group drums|bass|music|vocal|fx] [--density D]] [--block N] [--tail SECONDS]\n"
        "                   [--played OUT.json]\n";

    /** The host's transport: playing from ppq 0 at a steady tempo. */
    struct Head final : juce::AudioPlayHead
    {
        double bpm = 124, rate = 48000;
        long sample = 0;
        juce::Optional<PositionInfo> getPosition() const override
        {
            PositionInfo info;
            info.setPpqPosition ((double) sample * bpm / (60.0 * rate));
            info.setBpm (bpm);
            info.setIsPlaying (true);
            return info;
        }
    };

    bool number (const std::string& text, double& value)
    {
        char* end = nullptr;
        value = std::strtod (text.c_str(), &end);
        return ! text.empty() && end == text.c_str() + text.size() && std::isfinite (value);
    }

    juce::var command (const char* type, std::initializer_list<std::pair<const char*, juce::var>> fields)
    {
        auto* object = new juce::DynamicObject();
        object->setProperty ("type", type);
        for (const auto& [key, value] : fields)
            object->setProperty (key, value);
        return juce::var (object);
    }

    /** A command as the UI sends it: parsed by the bridge, applied to the state. Its error or "". */
    std::string apply (DiceFxProcessor& p, const juce::var& c)
    {
        auto parsed = dfx::bridge::parseCommand (c);
        if (const auto* why = std::get_if<std::string> (&parsed))
            return *why;
        return p.state().apply (std::get<dfx::Command> (parsed)).value_or ("");
    }
}

int processCommand (const std::vector<std::string>& args, std::ostream& out, std::ostream& err)
{
    if (args.size() < 2)
    {
        err << kUsage;
        return 1;
    }
    const std::string inPath = args[0], outPath = args[1];
    std::string preset, mode, grid, group = "drums", playedPath;
    std::vector<std::string> sets;
    double bpm = 0, block = 512, tail = 0, seed = -1, density = 0.5;
    for (size_t i = 2; i < args.size(); i += 2)
    {
        const auto& flag = args[i];
        const bool hasValue = i + 1 < args.size();
        const std::string value = hasValue ? args[i + 1] : "";
        const auto needsNumber = [&] (double& into, double min)
        {
            if (! hasValue || ! number (value, into) || into < min)
            {
                err << flag << " needs a number of at least " << min << ", got \"" << value << "\"\n";
                return false;
            }
            return true;
        };
        bool ok = hasValue;
        if (flag == "--preset") preset = value;
        else if (flag == "--mode") mode = value;
        else if (flag == "--set") sets.push_back (value);
        else if (flag == "--grid") grid = value;
        else if (flag == "--group") group = value;
        else if (flag == "--played") playedPath = value;
        else if (flag == "--bpm") ok = needsNumber (bpm, 1);
        else if (flag == "--block") ok = needsNumber (block, 1);
        else if (flag == "--tail") ok = needsNumber (tail, 0);
        else if (flag == "--dice") ok = needsNumber (seed, 0);
        else if (flag == "--density") ok = needsNumber (density, 0);
        else
        {
            err << "unknown option " << flag << "\n" << kUsage;
            return 1;
        }
        if (! ok)
        {
            if (! hasValue)
                err << flag << " needs a value\n";
            return 1;
        }
    }
    if (bpm <= 0)
    {
        err << "--bpm is needed: the transport's tempo\n" << kUsage;
        return 1;
    }
    if (! mode.empty() && mode != "single" && mode != "step")
    {
        err << "--mode is single or step, not " << mode << "\n";
        return 1;
    }

    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader (formats.createReaderFor (juce::File (inPath)));
    if (reader == nullptr || reader->lengthInSamples <= 0)
    {
        err << "cannot read " << inPath << "\n";
        return 1;
    }
    const double rate = reader->sampleRate;
    const auto length = (long) reader->lengthInSamples;
    juce::AudioBuffer<float> input (2, (int) length);
    reader->read (&input, 0, (int) length, 0, true, true);   // a mono file plays on both sides

    auto processor = std::make_unique<DiceFxProcessor>();
    std::vector<juce::var> commands;
    if (! preset.empty())
        commands.push_back (command ("preset.load", { { "name", juce::String (preset) } }));
    if (! mode.empty())
        commands.push_back (command ("param.set", { { "id", "mode" }, { "value", mode == "step" ? 1 : 0 } }));
    if (! grid.empty())
    {
        const auto parsed = juce::JSON::parse (juce::String (grid));
        if (! parsed.isObject())
        {
            err << "--grid is not a JSON object: " << grid << "\n";
            return 1;
        }
        commands.push_back (command ("step.setGrid", { { "grid", parsed } }));
    }
    if (seed >= 0)
        commands.push_back (command ("step.dice", { { "seed", seed }, { "density", density }, { "group", juce::String (group) } }));
    for (const auto& set : sets)
    {
        const auto eq = set.find ('=');
        double value = 0;
        if (eq == std::string::npos || ! number (set.substr (eq + 1), value))
        {
            err << "--set takes id=value, got " << set << "\n";
            return 1;
        }
        commands.push_back (command ("param.set", { { "id", juce::String (set.substr (0, eq)) }, { "value", value } }));
    }
    for (const auto& c : commands)
        if (const auto why = apply (*processor, c); ! why.empty())
        {
            err << why << "\n";
            return 1;
        }

    // As a host plays it: prepared, its latency taken out, the tail after the input.
    const int blockSize = (int) block;
    Head head;
    head.bpm = bpm;
    head.rate = rate;
    processor->setRateAndBufferSizeDetails (rate, blockSize);
    processor->prepareToPlay (rate, blockSize);
    processor->setPlayHead (&head);
    const int latency = processor->getLatencySamples();
    const long outLength = length + (long) std::lround (tail * rate);
    const long total = outLength + latency;
    juce::AudioBuffer<float> output (2, (int) outLength), buffer (2, blockSize);
    juce::MidiBuffer midi;
    for (long at = 0; at < total; at += blockSize)
    {
        const int n = (int) std::min<long> (blockSize, total - at);
        buffer.setSize (2, n, false, false, true);
        buffer.clear();
        for (int c = 0; c < 2; ++c)
            if (at < length)
                buffer.copyFrom (c, 0, input, c, (int) at, (int) std::min<long> (n, length - at));
        head.sample = at;
        processor->processBlock (buffer, midi);
        for (int i = 0; i < n; ++i)
            if (const long t = at + i - latency; t >= 0 && t < outLength)
                for (int c = 0; c < 2; ++c)
                    output.setSample (c, (int) t, buffer.getSample (c, i));
    }
    processor->releaseResources();

    juce::File outFile (outPath);
    outFile.deleteFile();
    std::unique_ptr<juce::OutputStream> stream = outFile.createOutputStream();
    std::unique_ptr<juce::AudioFormatWriter> writer;
    if (stream != nullptr)
        writer = juce::WavAudioFormat().createWriterFor (stream, juce::AudioFormatWriterOptions {}
                                                                     .withSampleRate (rate)
                                                                     .withNumChannels (2)
                                                                     .withBitsPerSample (32)
                                                                     .withSampleFormat (juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
    if (writer == nullptr || ! writer->writeFromAudioSampleBuffer (output, 0, output.getNumSamples()))
    {
        err << "cannot write " << outPath << "\n";
        return 1;
    }
    const auto view = processor->state().view();
    if (! playedPath.empty())
    {
        // What played, for whoever checks the file: the grid the dice dealt lives only in the engine.
        auto* played = new juce::DynamicObject();
        played->setProperty ("bpm", bpm);
        played->setProperty ("sampleRate", rate);
        played->setProperty ("block", blockSize);
        played->setProperty ("latency", latency);
        played->setProperty ("inputSamples", (juce::int64) length);
        played->setProperty ("outputSamples", (juce::int64) outLength);
        played->setProperty ("state", dfx::bridge::toVar (view));
        juce::File file (playedPath);
        file.deleteFile();
        juce::FileOutputStream json (file);
        if (! json.openedOk() || ! json.writeText (juce::JSON::toString (juce::var (played)) + "\n", false, false, "\n"))
        {
            err << "cannot write " << playedPath << "\n";
            return 1;
        }
    }
    out << JucePlugin_Name ": " << inPath << " -> " << outPath << ", " << outLength << " samples at " << rate << " Hz, "
        << (view.mode == dfx::Mode::step ? "STEP" : "SINGLE") << ", preset " << view.preset << (view.presetModified ? " (modified)" : "") << ", " << bpm
        << " BPM, blocks of " << blockSize << ", latency " << latency << " samples taken out\n";
    return 0;
}

} // namespace dfxtest
