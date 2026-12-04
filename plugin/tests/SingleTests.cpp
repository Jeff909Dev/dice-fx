// SINGLE (shared/contract.ts § SINGLE and § Global), through the real processor: the latency it
// reports, INIT as the identity, each kind against the reference DSP (tests/reference/),
// each modifier measured doing what its label says, MIX, OUTPUT, BYPASS and the mode switch.

#include "Audio.h"
#include "Test.h"
#include "reference/ReferenceMix.h"

#include <signalsmith-stretch/signalsmith-stretch.h>

#include <algorithm>
#include <cstdio>
#include <map>

using namespace dfxtest;

namespace
{
    constexpr double kRate = 48000;
    constexpr int kBlock = 512;

    /** Reference output with one active knob and all other controls at their defaults. */
    Stereo referenceOutput (const std::string& kind, float value, const Stereo& in)
    {
        Stereo out = in;
        const size_t n = in.size();
        if (kind == "pan")
        {
            reference::dsp::Smoothed pan;
            pan.prepare (kRate, 0.020);
            pan.snap (value);
            for (size_t i = 0; i < n; ++i)
                reference::pan (pan, out.l[i], out.r[i]);
            return out;
        }
        if (kind == "verb")
        {
            juce::dsp::Reverb reverb;
            reference::prepareReverb (reverb, kRate, kBlock);
            reference::dsp::Smoothed verb;
            verb.prepare (kRate, 0.020);
            verb.snap (value);
            Stereo send (n);
            for (size_t i = 0; i < n; ++i)
            {
                const float v = verb.next();
                send.l[i] = in.l[i] * v;
                send.r[i] = in.r[i] * v;
            }
            for (size_t at = 0; at < n; at += kBlock)
                reference::reverbReturn (reverb, send.l.data() + at, send.r.data() + at, (int) std::min<size_t> (kBlock, n - at));
            for (size_t i = 0; i < n; ++i)
            {
                out.l[i] += send.l[i];
                out.r[i] += send.r[i];
            }
            return out;
        }
        reference::dsp::LaneFx fx;
        fx.prepare (kRate, kind == "drive" ? value : 0.0f, kind == "crush" ? value : 0.0f, kind == "filter" ? value : 0.0f,
                    kind == "punch" ? value : 0.0f, false);
        for (size_t i = 0; i < n; ++i)
            fx.process (out.l[i], out.r[i]);
        return out;
    }

    /** Noise and tone bursts: broadband, with attacks for PUNCH and tails for VERB. */
    Stereo program (size_t n) { return plus (noise (n, 0.2, 7), bursts (n, 180, 0.25, 0.08)); }

    Stereo playSingle (const std::map<std::string, double>& params, const Stereo& in, double bpm = 124, int block = kBlock)
    {
        Plugin p;
        for (const auto& [id, value] : params)
            p.set (id, value);
        p.prepare (kRate, block);
        return p.play (in, block, Timeline::at (bpm));
    }

    int latencyAt (double rate)
    {
        Plugin p;
        p.prepare (rate);
        return p.latency();
    }

    double knobShape (double x, double q) { return 1.0 - std::pow (1.0 - x, q); }

    /** RMS of a side over [from, to) of the output, `latency` samples later than the input's place. */
    double rmsAt (const std::vector<float>& x, long latency, long from, long to) { return rmsDb (x, from + latency, to + latency); }

    void report (const std::string& line) { std::printf ("    %s\n", line.c_str()); }
}

// ---------------------------------------------------------------------------------------------
// Latency and the identity

TEST_CASE ("single: the plugin reports PITCH's latency, inputLatency + outputLatency of presetDefault at its rate, and no parameter moves it")
{
    for (const double rate : { 44100.0, 48000.0, 96000.0 })
    {
        signalsmith::stretch::SignalsmithStretch<float> stretch;
        stretch.presetDefault (2, (float) rate);
        CHECK_EQ (latencyAt (rate), stretch.inputLatency() + stretch.outputLatency());
    }
    CHECK_EQ (latencyAt (48000), 5760);   // 120 ms

    Plugin p;
    p.prepare (kRate);
    const int before = p.latency();
    const auto in = program (24000);
    p.play (in, kBlock, Timeline::at (124), [&] (long at) {
        if (at == 4096) p.set ("pitch.amount", 7);
        if (at == 8192) p.set ("pitch.on", 0);
        if (at == 12288) p.set ("mode", 1);
        if (at == 16384) p.set ("bypass", 1);
    });
    CHECK_EQ (p.latency(), before);
}

