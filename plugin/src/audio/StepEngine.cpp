#include "StepEngine.h"
#include "../domain/Params.h"

namespace dfx
{

namespace
{
    constexpr int kRepeat = (int) StepKind::repeat, kReverse = (int) StepKind::reverse, kTape = (int) StepKind::tape;
    constexpr int kGate = (int) StepKind::gate, kFilter = (int) StepKind::filter, kCrush = (int) StepKind::crush;
    constexpr int kEcho = (int) StepKind::echo, kVerb = (int) StepKind::verb;

    // Crossfade and delay constants for the step effects.
    constexpr float kEchoFeedback = 0.75f;   // at FEEDBACK 1
    constexpr float kEchoWet = 0.8f;
    constexpr double kEchoDampHz = 4000;
    constexpr float kFilterK = 0.5f;         // 1/Q, Q 2
    constexpr double kEchoSeconds = 2.0;     // a dotted 8th down to 22.5 BPM

    /** Stereo reverb settings for the VERB row. */
    juce::Reverb::Parameters reverbParameters()
    {
        juce::Reverb::Parameters p;
        p.roomSize = 0.72f;
        p.damping = 0.45f;
        p.wetLevel = 1.0f;
        p.dryLevel = 0.0f;
        p.width = 1.0f;
        return p;
    }
}

double StepEngine::Law::read (std::int64_t d) const
{
    const double i = (double) (d - s0), start0 = (double) s0;
    double p;
    switch (kind)
    {
        case kRepeat:  p = (double) (d - offset); break;
        case kReverse: p = start0 - 1.0 - i; break;
        case kTape:
            // STOP: the speed falls from 1 to 0 over the run (i - i^2/2n), then holds. START: it
            // rises from 0 to 1 (i^2/2n), then carries on at 1. Both start on the input.
            if (start)
                p = i <= n ? start0 + i * i / (2.0 * n) : start0 + n / 2.0 + (i - n);
            else
                p = start0 + (i <= n ? i - i * i / (2.0 * n) : n / 2.0);
            break;
        default: return (double) d;
    }
    return std::min (p, (double) d);   // never ahead of what arrived
}

void StepEngine::prepare (double rate, const StepControls& c)
{
    sampleRate = rate;
    xfade = std::max (1.0, std::round (kStepXfadeMs * 0.001 * rate));
    echoLength = std::max (2, (int) std::ceil (kEchoSeconds * rate));
    echoTap.prepare (rate, kDelayXfadeMs);
    for (auto& b : echoBuffer)
        b.assign ((size_t) echoLength, 0.0f);
    damp = (float) (1.0 - std::exp (-2.0 * dsp::kPi * kEchoDampHz / rate));
    for (auto& a : amount)
        a.prepare (rate, 0.020);
    // Initialize the reverb for this sample rate.
    reverb.setSampleRate (rate);
    reverb.setParameters (reverbParameters());
    controls = {};
    controls.steps = 0;   // forces setControls through
    setControls (c);
    reset();
}

void StepEngine::reset()
{
    for (auto& b : echoBuffer)
        std::fill (b.begin(), b.end(), 0.0f);
    echoWrite = 0;
    echoDelay = 0;
    echoTap.reset();
    echoLow[0] = echoLow[1] = 0;
    svf[0].reset();
    svf[1].reset();
    crusher[0] = crusher[1] = dsp::Crusher {};
    reverb.reset();
    law = previous = Law {};
    since = 1e9;
    env.fill (0.0f);
    for (auto& a : amount)
        a.snap (a.target);
    run.step = INT64_MIN;
}

void StepEngine::setControls (const StepControls& c)
{
    for (size_t k = 0; k < amount.size(); ++k)
        amount[k].target = c.amount[k];
    if (c == controls)
        return;
    controls = c;
    controls.steps = std::clamp (controls.steps, 1, 32);
    moves = any = false;
    for (int s = 0; s < 32; ++s)
    {
        const auto has = [&] (int kind) { return s < controls.steps && ((controls.mask[(size_t) kind] >> s) & 1u) != 0; };
        mover[(size_t) s] = has (kTape) ? kTape : has (kReverse) ? kReverse : has (kRepeat) ? kRepeat : -1;
        moves = moves || mover[(size_t) s] >= 0;
    }
    for (const auto m : controls.mask)
        any = any || m != 0;
    run.step = INT64_MIN;
}

const StepEngine::Run& StepEngine::runAt (std::int64_t step)
{
    if (step == run.step)
        return run;
    const int steps = controls.steps, g = inPattern (step, steps);
    const std::int64_t first = step - g;
    const int kind = mover[(size_t) g];
    std::int64_t f = step, e = step + 1;
    while (f > first && mover[(size_t) (f - 1 - first)] == kind)
        --f;
    while (e < first + steps && mover[(size_t) (e - first)] == kind)
        ++e;
    run = { step, kind, f, e };
    return run;
}

void StepEngine::place (std::int64_t d, const StepMoment& m)
{
    Law target;
    if (m.playing && moves && m.beatsPerSample > 0)
    {
        const auto& r = runAt (stepUnder (m.ppq, controls.stepBeats));
        if (r.kind >= 0)
        {
            target.kind = r.kind;
            target.runStep = r.first;
            target.start = r.kind == kTape && controls.option[(size_t) kTape] == 1;
            // Allow one sample of host rounding. Even in the same run a jump starts a new
            // read head, with the old one carrying on underneath for the usual crossfade.
            const bool continuous = std::abs (m.ppq - nextPpq) <= m.beatsPerSample;
            if (continuous && law.kind == target.kind && law.runStep == target.runStep && law.start == target.start)
            {
                target.s0 = law.s0;
                target.n = law.n;
                target.ppq0 = law.ppq0;
                target.sliceBeats = law.sliceBeats;
                target.sliceIndex = law.sliceIndex;
                target.offset = law.offset;
            }
            else
            {
                // The run starts here: on its first sample, or where a start or a jump lands in it.
                target.s0 = d;
                target.n = std::max (1.0, ((double) r.end * controls.stepBeats - m.ppq) / m.beatsPerSample);
                target.ppq0 = m.ppq;
                target.sliceBeats = kRepeatSliceBeats[(size_t) std::clamp (controls.option[(size_t) kRepeat], 0, 2)];
                target.sliceIndex = -1;
            }
            if (r.kind == kRepeat)
            {
                // Its slices follow the transport from where it started: slice j from the j-th
                // SLICE after it, each playing the run's first samples again, so none is a
                // sample's remainder and a tempo change keeps them in time.
                const auto j = (std::int64_t) std::floor ((m.ppq - target.ppq0) / target.sliceBeats + 1e-9);
                if (j != target.sliceIndex)
                {
                    target.sliceIndex = j;
                    target.offset = d - target.s0;
                }
            }
        }
    }
    if (! target.same (law))
    {
        previous = law;
        since = 0;
    }
    law = target;
    nextPpq = m.ppq + m.beatsPerSample;
}

float StepEngine::envelope (int kind, std::int64_t step, double samplesLeft) const
{
    // Fade in before a run and out over its last crossfade.
    const auto m = controls.mask[(size_t) kind];
    const int g = inPattern (step, controls.steps), next = (g + 1) % controls.steps;
    const bool now = ((m >> g) & 1u) != 0, after = ((m >> next) & 1u) != 0;
    if (now)
        return after ? 1.0f : (float) std::min (1.0, samplesLeft / (xfade + 1.0));
    return after ? (float) std::max (0.0, 1.0 - samplesLeft / (xfade + 1.0)) : 0.0f;
}

void StepEngine::echoOut (float inL, float inR, float& l, float& r)
{
    // the echo: its taps damped above 4 kHz and fed back.
    const auto [yl, yr] = echoTap.read (echoBuffer, echoWrite, echoDelay);
    const float fb = kEchoFeedback * amount[(size_t) kEcho].value;
    float* bl = echoBuffer[0].data();
    float* br = echoBuffer[1].data();
    echoLow[0] += damp * (yl - echoLow[0]);
    echoLow[1] += damp * (yr - echoLow[1]);
    bl[echoWrite] = inL + fb * echoLow[0];
    br[echoWrite] = inR + fb * echoLow[1];
    if (++echoWrite == echoLength)
        echoWrite = 0;
    l += kEchoWet * yl;
    r += kEchoWet * yr;
}

void StepEngine::process (const Capture& capture, std::int64_t first, const StepMoment* moments, float* outL, float* outR, int n)
{
    float sendL[kMaxChunk], sendR[kMaxChunk];
    const float slew = (float) (1.0 / xfade);
    for (int i = 0; i < n; ++i)
    {
        const std::int64_t d = first + i;
        const auto& m = moments[i];

        // Where it reads: the law of the run it is in, the one before carrying on under it.
        place (d, m);
        float l, r;
        const double p = law.read (d);
        capture.read (p, l, r);
        if (since < xfade)
            if (const double q = previous.read (d); q != p)
            {
                float ql, qr;
                capture.read (q, ql, qr);
                const auto w = (float) ((since + 1.0) / (xfade + 1.0));
                l = w * l + (1.0f - w) * ql;
                r = w * r + (1.0f - w) * qr;
            }
        since += 1;

        // How far each processing row is in: the envelope, never faster than its own
        // ramp, so a start, a stop or a jump fades too.
        const bool playing = m.playing && any && m.beatsPerSample > 0;
        const std::int64_t step = playing ? stepUnder (m.ppq, controls.stepBeats) : 0;
        const double left = playing ? ((double) (step + 1) * controls.stepBeats - m.ppq) / m.beatsPerSample : 0;
        for (const int k : { kGate, kFilter, kCrush, kEcho, kVerb })
        {
            const float target = playing ? envelope (k, step, left) : 0.0f;
            env[(size_t) k] = std::clamp (target, env[(size_t) k] - slew, env[(size_t) k] + slew);
        }
        for (auto& a : amount)
            a.next();
        if (const int t = controls.option[(size_t) kEcho]; m.beatsPerSample > 0)
            echoDelay = (int) std::clamp (std::round (kEchoTimeBeats[(size_t) std::clamp (t, 0, 2)] / m.beatsPerSample), 1.0, (double) echoLength - 1);

        // Apply the active processing rows to the captured signal.
        sendL[i] = sendR[i] = 0;
        const auto on = [&] (int k) { return controls.mask[(size_t) k] != 0 || env[(size_t) k] > 0.0f; };
        if (on (kFilter))
        {
            const float a = amount[(size_t) kFilter].value;
            const int option = controls.option[(size_t) kFilter];
            if (a != filterAmount || option != filterOption)
            {
                filterAmount = a;
                filterOption = option;
                const double fc = option == 1 ? 20.0 * std::pow (250.0, (double) a) : 20000.0 * std::pow (0.01, (double) a);
                filterG = (float) std::tan (dsp::kPi * std::min (fc, 0.45 * sampleRate) / sampleRate);
            }
            const float e = env[(size_t) kFilter];
            float low, high;
            svf[0].process (l, filterG, kFilterK, low, high);
            const float fl = option == 1 ? high : low;
            svf[1].process (r, filterG, kFilterK, low, high);
            const float fr = option == 1 ? high : low;
            l += e * (fl - l);
            r += e * (fr - r);
        }
        if (on (kCrush))
        {
            const float e = env[(size_t) kCrush], a = amount[(size_t) kCrush].value;
            const float cl = crusher[0].process (l, a), cr = crusher[1].process (r, a);
            l += e * (cl - l);
            r += e * (cr - r);
        }
        const float preL = l, preR = r;
        if (on (kGate))
        {
            const float g = 1.0f - amount[(size_t) kGate].value * env[(size_t) kGate];
            l *= g;
            r *= g;
        }
        const float e = on (kEcho) ? env[(size_t) kEcho] : 0.0f;
        echoOut (preL * e, preR * e, l, r);
        if (on (kVerb))
        {
            const float v = amount[(size_t) kVerb].value * env[(size_t) kVerb];
            sendL[i] = preL * v;
            sendR[i] = preR * v;
        }
        outL[i] = l;
        outR[i] = r;
    }

    // The verb row's throw into the shared reverb, its return added; its tail rings on.
    reverb.processStereo (sendL, sendR, n);
    for (int i = 0; i < n; ++i)
    {
        outL[i] += sendL[i];
        outR[i] += sendR[i];
    }
}

} // namespace dfx
