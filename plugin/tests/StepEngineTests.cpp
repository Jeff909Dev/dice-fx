// STEP in audio (shared/contract.ts § STEP), through the real processor: each kind where the grid
// puts it at 124 and 128 BPM, the laws of repeat, reverse and tape on a capture of the input (tape
// START's no-lookahead law included, and nothing ever read ahead), the processing kinds against the
// reference DSP, no click at a step's edge, a stop or a jump, the tails, and the internal clock.

#include "Audio.h"
#include "Test.h"
#include "reference/ReferenceMix.h"
#include "reference/StepFxDsp.h"

#include <cstdio>

using namespace dfxtest;
using dfx::StepKind;

namespace
{
    constexpr double kRate = 48000;
    constexpr int kX = 144;   // STEP_FX_XFADE_MS at 48 kHz

    std::uint32_t stepsOf (std::initializer_list<int> list)
    {
        std::uint32_t m = 0;
        for (const int s : list)
            m |= 1u << s;
        return m;
    }

    /** A 16-step grid of 16ths with one row on `mask`. */
    dfx::StepFx gridOf (StepKind kind, std::uint32_t mask)
    {
        dfx::StepFx fx;
        fx.row (kind).steps = mask;
        return fx;
    }

    /** A processor in STEP with `fx` (its rows' steps) and these parameters, prepared at 48 kHz. */
    Plugin stepPlugin (const dfx::StepFx& fx, const std::map<std::string, double>& params = {}, int block = 512)
    {
        Plugin p;
        p.set ("mode", 1);
        for (const auto& [id, v] : params)
            p.set (id, v);
        p.grid (fx);
        p.prepare (kRate, block);
        return p;
    }

    /** The first sample at or past step `g` (from ppq 0) at `bpm`: where the grid puts its edge. */
    long edge (double g, double bpm)
    {
        const double beatsPerSample = bpm / (60.0 * kRate);
        return (long) std::ceil ((g * 0.25 - 1e-9) / beatsPerSample);
    }

    void report (const std::string& line) { std::printf ("    %s\n", line.c_str()); }

    /** Where the output read the ramp at input sample d (the output's sample d + latency). */
    double readAt (const Stereo& out, int latency, long d) { return where (out.l[(size_t) (d + latency)]); }
}

// ---------------------------------------------------------------------------------------------
// Where the output reads

TEST_CASE ("step: REPEAT plays its run's first slice over and over as it arrives, its slices following the transport")
{
    // Slice j starts where the transport crosses the j-th SLICE after the run's first sample and
    // plays the run's first samples again: sample d reads a + (d - its slice's first sample).
    for (const double bpm : { 124.0, 128.0 })
        for (const int option : { 0, 1, 2 })
        {
            auto p = stepPlugin (gridOf (StepKind::repeat, stepsOf ({ 4, 5, 6, 7 })), { { "step.repeat.option", option } });
            const auto in = ramp ((size_t) edge (16, bpm) + 6000);
            const auto out = p.play (in, 512, Timeline::at (bpm));
            const long a = edge (4, bpm), b = edge (8, bpm);
            const double beatsPerSample = bpm / (60.0 * kRate), sliceBeats = dfx::kRepeatSliceBeats[(size_t) option];
            const auto sliceOf = [&] (long d) { return (long) std::floor ((double) (d - a) * beatsPerSample / sliceBeats + 1e-9); };
            double worst = 0;
            int slices = 0;
            long sliceStart = a;
            for (long d = a; d < b; ++d)
            {
                if (sliceOf (d) != sliceOf (sliceStart))
                {
                    sliceStart = d;
                    ++slices;
                }
                if (d - sliceStart < kX + 1 && d > a)
                    continue;   // the crossfade from the slice before
                worst = std::max (worst, std::abs (readAt (out, p.latency(), d) - (double) (a + d - sliceStart)));
            }
            CHECK (worst < 0.05);
            CHECK_EQ (slices + 1, (int) std::lround (1.0 / sliceBeats));   // a beat's run: 4, 8 or 16 slices
            // Untouched before the run and after it.
            CHECK (maxDiffDb (out, in, p.latency(), 0, a) < -120);
            CHECK (maxDiffDb (out, in, p.latency(), b + kX + 1, edge (16, bpm)) < -120);
        }
}