TEST_CASE ("single: a fresh instance is INIT and plays its input delayed by the latency, to -120 dBFS; so does PITCH on at 0 st 0 ct, and off")
{
    const auto in = program (72000);
    for (const auto& params : { std::map<std::string, double> {}, std::map<std::string, double> { { "pitch.on", 0 } } })
    {
        Plugin p;
        for (const auto& [id, v] : params)
            p.set (id, v);
        p.prepare (kRate);
        const auto out = p.play (in, kBlock, Timeline::at (124));
        const double diff = maxDiffDb (out, in, p.latency(), 0, (long) in.size() - p.latency());
        report ("identity" + std::string (params.empty() ? "" : ", pitch off") + ": " + std::to_string (diff) + " dBFS");
        CHECK (diff < -120);
    }
}

// ---------------------------------------------------------------------------------------------
// DSP parity

TEST_CASE ("single: at every modifier's default, each kind matches the reference DSP for the same amount, to -90 dBFS")
{
    const std::vector<std::pair<std::string, std::vector<double>>> cases {
        { "drive", { 0.1, 0.4, 0.75, 1 } },
        { "crush", { 0.2, 0.6, 1 } },
        { "filter", { -1, -0.6, -0.2, 0.3, 0.8, 1 } },
        { "punch", { -1, -0.5, 0.5, 1 } },
        { "pan", { -1, -0.4, 0.6, 1 } },
        { "verb", { 0.2, 0.6, 1 } },
    };
    const auto in = program (72000);
    for (const auto& [kind, amounts] : cases)
    {
        double worst = -400;
        for (const double amount : amounts)
        {
            Plugin p;
            p.set (kind + ".amount", amount);
            p.prepare (kRate);
            const auto out = p.play (in, kBlock, Timeline::at (124));
            // Run the reference on the same delayed input, including the initial silence.
            Stereo heard (in.size());
            std::copy_n (in.l.begin(), in.size() - (size_t) p.latency(), heard.l.begin() + p.latency());
            std::copy_n (in.r.begin(), in.size() - (size_t) p.latency(), heard.r.begin() + p.latency());
            const auto want = referenceOutput (kind, p.raw (kind + ".amount"), heard);
            const double diff = maxDiffDb (out, want, 0, 0, (long) in.size());
            worst = std::max (worst, diff);
            if (! (diff < -90))
                fail (__FILE__, __LINE__, kind + " at " + std::to_string (amount) + ": " + std::to_string (diff) + " dBFS from reference");
        }
        report ("parity " + kind + ": worst " + std::to_string (worst) + " dBFS");
    }
}

// ---------------------------------------------------------------------------------------------
// The modifiers, each measured on a synthesized signal

TEST_CASE ("single: DRIVE's TONE tilts the drive around 1 kHz, +-6 dB at the ends, and does nothing at DRIVE 0")
{
    const auto in = noise (48000, 0.25, 11);
    std::map<double, double> tilt;
    for (const double tone : { -1.0, 0.0, 1.0 })
    {
        const auto out = playSingle ({ { "drive.amount", 0.5 }, { "drive.a", tone } }, in);
        const auto power = powerSpectrum (out.l, 5760 + 4800, 15);
        tilt[tone] = bandDb (power, kRate, 4000, 16000) - bandDb (power, kRate, 60, 250);
    }
    report ("TONE -1/0/+1: highs minus lows " + std::to_string (tilt[-1]) + " / " + std::to_string (tilt[0]) + " / " + std::to_string (tilt[1]) + " dB");
    CHECK (tilt[1] - tilt[0] > 9 && tilt[1] - tilt[0] < 13);
    CHECK (tilt[0] - tilt[-1] > 9 && tilt[0] - tilt[-1] < 13);

    const auto out = playSingle ({ { "drive.a", 1.0 } }, in);
    CHECK (maxDiffDb (out, in, 5760, 0, 48000 - 5760) < -120);
}

