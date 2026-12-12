#pragma once

// The real DiceFxProcessor, run offline as a host runs it: a transport sample by sample, blocks of
// any size, parameters through the APVTS as automation sets them. Plus the signals the tests feed
// it and the measures they take of what it plays.

#include "../src/plugin/PluginProcessor.h"

#include <cmath>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace dfxtest
{

inline constexpr double kPi = 3.14159265358979323846;

struct Stereo
{
    std::vector<float> l, r;
    Stereo() = default;
    explicit Stereo (size_t n) : l (n, 0.0f), r (n, 0.0f) {}
    size_t size() const { return l.size(); }
};

/** The host's transport: from sample `from` on, `ppq` there and `bpm`, playing or not. */
struct Timeline
{
    struct Part
    {
        long from;
        double ppq, bpm;
        bool playing;
    };
    double rate = 48000;
    std::vector<Part> parts { { 0, 0.0, 124.0, true } };

    static Timeline at (double bpm, double rate = 48000, bool playing = true) { Timeline t; t.rate = rate; t.parts = { { 0, 0.0, bpm, playing } }; return t; }
    /** From sample `from`, the tempo changes and the position carries on. */
    Timeline& tempo (long from, double bpm);
    /** From sample `from`, the position is `ppq` (a loop jump or a locate). */
    Timeline& jump (long from, double ppq);
    Timeline& stop (long from);

    const Part& partAt (long i) const;
    double ppq (long i) const;
    double bpm (long i) const { return partAt (i).bpm; }
    bool playing (long i) const { return partAt (i).playing; }
};

/** The AudioPlayHead a host gives: the timeline at the block's first sample. */
struct PlayHead final : juce::AudioPlayHead
{
    const Timeline* timeline = nullptr;
    long sample = 0;
    bool reportsPlaying = true;   // false for a host that only advances ppq
    juce::Optional<PositionInfo> getPosition() const override;
};

/** A fresh processor, parameters set before prepareToPlay so its smoothers start on them. */
struct Plugin
{
    explicit Plugin (const juce::File& catalog = {}) : processor (std::make_unique<DiceFxProcessor> (catalog)) {}
    std::unique_ptr<DiceFxProcessor> processor;
    std::unique_ptr<PlayHead> head = std::make_unique<PlayHead>();

    DiceFxProcessor& operator*() { return *processor; }
    DiceFxProcessor* operator->() { return processor.get(); }

    /** A host parameter in its spec's units, as automation sets it. An unknown id fails the test. */
    Plugin& set (const std::string& id, double value);
    /** The value the audio thread reads for it; an unknown id fails the test and reads NaN. */
    float raw (const std::string& id);
    /** step.setGrid: the steps of each row ("gate" -> mask), the rate and the step count. */
    Plugin& grid (const dfx::StepFx& fx);
    Plugin& prepare (double rate = 48000, int block = 512);
    int latency() const { return processor->getLatencySamples(); }

    /** Plays `in` through the processor in blocks of `block` samples along `timeline`;
        `beforeBlock` (the block's first sample) can move a parameter between two blocks. */
    Stereo play (const Stereo& in, int block, const Timeline& timeline, const std::function<void (long)>& beforeBlock = {});
    /** The same, with the host giving no playhead: the internal clock runs. */
    Stereo playWithoutHost (const Stereo& in, int block);
};

// ---------------------------------------------------------------------------------------------
// Signals, all synthesized.

Stereo silence (size_t n);
Stereo sine (size_t n, double hz, double amplitude, double rate = 48000);
/** White noise, the same for a seed; independent on each side unless `mono`. */
Stereo noise (size_t n, double amplitude, std::uint32_t seed = 1, bool mono = false);
/** A ramp: sample i is i / 2^17, exact in a float, so what plays says where it was read. */
Stereo ramp (size_t n);
inline double where (float value) { return (double) value * 131072.0; }
/** Tone bursts: a `hz` sine starting every `everySeconds` at full level, decaying with `tau` seconds. */
Stereo bursts (size_t n, double hz, double everySeconds, double tau, double rate = 48000);
/** A click (one sample at `amplitude`) every `everyBeats` at `bpm`, from ppq 0. */
Stereo clicks (size_t n, double bpm, double everyBeats, double amplitude = 1, double rate = 48000);
/** a + b, sample by sample. */
Stereo plus (const Stereo& a, const Stereo& b);

// ---------------------------------------------------------------------------------------------
// Measures.

/** The largest |a[i + shift] - b[i]| over i in [from, to), both sides, in dBFS (-400 when equal). */
double maxDiffDb (const Stereo& a, const Stereo& b, long shift, long from, long to);
/** RMS of one side over [from, to), in dBFS. */
double rmsDb (const std::vector<float>& x, long from, long to);
/** The largest sample-to-sample move over [from, to), both sides. */
double largestJump (const Stereo& x, long from, long to);
/** Power spectrum of one side over [from, from + 2^order) with a Hann window, bin by bin. */
std::vector<double> powerSpectrum (const std::vector<float>& x, long from, int order);
/** The energy of the bins in [loHz, hiHz) of a power spectrum, in dB. */
double bandDb (const std::vector<double>& power, double rate, double loHz, double hiHz);
/** The frequency of the strongest bin, refined between its neighbours (Hann, log-parabolic). */
double peakHz (const std::vector<double>& power, double rate);
inline double db (double power) { return power > 0 ? 10.0 * std::log10 (power) : -400.0; }

} // namespace dfxtest