TEST_CASE ("step: REVERSE plays backwards what came before its run: sample i reads -1 - i")
{
    for (const double bpm : { 124.0, 128.0 })
    {
        auto p = stepPlugin (gridOf (StepKind::reverse, stepsOf ({ 4, 5, 6, 7 })));
        const auto in = ramp ((size_t) edge (16, bpm));
        const auto out = p.play (in, 512, Timeline::at (bpm));
        const long a = edge (4, bpm), b = edge (8, bpm);
        // It starts where the input was, one sample back, the input carrying on under it for its
        // crossfade in; on the law after.
        double worst = 0;
        for (long d = a + kX + 1; d < b; ++d)
            worst = std::max (worst, std::abs (readAt (out, p.latency(), d) - (double) (a - 1 - (d - a))));
        CHECK (worst < 0.05);
        CHECK (std::abs (readAt (out, p.latency(), a) - (double) a) <= 1.0);
        // After it, a crossfade from the reverse carrying on to the input as it is.
        CHECK_NEAR (readAt (out, p.latency(), b + kX), (double) (b + kX), 0.05);
        CHECK (maxDiffDb (out, in, p.latency(), 0, a) < -120);
    }
}

TEST_CASE ("step: looping the second beat inside REVERSE keeps playing and starts a new read, even with only ppq")
{
    constexpr int block = 480;   // divides both a beat and the latency
    constexpr long beat = 24000, jump = 2 * beat, stop = 3 * beat;
    auto t = Timeline::at (120);
    t.jump (jump, 1.0).stop (stop);
    for (const bool reportsPlaying : { true, false })
    {
        auto p = stepPlugin (gridOf (StepKind::reverse, 0xffff), {}, block);
        p.head->reportsPlaying = reportsPlaying;
        const int latency = p.latency();
        bool playingAtJump = false;
        const auto out = p.play (ramp (stop + 9600), block, t, [&] (long at) {
            if (at == jump + latency + block)
                playingAtJump = p->state().transport.playing.load();
        });
        CHECK (playingAtJump);
        // The old head reads silence. Crossfade to the last sample before the landing,
        // then read backwards from there, still inside the very first block.
        CHECK_NEAR (readAt (out, latency, jump), (jump - 1.0) / (kX + 1), 0.05);
        CHECK_NEAR (readAt (out, latency, jump + kX), jump - 1 - kX, 0.05);
        CHECK_NEAR (readAt (out, latency, jump + block), jump - 1 - block, 0.05);
        CHECK (! p->state().transport.playing.load());
        const long released = stop + (reportsPlaying ? 0 : block) + kX;
        CHECK_NEAR (readAt (out, latency, released), (double) released, 0.05);
    }
}

TEST_CASE ("step: advancing negative ppq alone plays the last steps of the grid during count-in")
{
    auto p = stepPlugin (gridOf (StepKind::gate, 0xf000));
    p.head->reportsPlaying = false;
    auto t = Timeline::at (120);
    t.jump (0, -1.0);
    const auto out = p.play (ramp (16000), 512, t);
    CHECK (p->state().transport.playing.load());
    CHECK_NEAR (readAt (out, p.latency(), 1000), 0, 0.05);
}

TEST_CASE ("step: TAPE STOP slows what arrives from 1 to 0 (i - i^2/2n); START spins up from a stop, i^2/2n, reading only the past")
{
    for (const double bpm : { 124.0, 128.0 })
        for (const int mode : { 0, 1 })
        {
            auto p = stepPlugin (gridOf (StepKind::tape, stepsOf ({ 8, 9, 10, 11, 12, 13, 14, 15 })), { { "step.tape.option", mode } });
            const auto in = ramp ((size_t) edge (20, bpm));
            const auto out = p.play (in, 512, Timeline::at (bpm));
            const long a = edge (8, bpm), b = edge (16, bpm);
            // n: the run's length in samples from its first sample's place (ppq) to its end.
            const double beatsPerSample = bpm / (60.0 * kRate);
            const double n = (4.0 - (double) a * beatsPerSample) / beatsPerSample;
            // On the law from the end of its crossfade in (the input carrying on under it); never ahead.
            double worst = 0, ahead = -1e9;
            for (long d = a; d < b; ++d)
            {
                const double i = (double) (d - a);
                const double want = mode == 0 ? (double) a + i - i * i / (2.0 * n) : (double) a + i * i / (2.0 * n);
                const double got = readAt (out, p.latency(), d);
                if (d >= a + kX + 1)
                    worst = std::max (worst, std::abs (got - want));
                ahead = std::max (ahead, got - (double) d);
            }
            report (std::string (mode == 0 ? "STOP" : "START") + " at " + std::to_string ((int) bpm) + " BPM: worst " + std::to_string (worst)
                    + " samples from the law, the furthest ahead of the input " + std::to_string (ahead));
            CHECK (worst < 0.05);
            CHECK (ahead < 0.02);   // the ramp's float precision at these indices
            if (mode == 1)
            {
                // It starts on the input with no jump, and ends half a run behind it.
                CHECK_NEAR (readAt (out, p.latency(), a), (double) a, 0.05);
                CHECK_NEAR (readAt (out, p.latency(), b - 1), (double) (b - 1) - n / 2.0, 1.0);
            }
        }
}

