// DiceFxTests --process (Cli.h): a file through the real processor, the way phase 4 prints the
// demos. INIT gives the input back to the sample, every option lands, the output is the
// processor's own sound, --played says what played, and a bad argument says why.

#include "Audio.h"
#include "Cli.h"
#include "Test.h"

#include "../src/bridge/Contract.h"

#include <juce_audio_formats/juce_audio_formats.h>

#include <sstream>

using namespace dfxtest;

namespace
{
    struct TempDir
    {
        juce::File dir = juce::File (DICEFX_SOURCE_DIR).getSiblingFile (".tmp").getNonexistentChildFile ("DiceFxTests-cli", "");
        TempDir() { dir.createDirectory(); }
        ~TempDir() { dir.deleteRecursively(); }
        std::string path (const char* name) const { return dir.getChildFile (name).getFullPathName().toStdString(); }
    };

    void writeWav (const std::string& path, const Stereo& s, double rate)
    {
        std::unique_ptr<juce::OutputStream> stream = juce::File (path).createOutputStream();
        const auto writer = juce::WavAudioFormat().createWriterFor (stream, juce::AudioFormatWriterOptions {}
                                                                               .withSampleRate (rate)
                                                                               .withNumChannels (2)
                                                                               .withBitsPerSample (32)
                                                                               .withSampleFormat (juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        const float* channels[] { s.l.data(), s.r.data() };
        CHECK (writer != nullptr);
        if (writer != nullptr)
            writer->writeFromFloatArrays (channels, 2, (int) s.size());
    }

    Stereo readWav (const std::string& path, double* rate = nullptr)
    {
        juce::AudioFormatManager formats;
        formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader (formats.createReaderFor (juce::File (path)));
        if (reader == nullptr)
            return {};
        if (rate != nullptr)
            *rate = reader->sampleRate;
        juce::AudioBuffer<float> buffer ((int) reader->numChannels, (int) reader->lengthInSamples);
        reader->read (&buffer, 0, (int) reader->lengthInSamples, 0, true, true);
        Stereo s ((size_t) reader->lengthInSamples);
        std::copy_n (buffer.getReadPointer (0), s.size(), s.l.begin());
        std::copy_n (buffer.getReadPointer (std::min (1, buffer.getNumChannels() - 1)), s.size(), s.r.begin());
        return s;
    }

    struct Ran
    {
        int code;
        std::string out, err;
    };
    Ran run (std::vector<std::string> args)
    {
        std::ostringstream out, err;
        const int code = processCommand (args, out, err);
        return { code, out.str(), err.str() };
    }

    Stereo input() { return plus (sine (48000, 220, 0.4), clicks (48000, 124, 0.5, 0.5)); }
}

TEST_CASE ("cli: --process with INIT gives the input back, sample for sample, the latency taken out, at the input's length and rate")
{
    TempDir tmp;
    const auto in = input();
    writeWav (tmp.path ("in.wav"), in, 44100);
    const auto ran = run ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--preset", "INIT", "--bpm", "124" });
    CHECK_EQ (ran.code, 0);
    double rate = 0;
    const auto out = readWav (tmp.path ("out.wav"), &rate);
    CHECK_EQ (rate, 44100.0);
    CHECK_EQ (out.size(), in.size());
    CHECK (maxDiffDb (out, in, 0, 0, (long) in.size()) < -120);
}

TEST_CASE ("cli: --process plays what the processor plays: --mode, --set and --block give the same file as a host would")
{
    TempDir tmp;
    const auto in = input();
    writeWav (tmp.path ("in.wav"), in, 48000);
    const auto ran = run ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--mode", "single", "--set", "drive.amount=0.8", "--set", "filter.amount=-0.4",
                            "--set", "pan.b=0.5", "--bpm", "128", "--block", "37" });
    CHECK_EQ (ran.code, 0);
    const auto out = readWav (tmp.path ("out.wav"));

    Plugin p;
    p.set ("drive.amount", 0.8).set ("filter.amount", -0.4).set ("pan.b", 0.5).prepare (48000, 37);
    Stereo padded (in.size() + (size_t) p.latency());
    std::copy (in.l.begin(), in.l.end(), padded.l.begin());
    std::copy (in.r.begin(), in.r.end(), padded.r.begin());
    const auto want = p.play (padded, 37, Timeline::at (128));
    CHECK_EQ (out.size(), in.size());
    CHECK (maxDiffDb (want, out, p.latency(), 0, (long) out.size()) < -140);
    CHECK (maxDiffDb (out, in, 0, 0, (long) in.size()) > -20);
}