TEST_CASE ("single: CRUSH's RATE moves the crush from its bits (quantisation noise) to its rate (aliasing)")
{
    // Aliasing: on a 1 kHz sine, what lands off its harmonics. Quantisation noise: on a 1 Hz sine,
    // which a hold barely moves, how far the output is from the input.
    const auto fast = sine (48000, 1000, 0.5), slow = sine (48000, 1, 0.5);
    std::map<double, std::pair<double, double>> measured;   // RATE -> aliasing dB under the fundamental, quantisation dBFS
    for (const double rate : { 0.0, 0.5, 1.0 })
    {
        const auto out = playSingle ({ { "crush.amount", 0.6 }, { "crush.a", rate } }, fast);
        const auto power = powerSpectrum (out.l, 5760 + 4800, 15);
        const double binHz = kRate / 32768.0;
        double fundamental = 0, harmonics = 0, total = 0;
        for (size_t j = 1; j < power.size(); ++j)
        {
            const double hz = (double) j * binHz, k = std::round (hz / 1000.0);
            total += power[j];
            if (k >= 1 && std::abs (hz - 1000.0 * k) < 20)
                (k == 1 ? fundamental : harmonics) += power[j];
        }
        const auto held = playSingle ({ { "crush.amount", 0.6 }, { "crush.a", rate } }, slow);
        Stereo error (slow.size() - 5760);
        for (size_t i = 0; i < error.size(); ++i)
            error.l[i] = held.l[i + 5760] - slow.l[i];
        measured[rate] = { db (total - fundamental - harmonics) - db (fundamental), rmsDb (error.l, 0, (long) error.size()) };
    }
    for (const auto& [rate, m] : measured)
        report ("RATE " + std::to_string (rate) + ": aliasing " + std::to_string (m.first) + " dB, quantisation noise " + std::to_string (m.second) + " dBFS");
    CHECK (measured[1].first - measured[0].first > 30);    // the rate brings the aliasing
    CHECK (measured[0].second - measured[1].second > 30);  // the bits bring the quantisation noise
    CHECK (measured[0.5].first > measured[0].first + 30 && measured[0.5].second > measured[1].second + 30);   // 0.5: both
}

TEST_CASE ("single: FILTER's RESO raises the peak at the cutoff to its Q, 0.7071 * 16^RESO")
{
    // FILTER -0.5: a low-pass at 20 kHz * 0.01^knobShape(0.5, 1.5).
    const double fc = 20000.0 * std::pow (0.01, knobShape (0.5, 1.5));
    const auto in = sine (48000, fc, 0.25);
    for (const double reso : { 0.0, 0.5, 1.0 })
    {
        const auto out = playSingle ({ { "filter.amount", -0.5 }, { "filter.a", reso } }, in);
        const double gain = rmsAt (out.l, 5760, 12000, 42000) - rmsDb (in.l, 12000, 42000);
        const double want = 20.0 * std::log10 (std::pow (16.0, reso) / 1.414);
        report ("RESO " + std::to_string (reso) + ": gain at the cutoff " + std::to_string (gain) + " dB (Q says " + std::to_string (want) + ")");
        CHECK_NEAR (gain, want, 0.5);
    }
}

namespace
{
    /** The ppq (mod a bar) where an envelope of the output peaks, bar after bar: windows of a 32nd
        note, each output window read at its input's place (the latency earlier). */
    std::vector<double> peaksPerBar (const std::vector<float>& x, int latency, double bpm, int bars, bool lowest = false)
    {
        const double spb = kRate * 60.0 / bpm, window = spb / 8.0;
        std::vector<double> peaks;
        for (int bar = 1; bar < bars; ++bar)
        {
            double best = lowest ? 1e9 : -1e9, at = 0;
            for (int w = 0; w < 32; ++w)
            {
                const double from = (bar * 4.0 + w / 8.0) * spb;
                const double level = rmsDb (x, (long) from + latency, (long) (from + window) + latency);
                if (lowest ? level < best : level > best)
                {
                    best = level;
                    at = w / 8.0 + 1.0 / 16.0;
                }
            }
            peaks.push_back (at);
        }
        return peaks;
    }
}