TEST_CASE ("step: no read is ever ahead of the input, in any kind, option or run, at 124 and 128 BPM")
{
    for (const double bpm : { 124.0, 128.0 })
        for (const auto kind : { StepKind::repeat, StepKind::reverse, StepKind::tape })
            for (int option = 0; option < 3; ++option)
            {
                if (option > 0 && kind == StepKind::reverse)
                    break;
                if (option > 1 && kind == StepKind::tape)
                    break;
                const auto id = std::string ("step.") + dfx::kStepSpecs[(size_t) kind].id + ".option";
                auto p = stepPlugin (gridOf (kind, stepsOf ({ 0, 1, 3, 4, 5, 9, 10, 11, 12, 13, 14, 15 })),
                                     kind == StepKind::reverse ? std::map<std::string, double> {} : std::map<std::string, double> { { id, option } });
                const auto in = ramp ((size_t) edge (32, bpm));
                const auto out = p.play (in, 512, Timeline::at (bpm));
                double ahead = -1e9;
                for (long d = 0; d < edge (32, bpm) - p.latency(); ++d)
                    ahead = std::max (ahead, readAt (out, p.latency(), d) - (double) d);
                // A float holds the ramp to half its last bit: 0.02 of a sample at these indices.
                if (ahead > 0.02)
                    fail (__FILE__, __LINE__, std::string (dfx::kStepSpecs[(size_t) kind].id) + " reads " + std::to_string (ahead) + " samples ahead");
            }
}

// ---------------------------------------------------------------------------------------------
// Processing rows against the reference DSP

TEST_CASE ("step: FILTER, CRUSH, GATE, ECHO and VERB match the reference DSP sample for sample (120 BPM, a 16th of 6000 samples)")
{
    const auto mask = stepsOf ({ 3, 7, 8, 9, 15 });
    const auto in = plus (sine (96000 * 2 + 5760, 220, 0.4), noise (96000 * 2 + 5760, 0.1, 9));
    struct Kind
    {
        StepKind kind;
        reference::dsp::StepPattern::Kind theirs;
        int options;
    };
    for (const auto& k : { Kind { StepKind::filter, reference::dsp::StepPattern::filter, 2 }, Kind { StepKind::crush, reference::dsp::StepPattern::crush, 1 },
                           Kind { StepKind::gate, reference::dsp::StepPattern::gate, 1 }, Kind { StepKind::echo, reference::dsp::StepPattern::echo, 3 },
                           Kind { StepKind::verb, reference::dsp::StepPattern::verb, 1 } })
        for (int option = 0; option < k.options; ++option)
        {
            const std::string id = std::string ("step.") + dfx::kStepSpecs[(size_t) k.kind].id;
            std::map<std::string, double> params { { id + ".amount", 0.7 } };
            if (k.options > 1)
                params[id + ".option"] = option;
            auto p = stepPlugin (gridOf (k.kind, mask), params);
            const auto out = p.play (in, 512, Timeline::at (120));

            reference::dsp::StepFx theirs;
            theirs.prepare (kRate);
            reference::dsp::StepPattern pattern;
            pattern.mask[(size_t) k.theirs] = mask;
            pattern.amount[(size_t) k.theirs] = p.raw (id + ".amount");
            pattern.option[(size_t) k.theirs] = option;
            theirs.set (pattern, 24000, 96000);
            juce::dsp::Reverb reverb;
            reference::prepareReverb (reverb, kRate, 512);
            // STEP hears the latency's silence first, then the input from ppq 0.
            Stereo want (in.size()), send (in.size());
            for (long t = 0; t < (long) in.size(); ++t)
            {
                const long j = t - p.latency();
                float l = j < 0 ? 0.0f : in.l[(size_t) j], r = j < 0 ? 0.0f : in.r[(size_t) j], sl, sr;
                theirs.process (j < 0 ? (double) t : (double) (j % 96000), l, r, sl, sr);
                want.l[(size_t) t] = l;
                want.r[(size_t) t] = r;
                send.l[(size_t) t] = sl;
                send.r[(size_t) t] = sr;
            }
            for (long at = 0; at < (long) in.size(); at += 512)
                reference::reverbReturn (reverb, send.l.data() + at, send.r.data() + at, (int) std::min<long> (512, (long) in.size() - at));
            for (size_t t = 0; t < in.size(); ++t)
            {
                want.l[t] += send.l[t];
                want.r[t] += send.r[t];
            }
            const double diff = maxDiffDb (out, want, 0, 0, (long) in.size());
            report (std::string (dfx::kStepSpecs[(size_t) k.kind].id) + " option " + std::to_string (option) + ": " + std::to_string (diff)
                    + " dBFS from reference");
            CHECK (diff < -90);
        }
}

