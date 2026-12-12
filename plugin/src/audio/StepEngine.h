#pragma once

// STEP applies tempo-synchronized effects to incoming audio (shared/contract.ts § STEP).
// Repeat, reverse and tape read a capture buffer at or before the current sample.
// Filter, crush, gate, echo and reverb process the result.
// The engine runs on the plugin's
// delayed timeline (Engine.h): sample d of the capture plays with the ppq the host gave it.
// prepare() allocates; nothing else does.

#include "../domain/StepFx.h"
#include "Capture.h"
#include "Dsp.h"

#include <juce_audio_basics/juce_audio_basics.h>

#include <array>
#include <cstdint>
#include <vector>

namespace dfx
{

/** The grid as the audio reads it, once a chunk: a row's mask is 0 while the row is off. */
struct StepControls
{
    int steps = 16;
    double stepBeats = 0.25;
    std::array<std::uint32_t, kStepKinds> mask {};
    std::array<float, kStepKinds> amount {};
    std::array<int, kStepKinds> option {};
    friend bool operator== (const StepControls&, const StepControls&) = default;
};

/** One sample's transport on the delayed timeline. */
struct StepMoment
{
    double ppq = 0, beatsPerSample = 0;
    bool playing = false;
};

class StepEngine
{
public:
    /** Allocates the echo's buffer; the amounts snap to `controls`. Not on the audio thread. */
    void prepare (double sampleRate, const StepControls& controls);
    /** Silence: the echo, the reverb and every filter empty, the input as it arrives. */
    void reset();
    void setControls (const StepControls& controls);

    /** Samples first .. first + n - 1 of the capture (n <= 32), with their moments: writes what plays. */
    void process (const Capture& capture, std::int64_t first, const StepMoment* moments, float* outL, float* outR, int n);

    static constexpr int kMaxChunk = 32;

private:
    /** Where the output reads, by one formula, from sample s0 of the capture (i = d - s0). */
    struct Law
    {
        int kind = -1;             // -1: as it arrives; else repeat, reverse or tape
        bool start = false;        // tape START
        std::int64_t s0 = 0, runStep = 0;
        double n = 1;              // the run's length in samples from s0
        double ppq0 = 0;           // the ppq at s0
        double sliceBeats = 0.125; // repeat: SLICE, and which slice of the run this is
        std::int64_t sliceIndex = 0, offset = 0;   // ... and where it started, from s0
        double read (std::int64_t d) const;
        bool same (const Law& o) const
        {
            return kind == o.kind && (kind < 0 || (s0 == o.s0 && sliceIndex == o.sliceIndex));
        }
    };

    /** The run a step of the pattern belongs to: its kind, its first step and the step after its last. */
    struct Run
    {
        std::int64_t step = INT64_MIN;
        int kind = -1;
        std::int64_t first = 0, end = 0;
    };

    void place (std::int64_t d, const StepMoment& m);
    const Run& runAt (std::int64_t step);
    float envelope (int kind, std::int64_t step, double samplesLeft) const;
    void echoOut (float inL, float inR, float& l, float& r);

    double sampleRate = 48000, xfade = 144;
    StepControls controls;
    std::array<int, 32> mover {};   // the position kind on each step of the pattern, or -1
    bool moves = false, any = false;
    Run run;

    Law law, previous;
    double nextPpq = 0;           // expected position of the next delayed sample
    double since = 1e9;            // samples since the law changed

    std::array<float, kStepKinds> env {};
    std::array<dsp::Smoothed, kStepKinds> amount;

    dsp::TptSvf svf[2];
    float filterG = 0, filterAmount = -1;
    int filterOption = -1;
    dsp::Crusher crusher[2];

    std::array<std::vector<float>, 2> echoBuffer;
    dsp::DelayTap echoTap;
    int echoLength = 0, echoWrite = 0, echoDelay = 0;
    float echoLow[2] {}, damp = 0.5f;

    juce::Reverb reverb;
};

} // namespace dfx