TEST_CASE ("single: FILTER's MOTION and PAN's AUTO go round once a bar at the host's tempo, their sine's top on beat 2 (ppq 1 of the bar)")
{
    for (const double bpm : { 124.0, 128.0 })
    {
        const auto bars = 5;
        const auto n = (size_t) (bars * 4 * 60.0 / bpm * kRate) + 5760;
        // MOTION: a 1.5 kHz sine through the low-pass, its level highest where the cutoff is.
        const auto motion = playSingle ({ { "filter.amount", -0.5 }, { "filter.b", 1.0 } }, sine (n, 1500, 0.25), bpm);
        // AUTO: a centred sine, panned right (the left side quietest) at the sine's top.
        const auto autopan = playSingle ({ { "pan.b", 1.0 } }, sine (n, 440, 0.25), bpm);
        const auto cutoffTops = peaksPerBar (motion.l, 5760, bpm, bars);
        const auto rightTops = peaksPerBar (autopan.l, 5760, bpm, bars, true);
        std::string line = "BPM " + std::to_string ((int) bpm) + ": MOTION tops at";
        for (const double t : cutoffTops)
        {
            line += " " + std::to_string (t);
            CHECK_NEAR (t, 1.0, 0.13);
        }
        line += "; AUTO right at";
        for (const double t : rightTops)
        {
            line += " " + std::to_string (t);
            CHECK_NEAR (t, 1.0, 0.13);
        }
        report (line + " (beats into each bar)");
    }
}

TEST_CASE ("single: PUNCH's SPEED scales how long the attack is lifted, and SUSTAIN lifts or lowers the tail")
{
    const auto in = bursts (96000, 200, 0.5, 0.15);
    const auto liftedFor = [&] (const Stereo& out)   // the last ms after an onset where the output is 3 dB over the input
    {
        const long onset = 48000;
        int last = 0;
        for (int ms = 0; ms < 300; ++ms)
        {
            const long from = onset + ms * 48;
            if (rmsAt (out.l, 5760, from, from + 48) - rmsDb (in.l, from, from + 48) >= 3)
                last = ms + 1;
        }
        return last;
    };
    std::map<double, int> lifted;
    for (const double speed : { 0.0, 0.5, 1.0 })
        lifted[speed] = liftedFor (playSingle ({ { "punch.amount", 1.0 }, { "punch.a", speed } }, in));
    report ("SPEED 0/0.5/1: attack lifted 3 dB or more for " + std::to_string (lifted[0]) + " / " + std::to_string (lifted[0.5]) + " / "
            + std::to_string (lifted[1]) + " ms");
    CHECK (lifted[0] > lifted[0.5] && lifted[0.5] > lifted[1] && lifted[1] > 0);

    std::map<double, double> tail;
    for (const double sustain : { -1.0, 0.0, 1.0 })
    {
        const auto out = playSingle ({ { "punch.b", sustain } }, in);
        tail[sustain] = rmsAt (out.l, 5760, 48000 + 7200, 48000 + 19200) - rmsDb (in.l, 48000 + 7200, 48000 + 19200);
    }
    report ("SUSTAIN -1/0/+1: tail (150 to 400 ms) " + std::to_string (tail[-1]) + " / " + std::to_string (tail[0]) + " / " + std::to_string (tail[1]) + " dB");
    CHECK (tail[-1] < -2 && std::abs (tail[0]) < 0.01 && tail[1] > 2);
}

