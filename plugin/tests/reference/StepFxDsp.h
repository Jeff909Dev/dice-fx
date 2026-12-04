#pragma once

// STEP FX in audio (shared/contract.ts § STEP FX): the one code path the Voice plays and
// arrange::printLoop prints, so a lane and its files hold the same audio. Everything is a function
// of the lane's position k, in samples of its rendered loop from the lane's start, and of the
// state the processor carries from one sample to the next (filter, crusher, echo), which both
// sides run over the same samples in the same order. prepare() allocates; nothing else does.

#include "Dsp.h"

#include <array>
#include <cstdint>
#include <vector>

namespace reference::dsp
{

/** A lane's grid as the audio reads it. mask is a row's active steps (0 when the row is off),
    amount and option its controls, in STEP_FX_KINDS order. Plain values: the Voice copies it in
    each block. */
struct StepPattern
{
    enum Kind { repeat, reverse, tape, gate, filter, crush, echo, verb, kinds };

    int steps = 16;
    double stepBeats = 0.25;
    std::array<std::uint32_t, kinds> mask {};
    std::array<float, kinds> amount {};
    std::array<int, kinds> option {};

    bool any() const    { for (auto m : mask) if (m != 0) return true; return false; }
    /** Repeat, reverse or tape has a step: the lane reads somewhere else on it. */
    bool moves() const  { return (mask[repeat] | mask[reverse] | mask[tape]) != 0; }
    friend bool operator== (const StepPattern&, const StepPattern&) = default;
};

/** STEP_REPEAT_SLICE_BEATS, STEP_ECHO_TIME_BEATS and the echo's and the filter's constants. */
inline constexpr double kStepSliceBeats[3] { 0.25, 0.125, 0.0625 };
inline constexpr double kStepEchoBeats[3] { 0.25, 0.5, 0.75 };
inline constexpr float kStepEchoFeedback = 0.75f;   // at FEEDBACK 1
inline constexpr float kStepEchoWet = 0.8f;
inline constexpr double kStepEchoDampHz = 4000;
inline constexpr float kStepFilterK = 0.5f;         // 1/Q, Q 2
inline constexpr double kStepXfadeSeconds = 0.003;  // STEP_FX_XFADE_MS
/** The longest echo the buffer holds: a dotted 8th down to 22.5 BPM. */
inline constexpr double kStepEchoSeconds = 2.0;

class StepFx
{
public:
    /** Allocates the echo's buffer. Not on the audio thread. */
    void prepare (double rate)
    {
        sampleRate = rate;
        xfade = std::max (1.0, std::round (kStepXfadeSeconds * rate));
        echoLength = std::max (2, (int) std::ceil (kStepEchoSeconds * rate));
        for (auto& b : echoBuffer)
            b.assign ((size_t) echoLength, 0.0f);
        damp = (float) (1.0 - std::exp (-2.0 * kPi * kStepEchoDampHz / rate));
        reset();
    }

    /** Silence: the filter, crusher and echo empty. */
    void reset()
    {
        for (auto& b : echoBuffer)
            std::fill (b.begin(), b.end(), 0.0f);
        echoWrite = 0;
        echoLow[0] = echoLow[1] = 0;
        svf[0].reset();
        svf[1].reset();
        crusher[0] = crusher[1] = Crusher {};
        clock.step = -1;
        segment.valid = previous.valid = false;
    }

    /** The grid for the samples that follow: the pattern, the rendered loop's samples per beat and
        the lane's length in samples (the loop file's: round (laneBeats / loopBeats · loop samples)).
        Cheap when nothing changed. Audio thread. */
    void set (const StepPattern& p, double samplesPerBeat, double laneSamples)
    {
        if (p == pattern && samplesPerBeat == spb && laneSamples == clock.lane)
            return;
        pattern = p;
        spb = samplesPerBeat;
        clock.lane = std::max (1.0, laneSamples);
        clock.stepSamples = std::max (1e-9, p.stepBeats * samplesPerBeat);
        clock.steps = std::max (1, p.steps);
        clock.step = -1;
        segment.valid = previous.valid = false;

        const double a = p.amount[StepPattern::filter];
        const double fc = p.option[StepPattern::filter] == 1 ? 20.0 * std::pow (250.0, a) : 20000.0 * std::pow (0.01, a);
        filterG = (float) std::tan (kPi * std::min (fc, 0.45 * sampleRate) / sampleRate);
        const int t = std::clamp (p.option[StepPattern::echo], 0, 2);
        echoDelay = echoLength < 2 ? 1 : (int) std::clamp (std::round (kStepEchoBeats[t] * samplesPerBeat), 1.0, (double) echoLength - 1);
    }