TEST_CASE ("step: each kind plays where the grid says at 124 and 128 BPM, on a click track and on a sine, and nowhere else")
{
    for (const double bpm : { 124.0, 128.0 })
        for (const bool clickTrack : { true, false })
            for (int kind = 0; kind < dfx::kStepKinds; ++kind)
            {
                const auto k = (StepKind) kind;
                auto p = stepPlugin (gridOf (k, stepsOf ({ 4, 5, 6, 7 })));
                const size_t n = (size_t) edge (16, bpm) + 5760;
                const auto in = clickTrack ? clicks (n, bpm, 0.125, 0.8) : sine (n, 330, 0.5);
                const auto out = p.play (in, 512, Timeline::at (bpm));
                const long a = edge (4, bpm), b = edge (8, bpm), l = p.latency();
                const bool tails = k == StepKind::echo || k == StepKind::verb;
                // Untouched before the run's crossfade, and after it unless the kind rings on.
                const double before = maxDiffDb (out, in, l, 0, a - kX - 2);
                const double after = tails ? -400 : maxDiffDb (out, in, l, b + kX + 2, edge (16, bpm));
                // Changed inside it.
                const double inside = maxDiffDb (out, in, l, a + kX, b - kX);
                if (! (before < -120 && after < -120 && inside > -60))
                    fail (__FILE__, __LINE__, std::string (dfx::kStepSpecs[(size_t) kind].id) + " at " + std::to_string ((int) bpm) + " BPM on "
                                                  + (clickTrack ? "clicks" : "a sine") + ": before " + std::to_string (before) + ", inside "
                                                  + std::to_string (inside) + ", after " + std::to_string (after) + " dBFS from the input");
            }
}

TEST_CASE ("step: GATE is silent from its step's edge, and the step after it keeps its attack")
{
    auto p = stepPlugin (gridOf (StepKind::gate, stepsOf ({ 4, 5, 6, 7 })));
    Stereo in (96000 + 5760);
    std::fill (in.l.begin(), in.l.end(), 0.5f);
    std::fill (in.r.begin(), in.r.end(), 0.5f);
    const auto out = p.play (in, 512, Timeline::at (120));
    const long a = 4 * 6000, b = 8 * 6000, l = p.latency();
    int zeros = 0;
    for (long d = a; d < b - kX; ++d)
        zeros += out.l[(size_t) (d + l)] == 0.0f;
    CHECK_EQ (zeros, (int) (b - kX - a));
    CHECK_EQ (out.l[(size_t) (b + l)], 0.5f);
    CHECK_EQ (out.l[(size_t) (a - kX - 1 + l)], 0.5f);
}

// ---------------------------------------------------------------------------------------------
// Nothing clicks

namespace
{
    /** The largest move at a step's edge (within kX + 2 of it; anywhere in a REPEAT run, whose
        slices are edges too) and elsewhere, of a 220 Hz sine at -6 dBFS through STEP. */
    std::pair<double, double> edgeJumps (const Stereo& out, int latency, double bpm, long from, long to, bool everywhere)
    {
        const double stepSamples = 0.25 * 60.0 / bpm * kRate;
        double inside = 0.0144, edges = 0;
        for (long d = std::max (1L, from); d < to; ++d)
        {
            const double inStep = std::fmod ((double) d, stepSamples);
            const double jump = std::abs (out.l[(size_t) (d + latency)] - out.l[(size_t) (d + latency - 1)]);
            if (everywhere || inStep < kX + 2 || stepSamples - inStep < kX + 2)
                edges = std::max (edges, jump);
            else
                inside = std::max (inside, jump);
        }
        return { edges, inside };
    }
}