TEST_CASE ("single: PAN's WIDTH scales the side against the mid: 0 mono, 1 as it is, 2 twice as wide")
{
    const auto mid = noise (48000, 0.25, 3, true), side = noise (48000, 0.25, 5, true);
    Stereo in (48000);
    for (size_t i = 0; i < in.size(); ++i)
    {
        in.l[i] = mid.l[i] + side.l[i];
        in.r[i] = mid.l[i] - side.l[i];
    }
    for (const double width : { 0.0, 0.5, 1.0, 2.0 })
    {
        const auto out = playSingle ({ { "pan.a", width } }, in);
        Stereo ms (out.size());
        for (size_t i = 0; i < out.size(); ++i)
        {
            ms.l[i] = 0.5f * (out.l[i] + out.r[i]);
            ms.r[i] = 0.5f * (out.l[i] - out.r[i]);
        }
        const double ratio = rmsDb (ms.r, 9600, 40000) - rmsDb (ms.l, 9600, 40000);
        const double inRatio = rmsDb (side.l, 9600 - 5760, 40000 - 5760) - rmsDb (mid.l, 9600 - 5760, 40000 - 5760);
        report ("WIDTH " + std::to_string (width) + ": side/mid " + std::to_string (ratio - inRatio) + " dB against the input's");
        if (width == 0)
            CHECK (rmsDb (ms.r, 9600, 40000) < -100);
        else
            CHECK_NEAR (ratio - inRatio, 20.0 * std::log10 (width), 0.1);
    }
}

namespace
{
    /** The decay rate in dB per second of one band of x after an impulse, by a least-squares line
        through the band's level in 20 ms frames between `from` and `to` seconds. */
    double decayDbPerSecond (const std::vector<float>& x, long offset, double loHz, double hiHz, double from, double to)
    {
        std::vector<double> t, level;
        for (double s = from; s < to; s += 0.02)
        {
            const auto power = powerSpectrum (x, offset + (long) (s * kRate), 10);
            t.push_back (s);
            level.push_back (bandDb (power, kRate, loHz, hiHz));
        }
        double mt = 0, ml = 0;
        for (size_t i = 0; i < t.size(); ++i)
        {
            mt += t[i];
            ml += level[i];
        }
        mt /= (double) t.size();
        ml /= (double) t.size();
        double num = 0, den = 0;
        for (size_t i = 0; i < t.size(); ++i)
        {
            num += (t[i] - mt) * (level[i] - ml);
            den += (t[i] - mt) * (t[i] - mt);
        }
        return num / den;
    }
}

TEST_CASE ("single: VERB's SIZE lengthens the reverb (RT60) and DAMP makes its highs die first")
{
    Stereo impulse (48000 * 3);
    impulse.l[0] = impulse.r[0] = 1.0f;
    std::map<double, double> rt60;
    for (const double size : { 0.3, 0.72, 0.95 })
    {
        const auto out = playSingle ({ { "verb.amount", 1.0 }, { "verb.a", size } }, impulse);
        rt60[size] = -60.0 / decayDbPerSecond (out.l, 5760, 200, 8000, 0.15, 1.0);
    }
    report ("SIZE 0.3/0.72/0.95: RT60 " + std::to_string (rt60[0.3]) + " / " + std::to_string (rt60[0.72]) + " / " + std::to_string (rt60[0.95]) + " s");
    CHECK (rt60[0.3] < rt60[0.72] && rt60[0.72] < rt60[0.95]);
    CHECK (rt60[0.95] > 1.5 * rt60[0.72]);

    std::map<double, std::pair<double, double>> decay;   // DAMP -> highs, lows in dB/s
    for (const double damp : { 0.0, 0.45, 1.0 })
    {
        const auto out = playSingle ({ { "verb.amount", 1.0 }, { "verb.b", damp } }, impulse);
        decay[damp] = { decayDbPerSecond (out.l, 5760, 4000, 10000, 0.1, 0.6), decayDbPerSecond (out.l, 5760, 200, 800, 0.1, 0.6) };
    }
    for (const auto& [damp, d] : decay)
        report ("DAMP " + std::to_string (damp) + ": highs " + std::to_string (d.first) + " dB/s, lows " + std::to_string (d.second) + " dB/s");
    CHECK (decay[1].first < decay[0.45].first && decay[0.45].first < decay[0].first);
    CHECK (decay[1].first - decay[1].second < decay[0].first - decay[0].second - 10);
}