    /** What the lane plays at k (0 <= k < lane): lane (i, l, r) gives lane sample i, i in 0..lane-1.
        Repeat, reverse and tape move where it reads; every jump crossfades. Audio thread. */
    template <typename Lane>
    void read (double k, const Lane& lane, float& l, float& r)
    {
        if (! pattern.moves())
        {
            at (k, lane, l, r);
            return;
        }
        if (! segment.valid || k < segment.start || k >= segment.end)
        {
            segment = segmentAt (k);
            previous.valid = false;
        }
        const double p = wrap (segment.map (k));
        at (p, lane, l, r);
        const double since = k - segment.start;
        if (since >= xfade)
            return;
        if (! previous.valid)
            previous = segmentAt (segment.start > 0 ? segment.start - 1 : clock.lane - 1);
        const double q = wrap (previous.map (segment.start > 0 ? k : k + clock.lane));
        if (q == p)
            return;
        float ql, qr;
        at (q, lane, ql, qr);
        const auto w = (float) ((since + 1.0) / (xfade + 1.0));
        l = w * l + (1.0f - w) * ql;
        r = w * r + (1.0f - w) * qr;
    }

    /** Filter, crush, gate and echo at k, on what the lane FX and the low cut made of the read.
        sendL/sendR: what the verb row sends into the shared reverb (0 off its steps). Audio thread. */
    void process (double k, float& l, float& r, float& sendL, float& sendR)
    {
        sendL = sendR = 0;
        if (! pattern.any())
        {
            echoOut (0, 0, l, r);
            return;
        }
        clock.locate (k);
        const double d = clock.to - k;
        const auto env = [&] (int kind) -> float
        {
            const auto m = pattern.mask[(size_t) kind];
            const bool now = (m >> clock.inPattern) & 1u, next = (m >> clock.nextInPattern) & 1u;
            if (now)
                return next ? 1.0f : (float) std::min (1.0, d / (xfade + 1.0));
            return next ? (float) std::max (0.0, 1.0 - d / (xfade + 1.0)) : 0.0f;
        };

        if (pattern.mask[StepPattern::filter] != 0)
        {
            const float e = env (StepPattern::filter);
            float low, high;
            svf[0].process (l, filterG, kStepFilterK, low, high);
            const float fl = pattern.option[StepPattern::filter] == 1 ? high : low;
            svf[1].process (r, filterG, kStepFilterK, low, high);
            const float fr = pattern.option[StepPattern::filter] == 1 ? high : low;
            l += e * (fl - l);
            r += e * (fr - r);
        }
        if (pattern.mask[StepPattern::crush] != 0)
        {
            const float e = env (StepPattern::crush), a = pattern.amount[StepPattern::crush];
            const float cl = crusher[0].process (l, a), cr = crusher[1].process (r, a);
            l += e * (cl - l);
            r += e * (cr - r);
        }
        const float preL = l, preR = r;
        if (pattern.mask[StepPattern::gate] != 0)
        {
            const float g = 1.0f - pattern.amount[StepPattern::gate] * env (StepPattern::gate);
            l *= g;
            r *= g;
        }
        const float e = pattern.mask[StepPattern::echo] != 0 ? env (StepPattern::echo) : 0.0f;
        echoOut (preL * e, preR * e, l, r);
        if (pattern.mask[StepPattern::verb] != 0)
        {
            const float v = pattern.amount[StepPattern::verb] * env (StepPattern::verb);
            sendL = preL * v;
            sendR = preR * v;
        }
    }

private:
    /** Where the steps fall: step g starts at round (g · stepSamples) and the lane cuts the last. */
    struct Clock
    {
        double stepSamples = 1, lane = 1;
        int steps = 16;
        long step = -1;            // the step located last
        double from = 0, to = 0;   // its samples
        int inPattern = 0, nextInPattern = 0;

        double edge (long g) const { return std::round ((double) g * stepSamples); }

        void locate (double k)
        {
            if (step >= 0 && k >= from && k < to)
                return;
            auto g = (long) std::floor (k / stepSamples);
            while (edge (g + 1) <= k)
                ++g;
            while (g > 0 && edge (g) > k)
                --g;
            step = g;
            from = edge (g);
            to = std::min (edge (g + 1), lane);
            inPattern = (int) (g % steps);
            nextInPattern = to >= lane ? 0 : (int) ((g + 1) % steps);
        }
    };