TEST_CASE ("step: no step edge clicks: at every edge of runs and single steps, the bar's wrap included, no kind jumps more than it does elsewhere")
{
    // At an edge each kind may add a crossfade's 1/145 of a jump to the
    // largest move it makes away from the edges; an edge cut without the crossfade jumps up to 1.
    const auto mask = stepsOf ({ 3, 7, 8, 9, 15 });
    for (const double bpm : { 124.0, 128.0 })
        for (int kind = 0; kind < dfx::kStepKinds; ++kind)
        {
            const int options = dfx::kStepSpecs[(size_t) kind].options > 0 ? dfx::kStepSpecs[(size_t) kind].options : 1;
            for (int option = 0; option < options; ++option)
            {
                const std::string id = std::string ("step.") + dfx::kStepSpecs[(size_t) kind].id;
                std::map<std::string, double> params;
                if (dfx::kStepSpecs[(size_t) kind].hasAmount)
                    params[id + ".amount"] = 0.8;
                if (dfx::kStepSpecs[(size_t) kind].options > 0)
                    params[id + ".option"] = option;
                auto p = stepPlugin (gridOf ((StepKind) kind, mask), params);
                const size_t n = (size_t) edge (32, bpm) + 5760;
                const auto out = p.play (sine (n, 220, 0.5), 512, Timeline::at (bpm));
                const auto [edges, inside] = edgeJumps (out, p.latency(), bpm, 0, edge (32, bpm), kind == (int) StepKind::repeat);
                report (std::string (dfx::kStepSpecs[(size_t) kind].id) + " option " + std::to_string (option) + " at " + std::to_string ((int) bpm)
                        + " BPM: largest jump at an edge " + std::to_string (edges) + ", elsewhere " + std::to_string (inside));
                if (edges > inside + 1.0 / 145.0 + 1e-4)
                    fail (__FILE__, __LINE__, std::string (dfx::kStepSpecs[(size_t) kind].id) + " jumps " + std::to_string (edges) + " at an edge");
            }
        }
}

TEST_CASE ("step: a stop, a loop jump into a run and a tempo change never click; stopped, the input passes")
{
    dfx::StepFx fx;
    fx.row (StepKind::reverse).steps = stepsOf ({ 2, 3 });
    fx.row (StepKind::tape).steps = stepsOf ({ 6, 7 });
    fx.row (StepKind::repeat).steps = stepsOf ({ 10, 11, 12 });
    fx.row (StepKind::gate).steps = stepsOf ({ 4, 5, 14 });
    fx.row (StepKind::filter).steps = stepsOf ({ 0, 1, 2, 9 });
    auto p = stepPlugin (fx);
    const long n = 48000 * 8;
    const auto in = sine ((size_t) n, 220, 0.5);
    // A jump back into the middle of the reverse run, a tempo change, a stop in the repeat run,
    // each on a block's edge, where a host's playhead says it.
    const long jumpAt = 196 * 512, tempoAt = 391 * 512, stopped = 471 * 512;
    Timeline t = Timeline::at (124);
    t.jump (jumpAt, 4.0 + 0.6).tempo (tempoAt, 128).stop (stopped);
    const auto out = p.play (in, 512, t);
    const long l = p.latency();
    const auto [edges, inside] = edgeJumps (out, (int) l, 124, l, n - l, true);
    report ("jumps: largest " + std::to_string (edges) + " where a sine at -6 dBFS moves 0.0144");
    CHECK (edges < 0.0144 + 1.0 / 145.0 + 1e-4);
    // Stopped: the input as it is, once the crossfade is over.
    CHECK (maxDiffDb (out, in, l, stopped + kX + 2, n - l) < -120);
}