TEST_CASE ("single: PITCH moves the pitch by its semitones and FINE by its cents, as close as Signalsmith's presetDefault lands a 440 Hz sine")
{
    // The shifter lands within a few cents of a fractional shift:
    // 440 Hz +50 ct reads +55 ct; 1 kHz +50 ct reads +52 ct.
    const auto in = sine (96000, 440, 0.5);
    for (const auto& [st, ct] : std::vector<std::pair<double, double>> { { 0, 50 }, { 0, -50 }, { 0, 10 }, { 12, 0 }, { -7, 0 }, { 3, -25 } })
    {
        const auto out = playSingle ({ { "pitch.amount", st }, { "pitch.a", ct } }, in);
        const double hz = peakHz (powerSpectrum (out.l, 5760 + 14400, 16), kRate);
        const double cents = 1200.0 * std::log2 (hz / 440.0), want = 100.0 * st + ct;
        report ("PITCH " + std::to_string ((int) st) + " st " + std::to_string ((int) ct) + " ct: " + std::to_string (hz) + " Hz, "
                + std::to_string (cents) + " ct (" + std::to_string (want) + ")");
        CHECK_NEAR (cents, want, 6.0);
    }
}

TEST_CASE ("single: PITCH lines up with its dry: at +1 ct the shifted pings' envelope matches the input's at the reported latency")
{
    // Short pings: their envelope says where the shifted sound sits in time, whatever its phase.
    const auto in = bursts (72000, 1200, 0.25, 0.005);
    Plugin p;
    p.set ("pitch.a", 1).prepare (kRate);
    const auto out = p.play (in, kBlock, Timeline::at (124));
    const auto envelope = [] (const std::vector<float>& x)
    {
        std::vector<double> e (x.size(), 0.0);
        double run = 0;
        for (size_t i = 0; i < x.size(); ++i)
            e[i] = run = 0.98 * run + (double) x[i] * x[i];
        return e;
    };
    const auto ei = envelope (in.l), eo = envelope (out.l);
    long best = 0;
    double bestDot = -1;
    for (long lag = -480; lag <= 480; ++lag)
    {
        double dot = 0;
        for (long i = 12000; i < 60000; ++i)
            dot += eo[(size_t) (i + p.latency() + lag)] * ei[(size_t) i];
        if (dot > bestDot)
        {
            bestDot = dot;
            best = lag;
        }
    }
    report ("PITCH +1 ct: the envelope lines up " + std::to_string (best) + " samples past the reported latency");
    CHECK (std::abs (best) <= 48);
}