    /** A stretch of the lane that reads with one formula: where it starts and ends, and the map. */
    struct Segment
    {
        bool valid = false;
        int kind = -1;   // -1 plays the lane as it is; else repeat, reverse or tape
        bool start2 = false;
        double start = 0, end = 0, a = 0, b = 0, offset = 0;

        double map (double x) const
        {
            const double n = b - a, t = x - a;
            switch (kind)
            {
                case StepPattern::repeat:  return x - offset;
                case StepPattern::reverse: return a + b - 1.0 - x;
                case StepPattern::tape:    return start2 ? b - n / 2.0 + t * t / (2.0 * n) : a + t - t * t / (2.0 * n);
                default:                   return x;
            }
        }
    };

    /** The position kind on step s of the pattern, by precedence (tape, reverse, repeat), or -1. */
    int moverAt (int s) const
    {
        for (const int kind : { (int) StepPattern::tape, (int) StepPattern::reverse, (int) StepPattern::repeat })
            if ((pattern.mask[(size_t) kind] >> s) & 1u)
                return kind;
        return -1;
    }

    Segment segmentAt (double k)
    {
        clock.locate (k);
        const long g = clock.step, first = g - clock.inPattern, last = first + clock.steps;
        const int kind = moverAt (clock.inPattern);
        long f = g, e = g + 1;
        while (f > first && moverAt ((int) (f - 1 - first)) == kind)
            --f;
        while (e < last && clock.edge (e) < clock.lane && moverAt ((int) (e - first)) == kind)
            ++e;
        Segment s;
        s.valid = true;
        s.kind = kind;
        s.a = clock.edge (f);
        s.b = std::min (clock.edge (e), clock.lane);
        s.start = s.a;
        s.end = s.b;
        if (kind == StepPattern::repeat)
        {
            const double slice = std::max (1.0, std::round (kStepSliceBeats[std::clamp (pattern.option[StepPattern::repeat], 0, 2)] * spb));
            const double j = std::floor ((k - s.a) / slice);
            s.offset = j * slice;
            s.start = s.a + s.offset;
            s.end = std::min (s.start + slice, s.b);
        }
        s.start2 = kind == StepPattern::tape && pattern.option[StepPattern::tape] == 1;
        return s;
    }

    double wrap (double x) const
    {
        return x - clock.lane * std::floor (x / clock.lane);
    }

    /** Lane position p, between samples linearly as Voice::read reads (exact on a sample). */
    template <typename Lane>
    void at (double p, const Lane& lane, float& l, float& r) const
    {
        const auto i0 = (long) std::floor (p);
        const auto f = (float) (p - (double) i0);
        const auto n = (long) clock.lane;
        const long a = ((i0 % n) + n) % n, b = a + 1 == n ? 0 : a + 1;
        float l0, r0, l1, r1;
        lane (a, l0, r0);
        if (f == 0.0f)
        {
            l = l0;
            r = r0;
            return;
        }
        lane (b, l1, r1);
        l = l0 + f * (l1 - l0);
        r = r0 + f * (r1 - r0);
    }

    /** The echo's delay line: in goes in, its taps come out added to l and r. */
    void echoOut (float inL, float inR, float& l, float& r)
    {
        if (echoLength == 0)
            return;
        int readAt = echoWrite - echoDelay;
        if (readAt < 0)
            readAt += echoLength;
        const float fb = kStepEchoFeedback * pattern.amount[StepPattern::echo];
        float* bl = echoBuffer[0].data();
        float* br = echoBuffer[1].data();
        const float yl = bl[readAt], yr = br[readAt];
        echoLow[0] += damp * (yl - echoLow[0]);
        echoLow[1] += damp * (yr - echoLow[1]);
        bl[echoWrite] = inL + fb * echoLow[0];
        br[echoWrite] = inR + fb * echoLow[1];
        if (++echoWrite == echoLength)
            echoWrite = 0;
        l += kStepEchoWet * yl;
        r += kStepEchoWet * yr;
    }

    StepPattern pattern;
    double sampleRate = 44100, spb = 0, xfade = 132;
    Clock clock;
    Segment segment, previous;
    TptSvf svf[2];
    float filterG = 0;
    Crusher crusher[2];
    std::array<std::vector<float>, 2> echoBuffer;
    int echoLength = 0, echoWrite = 0, echoDelay = 1;
    float echoLow[2] {}, damp = 0.5f;
};

} // namespace reference::dsp