TEST_CASE ("step: changing ECHO TIME from 1/8 to 3/16 at a 100 Hz crest moves no faster than the steady signal")
{
    constexpr int block = 120;
    constexpr long change = 24000 + block;   // 50 cycles and a quarter at 48 kHz
    auto p = stepPlugin (gridOf (StepKind::echo, 0xffff), { { "step.echo.amount", 0 }, { "step.echo.option", 1 } }, block);
    const auto out = p.play (sine (48000, 100, 0.5), block, Timeline::at (120), [&] (long at) {
        if (at == change)
            p.set ("step.echo.option", 2);
    });
    const long crest = change + p.latency();
    // At 120 BPM the taps differ by 12.5 cycles. The return adds 0.4 before and subtracts it after.
    CHECK_NEAR (out.l[(size_t) crest - 480], 0.9, 1e-5);
    CHECK_NEAR (out.l[(size_t) crest + 480], 0.9 - 0.8 * 481 / 961, 1e-5);
    CHECK_NEAR (out.l[(size_t) crest + 960], 0.1, 1e-5);
    const double steady = largestJump (out, crest - 4800, crest - 480);
    const double moving = largestJump (out, crest - 480, crest + 1440);
    report ("ECHO TIME: largest jump " + std::to_string (moving) + ", steady " + std::to_string (steady));
    CHECK (moving <= steady);
}

TEST_CASE ("step: ECHO and VERB ring on after their step")
{
    const auto click = [] (size_t n) { Stereo s (n); s.l[12 * 6000 + 100] = s.r[12 * 6000 + 100] = 1.0f; return s; };
    const long end = 13 * 6000;
    {
        auto p = stepPlugin (gridOf (StepKind::echo, stepsOf ({ 12 })), { { "step.echo.amount", 0.6 }, { "step.echo.option", 0 } });
        const auto out = p.play (click (96000 + 5760 + 48000), 512, Timeline::at (120));
        const long l = p.latency();
        CHECK_NEAR (out.l[(size_t) (end + 100 + l)], reference::dsp::kStepEchoWet, 1e-6);   // the first repeat, a 16th later
        double before = 0;
        for (int j = 0; j < 3; ++j)
        {
            const double level = rmsDb (out.l, end + j * 6000 + l, end + (j + 1) * 6000 + l);
            CHECK (level > -80);
            CHECK (j == 0 || level < before);
            before = level;
        }
    }
    {
        auto p = stepPlugin (gridOf (StepKind::verb, stepsOf ({ 12 })), { { "step.verb.amount", 0.6 } });
        const auto out = p.play (click (96000 + 5760 + 48000), 512, Timeline::at (120));
        const long l = p.latency();
        CHECK (rmsDb (out.l, end + l, end + 6000 + l) > -50);
        CHECK (rmsDb (out.l, 96000 + l, 96000 + 6000 + l) > -80);   // still ringing in the next bar
    }
}

TEST_CASE ("step: without a host's playhead the internal clock plays the grid from ppq 0 once it plays, and not before")
{
    Plugin p;
    p.set ("mode", 1);
    p.grid (gridOf (StepKind::gate, stepsOf ({ 0, 1, 2, 3 })));
    p.prepare (kRate);
    p->state().apply (dfx::cmd::TransportSetBpm { 120 });
    Stereo in (48000);
    std::fill (in.l.begin(), in.l.end(), 0.5f);
    std::fill (in.r.begin(), in.r.end(), 0.5f);
    const auto stopped = p.playWithoutHost (in, 512);
    CHECK (maxDiffDb (stopped, in, p.latency(), 0, 48000 - p.latency()) < -120);   // stopped: no run plays
    p->state().apply (dfx::cmd::TransportSetPlaying { true });
    const auto playing = p.playWithoutHost (in, 512);
    // ppq 0 is this block's first input sample: the gate's 4 steps (24000 samples) from there.
    const long l = p.latency();
    CHECK (rmsDb (playing.l, l + kX + 100, l + 24000 - kX) < -200);
}

TEST_CASE ("automation: STEP plays a new GATE pattern together with its new depth on the input timeline")
{
    auto p = stepPlugin ({}, {}, 333);
    const long edge = 77 * 333, offset = 1920;
    Stereo in (48000);
    in.l[(size_t) (edge - offset)] = in.l[(size_t) (edge + offset)] = 1;
    const auto out = p.play (in, 333, Timeline::at (125), [&] (long at) {
        if (at == edge)
            p.grid (gridOf (StepKind::gate, 0xffff)).set ("step.gate.amount", 0.5);
    });
    const long heard = edge + p.latency();
    CHECK_EQ (out.l[(size_t) (heard - offset)], 1.0f);
    CHECK_NEAR (out.l[(size_t) (heard + offset)], 0.5 * (1 - std::exp (-(offset + 1) / 960.0)), 1e-5);
}