TEST_CASE ("single: PITCH that comes back after resting at 0 st plays at once: the new pitch, no gap, in line with its dry")
{
    // At 0 st 0 ct, or off, PITCH has nothing to play. When it moves again it must sound from its
    // knob's move, as every other knob does: no 120 ms of silence while the shifter fills up.
    const long resume = 94 * kBlock;   // 2 s in, at a block's edge
    const auto playFrom = [&] (const Stereo& in, double st, double ct)
    {
        Plugin p;
        p.prepare (kRate);
        auto out = p.play (in, kBlock, Timeline::at (124), [&] (long at) {
            if (at == resume)
                p.set ("pitch.amount", st).set ("pitch.a", ct);
        });
        return std::pair { std::move (out), p.latency() };
    };

    // A steady sine, against the sound a second later. While the 20 ms smoother crossfades the dry
    // into the shifted tone, two tones of the same level never sum more than 3 dB under it; from
    // 100 ms (five of its time constants) it is the shifted tone alone. A shifter that started
    // cold would play nothing for its 120 ms and leave only what is left of the dry.
    const auto [tone, l] = playFrom (sine (resume + 144000, 440, 0.5), 7, 0);
    const double steady = rmsDb (tone.l, resume + 48000, resume + 96000);
    const auto window = [&] (long from, long to)
    {
        std::pair<double, double> range { 0, -400 };
        for (long at = from; at < to; at += 480)
        {
            range.first = std::min (range.first, rmsDb (tone.l, at, at + 480) - steady);
            range.second = std::max (range.second, rmsDb (tone.l, at, at + 480) - steady);
        }
        return range;
    };
    const auto crossing = window (resume, resume + 4800), settled = window (resume + 4800, resume + 12000);
    const double hz = peakHz (powerSpectrum (tone.l, resume + 1200, 12), kRate);
    report ("PITCH back to +7 st: 10 ms windows " + std::to_string (crossing.first) + " to " + std::to_string (crossing.second)
            + " dB from steady while it crossfades, " + std::to_string (settled.first) + " to " + std::to_string (settled.second) + " after; "
            + std::to_string (1200.0 * std::log2 (hz / 440.0)) + " ct in its first 85 ms");
    CHECK (crossing.first > -3.1);
    CHECK (settled.first > -1.0);
    CHECK (std::max (crossing.second, settled.second) < 1.0);
    CHECK_NEAR (1200.0 * std::log2 (hz / 440.0), 700.0, 15.0);

    // Pings: right after the move, the shifted pings' envelope lines up with the input's at the latency.
    const auto in = bursts (resume + 96000, 1200, 0.25, 0.005);
    const auto [pings, latency] = playFrom (in, 0, 1);
    const auto envelope = [] (const std::vector<float>& x)
    {
        std::vector<double> e (x.size(), 0.0);
        double run = 0;
        for (size_t i = 0; i < x.size(); ++i)
            e[i] = run = 0.98 * run + (double) x[i] * x[i];
        return e;
    };
    const auto ei = envelope (in.l), eo = envelope (pings.l);
    long best = 0;
    double bestDot = -1;
    for (long lag = -480; lag <= 480; ++lag)
    {
        double dot = 0;
        for (long i = resume - latency + 1200; i < resume - latency + 24000; ++i)
            dot += eo[(size_t) (i + latency + lag)] * ei[(size_t) i];
        if (dot > bestDot)
        {
            bestDot = dot;
            best = lag;
        }
    }
    report ("PITCH back to +1 ct: its first half second lines up " + std::to_string (best) + " samples past the reported latency");
    CHECK (std::abs (best) <= 48);
}

TEST_CASE ("single: every MIX is linear: PITCH's, DRIVE's and CRUSH's against their own dry, and the global one against the delayed input")
{
    const auto in = program (36000);
    const std::vector<std::pair<std::string, std::map<std::string, double>>> mixes {
        { "pitch.b", { { "pitch.amount", 7 } } },
        { "drive.b", { { "drive.amount", 0.8 } } },
        { "crush.b", { { "crush.amount", 0.7 } } },
        { "mix", { { "drive.amount", 0.8 }, { "filter.amount", -0.4 }, { "verb.amount", 0.5 } } },
    };
    for (const auto& [mixId, base] : mixes)
    {
        std::map<double, Stereo> out;
        for (const double b : { 0.0, 0.25, 0.6, 1.0 })
        {
            auto params = base;
            params[mixId] = b;
            out[b] = playSingle (params, in);
        }
        double worst = -400;
        for (const double b : { 0.25, 0.6 })
        {
            Stereo line (in.size());
            for (size_t i = 0; i < in.size(); ++i)
            {
                line.l[i] = (float) ((1 - b) * out[0].l[i] + b * out[1].l[i]);
                line.r[i] = (float) ((1 - b) * out[0].r[i] + b * out[1].r[i]);
            }
            worst = std::max (worst, maxDiffDb (out[b], line, 0, 0, (long) in.size()));
        }
        report (mixId + ": " + std::to_string (worst) + " dBFS from the straight line between dry and wet");
        CHECK (worst < -90);
        if (mixId == "mix")
            CHECK (maxDiffDb (out[0], in, 5760, 0, (long) in.size() - 5760) < -120);
    }
}

TEST_CASE ("single: OUTPUT is a gain in dB after the mix")
{
    const auto in = program (24000);
    const auto unity = playSingle ({ { "drive.amount", 0.6 } }, in);
    for (const double outDb : { -24.0, -6.0, 12.0 })
    {
        const auto out = playSingle ({ { "drive.amount", 0.6 }, { "output", outDb } }, in);
        CHECK_NEAR (rmsDb (out.l, 6000, 24000) - rmsDb (unity.l, 6000, 24000), outDb, 0.01);
    }
}

// ---------------------------------------------------------------------------------------------
// Nothing clicks