TEST_CASE ("cli: --process STEP with --dice, --grid and --tail: the dealt grid plays, the tail rings past the input")
{
    TempDir tmp;
    const auto in = input();
    writeWav (tmp.path ("in.wav"), in, 48000);
    auto ran = run ({ tmp.path ("in.wav"), tmp.path ("dice.wav"), "--mode", "step", "--dice", "7", "--group", "drums", "--density", "0.8", "--bpm", "124" });
    CHECK_EQ (ran.code, 0);
    CHECK (maxDiffDb (readWav (tmp.path ("dice.wav")), in, 0, 0, (long) in.size()) > -20);

    ran = run ({ tmp.path ("in.wav"), tmp.path ("grid.wav"), "--mode", "step", "--grid", R"({"steps":16,"rate":"1/16","rows":{"verb":[3]}})",
                 "--set", "step.verb.amount=1", "--tail", "1.5", "--bpm", "124" });
    CHECK_EQ (ran.code, 0);
    const auto out = readWav (tmp.path ("grid.wav"));
    CHECK_EQ (out.size(), in.size() + 72000);
    CHECK (rmsDb (out.l, 48000 + 24000, 48000 + 48000) > -70);   // the verb's tail, a second past the input
}

TEST_CASE ("cli: --played writes what played: the engine state after the commands, the tempo, the rate, the block, the latency taken out and the lengths")
{
    TempDir tmp;
    const auto in = input();
    writeWav (tmp.path ("in.wav"), in, 44100);
    const std::string grid = R"({"steps":32,"rate":"1/16","rows":{}})";
    auto ran = run ({ tmp.path ("in.wav"), tmp.path ("step.wav"), "--mode", "step", "--grid", grid, "--dice", "7", "--group", "bass", "--density", "0.8",
                      "--set", "step.gate.amount=0.5", "--bpm", "127", "--block", "256", "--tail", "0.5", "--played", tmp.path ("step.json") });
    CHECK_EQ (ran.code, 0);
    const auto played = juce::JSON::parse (juce::File (tmp.path ("step.json")));
    CHECK ((double) played["bpm"] == 127.0);
    CHECK ((double) played["sampleRate"] == 44100.0);
    CHECK ((int) played["block"] == 256);
    CHECK ((int) played["inputSamples"] == (int) in.size());
    CHECK ((int) played["outputSamples"] == (int) in.size() + 22050);
    Plugin fresh;
    fresh.prepare (44100, 256);
    CHECK ((int) played["latency"] == fresh.latency());

    // The state is the processor's after the same commands, in EngineState's shape.
    Plugin want;
    want->state().apply (dfx::cmd::ParamSet { "mode", 1 });
    dfx::StepFx base;
    base.steps = 32;
    want->state().apply (dfx::cmd::StepSetGrid { base });
    want->state().apply (dfx::cmd::StepDice { 7, 0.8, "bass" });
    want->state().apply (dfx::cmd::ParamSet { "step.gate.amount", 0.5 });
    const auto expected = dfx::bridge::toVar (want->state().view());
    const auto state = played["state"];
    CHECK (state["mode"].toString() == "step");
    CHECK ((int) state["step"]["steps"] == 32);
    CHECK ((double) state["step"]["rows"]["gate"]["amount"] == 0.5);
    for (const char* part : { "mode", "single", "step", "global", "preset" })
        CHECK_EQ (juce::JSON::toString (state[part], true).toStdString(), juce::JSON::toString (expected[part], true).toStdString());

    // SINGLE: the preset, and what moved it.
    ran = run ({ tmp.path ("in.wav"), tmp.path ("single.wav"), "--preset", "WARM GLUE", "--set", "drive.amount=0.5", "--bpm", "124", "--played", tmp.path ("single.json") });
    CHECK_EQ (ran.code, 0);
    const auto single = juce::JSON::parse (juce::File (tmp.path ("single.json")))["state"];
    CHECK (single["mode"].toString() == "single");
    CHECK (single["preset"]["name"].toString() == "WARM GLUE");
    CHECK ((bool) single["preset"]["modified"]);
    CHECK ((double) single["single"]["drive"]["amount"] == 0.5);

    ran = run ({ tmp.path ("in.wav"), tmp.path ("x.wav"), "--bpm", "124", "--played", tmp.path ("no/such/dir/x.json") });
    CHECK_EQ (ran.code, 1);
    CHECK (ran.err.find ("cannot write") != std::string::npos);
}

TEST_CASE ("cli: --process says why it cannot: a missing file, an unknown parameter, preset or group, a bad mode or number")
{
    TempDir tmp;
    writeWav (tmp.path ("in.wav"), input(), 48000);
    const auto fails = [&] (std::vector<std::string> args, const char* says)
    {
        const auto ran = run (args);
        if (ran.code != 1 || ran.err.find (says) == std::string::npos)
            fail (__FILE__, __LINE__, "expected \"" + std::string (says) + "\", got " + std::to_string (ran.code) + ": " + ran.err);
    };
    fails ({ tmp.path ("none.wav"), tmp.path ("out.wav"), "--bpm", "124" }, "cannot read");
    fails ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--set", "drive.depth=1", "--bpm", "124" }, "Unknown parameter drive.depth");
    fails ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--preset", "NOPE", "--bpm", "124" }, "Unknown preset NOPE");
    fails ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--dice", "3", "--group", "strings", "--bpm", "124" }, "Unknown group strings");
    fails ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--mode", "both", "--bpm", "124" }, "--mode");
    fails ({ tmp.path ("in.wav"), tmp.path ("out.wav"), "--bpm", "fast" }, "--bpm");
    fails ({ tmp.path ("in.wav") }, "usage");
}