namespace
{
    /** Plays a 220 Hz sine at -6 dBFS with `params`, calling `change` at 0.5 s and `back` at 1 s;
        the largest sample-to-sample move within 50 ms of either, against the largest elsewhere. */
    std::pair<double, double> jumps (const std::map<std::string, double>& params, const std::function<void (Plugin&)>& change,
                                     const std::function<void (Plugin&)>& back)
    {
        Plugin p;
        for (const auto& [id, v] : params)
            p.set (id, v);
        p.prepare (kRate);
        const auto in = sine (96000, 220, 0.5);
        const auto out = p.play (in, 64, Timeline::at (124), [&] (long at) {
            if (at == 24000) change (p);
            if (at == 48000) back (p);
        });
        // A parameter acts when it is set, on what plays then: the output's time, not the input's.
        const long l = p.latency();
        double near = 0;
        for (const long at : { 24000L, 48000L })
            near = std::max (near, largestJump (out, at - 64, at + 2400));
        const double elsewhere = std::max ({ largestJump (out, l + 4800, 24000 - 64), largestJump (out, 24000 + 2400, 48000 - 64),
                                             largestJump (out, 48000 + 2400, 96000) });
        return { near, elsewhere };
    }
}

TEST_CASE ("single: no toggle, mode switch, bypass or knob move clicks: no jump past what the sounds around it make")
{
    struct Move
    {
        std::string name;
        std::map<std::string, double> params;
        std::string id;
        double to;
    };
    const std::vector<Move> moves {
        { "pitch on", { { "pitch.amount", 7 } }, "pitch.on", 0 },
        { "drive on", { { "drive.amount", 1 } }, "drive.on", 0 },
        { "crush on", { { "crush.amount", 0.8 } }, "crush.on", 0 },
        { "filter on", { { "filter.amount", -0.7 }, { "filter.a", 0.8 } }, "filter.on", 0 },
        { "punch on", { { "punch.amount", 1 } }, "punch.on", 0 },
        { "pan on", { { "pan.amount", -1 } }, "pan.on", 0 },
        { "verb on", { { "verb.amount", 1 } }, "verb.on", 0 },
        { "mode", { { "drive.amount", 1 } }, "mode", 1 },
        { "bypass", { { "drive.amount", 1 } }, "bypass", 1 },
        { "mix", { { "drive.amount", 1 } }, "mix", 0 },
        { "output", {}, "output", -24 },
        { "pan", {}, "pan.amount", 1 },
        { "drive", {}, "drive.amount", 1 },
        { "filter", {}, "filter.amount", -1 },
        { "width", {}, "pan.a", 0 },
        { "pitch from 0 st", {}, "pitch.amount", 7 },
        { "pitch from 0 ct", {}, "pitch.a", 30 },
    };
    for (const auto& m : moves)
    {
        const double from = m.params.count (m.id) ? m.params.at (m.id) : (double) dfx::findParam (m.id)->def;
        const auto [near, elsewhere] = jumps (m.params, [&] (Plugin& p) { p.set (m.id, m.to); }, [&] (Plugin& p) { p.set (m.id, from); });
        if (near > elsewhere + 0.01)
            fail (__FILE__, __LINE__, m.name + " jumps " + std::to_string (near) + " where the sound moves " + std::to_string (elsewhere));
    }
}

TEST_CASE ("single: the mode switch and BYPASS crossfade over 10 ms; BYPASS plays the input delayed, its tails cut")
{
    const auto in = program (48000);
    Plugin p;
    p.set ("drive.amount", 1).set ("verb.amount", 1).prepare (kRate);
    const auto out = p.play (in, 64, Timeline::at (124), [&] (long at) { if (at == 24000) p.set ("bypass", 1); });
    // The switch acts on what plays when it is set (output sample 24000): from 10 ms after it, the
    // delayed input exactly, the verb's tail gone; up to it, still the effect.
    const long l = p.latency();
    CHECK (maxDiffDb (out, in, l, 24000 + 480 - l, 48000 - l) < -120);
    CHECK (maxDiffDb (out, in, l, 24000 - 4800 - l, 24000 - l) > -40);
}
