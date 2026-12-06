#include "SingleChain.h"

namespace dfx
{

namespace
{
    constexpr int kPitch = (int) SingleKind::pitch, kDrive = (int) SingleKind::drive, kCrush = (int) SingleKind::crush;
    constexpr int kFilter = (int) SingleKind::filter, kPunch = (int) SingleKind::punch, kDelay = (int) SingleKind::delay;
    constexpr int kVerb = (int) SingleKind::verb;
    constexpr int kOn = 0, kAmount = 1, kA = 2, kB = 3;

    float shapedFilter (float f) { return f < 0 ? -dsp::knobShape (-f, dsp::knobQ::lowPass) : f; }
    float shapedPunch (float p) { return p < 0 ? -dsp::knobShape (-p, dsp::knobQ::punch) : dsp::knobShape (p, dsp::knobQ::punch); }

    /** Each smoother targets the shaped knob value or the unscaled modifier.
        PITCH's `on` is its wet: MIX while it shifts, 0 at 0 st 0 ct or off. */
    std::array<std::array<float, 4>, kSingleKinds> targetsOf (const SingleControls& c)
    {
        auto t = c;
        const bool shifts = c[kPitch][kAmount] + c[kPitch][kA] / 100.0f != 0.0f;
        t[kPitch][kOn] = c[kPitch][kOn] > 0.5f && shifts ? c[kPitch][kB] : 0.0f;
        t[kDrive][kAmount] = dsp::knobShape (c[kDrive][kAmount], dsp::knobQ::drive);
        t[kCrush][kAmount] = dsp::knobShape (c[kCrush][kAmount], dsp::knobQ::crush);
        t[kFilter][kAmount] = shapedFilter (c[kFilter][kAmount]);
        t[kPunch][kAmount] = shapedPunch (c[kPunch][kAmount]);
        for (int k = kDrive; k < kSingleKinds; ++k)
            t[(size_t) k][kOn] = c[(size_t) k][kOn] > 0.5f ? 1.0f : 0.0f;
        return t;
    }

    juce::Reverb::Parameters reverbParameters (float size, float damp)
    {
        // Shared stereo reverb with SIZE and DAMP.
        juce::Reverb::Parameters p;
        p.roomSize = size;
        p.damping = damp;
        p.wetLevel = 1.0f;
        p.dryLevel = 0.0f;
        p.width = 1.0f;
        return p;
    }

    /** x + w (wet - x), exactly the wet at 1. */
    float blend (float x, float wet, float w) { return w == 1.0f ? wet : x + w * (wet - x); }

    /** DELAY's on, falling to 0 under this (-80 dB, 184 ms after the switch), is off: the 20 ms
        smoother would take 2 s to land on 0, and an echo turned back on before that replayed. */
    constexpr float kDelayOffBelow = 1e-4f;

    /** DELAY's tap in samples: TIME's beats at the tempo, held inside a line of `length`. */
    int tapFor (float time, double beatsPerSample, int length)
    {
        const auto& t = kDelayTimes[(size_t) std::clamp ((int) std::lround (time), 0, (int) kDelayTimes.size() - 1)];
        return (int) std::clamp (std::round (t.beats / beatsPerSample), 1.0, (double) length - 1);
    }
}

void SingleChain::prepare (double rate, const SingleControls& controls)
{
    sampleRate = rate;
    const auto t = targetsOf (controls);
    for (size_t k = 0; k < kinds.size(); ++k)
    {
        auto& kind = kinds[k];
        for (auto* s : { &kind.on, &kind.amount, &kind.a, &kind.b })
            s->prepare (rate, 0.020);
        kind.on.snap (t[k][kOn]);
        kind.amount.snap (t[k][kAmount]);
        kind.a.snap (t[k][kA]);
        kind.b.snap (t[k][kB]);
    }
    shaper.prepare (rate);
    shaperSpeed = 0.5f;
    tiltTone = 1e9f;
    updateTilt (t[kDrive][kA]);
    // Set the sample rate before changing the room parameters.
    reverb.setSampleRate (rate);
    reverbSize = t[kVerb][kA];
    reverbDamp = t[kVerb][kB];
    reverb.setParameters (reverbParameters (reverbSize, reverbDamp));
    // DELAY: the longest tap and the sample being written. Until a tempo comes, the internal clock's.
    length = (int) std::ceil (kDelayMaxSeconds * rate) + 1;
    for (auto& side : line)
        side.assign ((size_t) length, 0.0f);
    lineEmpty = true;
    fadeLength = std::max (1, (int) std::lround (kDelayXfadeMs * 0.001 * rate));
    delayDamp = (float) (1.0 - std::exp (-2.0 * dsp::kPi * kDelayDampHz / rate));
    wanted = tapFor (t[kDelay][kA], kInternalBpmDefault / (60.0 * rate), length);
    reset();
}

void SingleChain::reset()
{
    for (auto& kind : kinds)
        for (auto* s : { &kind.on, &kind.amount, &kind.a, &kind.b })
            s->snap (s->target);
    for (int c = 0; c < 2; ++c)
    {
        tilt[c].reset();
        crusher[c] = dsp::Crusher {};
        svf[c].reset();
    }
    filterCountdown = 0;
    filterActive = false;
    shaper.fast = shaper.slow = 0;
    reverb.reset();
    reverbQuiet = true;
    clearLine();
    delayLow[0] = delayLow[1] = 0;
    write = 0;
    delay = fadeFrom = wanted;
    fadeAt = fadeLength;
    kind (SingleKind::delay).on.value = 0.0f;
}

void SingleChain::clearLine()
{
    if (lineEmpty)
        return;
    for (auto& side : line)
        std::fill (side.begin(), side.end(), 0.0f);
    lineEmpty = true;
    delayLow[0] = delayLow[1] = 0;
}

void SingleChain::delayStep (float& l, float& r, float on, float send, float feedback)
{
    // Nothing in the line and nothing going in: the signal passes as it is.
    const float in = on * send;
    if (lineEmpty && in == 0.0f)
        return;
    // A new time: the tap fades to it from the old one, unless a fade is still on its way. An empty
    // line has nothing to fade.
    if (wanted != delay && fadeAt >= fadeLength)
    {
        fadeFrom = delay;
        delay = wanted;
        fadeAt = lineEmpty ? fadeLength : 0;
    }
    const auto back = [this] (int samples) { const int p = write - samples; return (size_t) (p < 0 ? p + length : p); };
    const size_t at = back (delay);
    float yl = line[0][at], yr = line[1][at];
    if (fadeAt < fadeLength)
    {
        const size_t from = back (fadeFrom);
        const float w = (float) (fadeAt + 1) / (float) (fadeLength + 1);
        yl = line[0][from] + w * (yl - line[0][from]);
        yr = line[1][from] + w * (yr - line[1][from]);
        ++fadeAt;
    }
    // The tap goes back in through the one-pole, so the first echo is undamped and each repeat darker.
    delayLow[0] += delayDamp * (yl - delayLow[0]);
    delayLow[1] += delayDamp * (yr - delayLow[1]);
    const float fb = (float) kDelayFeedback * feedback;
    const float wl = in * l + fb * delayLow[0], wr = in * r + fb * delayLow[1];
    line[0][(size_t) write] = wl;
    line[1][(size_t) write] = wr;
    lineEmpty = lineEmpty && wl == 0.0f && wr == 0.0f;
    if (++write == length)
        write = 0;
    l += on * yl;
    r += on * yr;
}

void SingleChain::setTargets (const SingleControls& controls)
{
    const auto t = targetsOf (controls);
    for (size_t k = 0; k < kinds.size(); ++k)
    {
        kinds[k].on.target = t[k][kOn];
        kinds[k].amount.target = t[k][kAmount];
        kinds[k].a.target = t[k][kA];
        kinds[k].b.target = t[k][kB];
    }
}

void SingleChain::updateTilt (float tone)
{
    // H(s) = (g s + w0) / (s + g w0): unity at 1 kHz, the highs times g and the lows over g, g
    // being +6 dB at TONE +1. One one-pole at g kHz: g times its high-pass plus its low-pass over g.
    tiltTone = tone;
    const double g = std::pow (10.0, 6.0 * tone / 20.0);
    tiltHigh = (float) g;
    tiltLow = (float) (1.0 / g);
    tiltG = (float) std::tan (dsp::kPi * std::min (1000.0 * g, 0.45 * sampleRate) / sampleRate);
}

void SingleChain::updateFilter (float f, float reso, float motion, float lfo)
{
    // Negative = LP 20 kHz -> 200 Hz, positive = HP 20 Hz -> 5 kHz, exponential.
    // MOTION moves it +-2 octaves along the LFO; RESO sets Q = 0.7071 * 16^RESO.
    const double floorHz = 20.0;
    double fc = f < 0 ? 20000.0 * std::pow (0.01, -f) : floorHz * std::pow (5000.0 / floorHz, f);
    if (motion != 0.0f)
        fc *= std::exp2 (2.0 * motion * lfo);
    filterG = (float) std::tan (dsp::kPi * std::min (fc, 0.45 * sampleRate) / sampleRate);
    filterIsHigh = f > 0 ? 1.0f : 0.0f;
    filterK = dsp::kFilterK * std::pow (16.0f, -reso);
}

void SingleChain::process (const float* dryL, const float* dryR, const float* shiftedL, const float* shiftedR, const float* lfo,
                           double beatsPerSample, float* outL, float* outR, int n)
{
    // Delay: TIME at this chunk's tempo; with none, the last one.
    auto& echo = kind (SingleKind::delay);
    if (beatsPerSample > 0)
        wanted = tapFor (echo.a.target, beatsPerSample, length);

    // Verb: what each sample sends, and how much of the return it takes back.
    float sendL[kMaxChunk], sendR[kMaxChunk], verbOn[kMaxChunk];
    auto& verb = kind (SingleKind::verb);
    const bool verbRuns = verb.on.target > 0.0f || verb.on.value > 0.0f;
    if (verbRuns && (verb.a.value != reverbSize || verb.b.value != reverbDamp))
    {
        reverbSize = verb.a.value;
        reverbDamp = verb.b.value;
        reverb.setParameters (reverbParameters (reverbSize, reverbDamp));
    }

    for (int i = 0; i < n; ++i)
    {
        // PITCH: the shifted signal against the dry, as MIX says.
        float l = dryL[i], r = dryR[i];
        if (const float w = kind (SingleKind::pitch).on.next(); w > 0.0f)
        {
            l = blend (l, shiftedL[i], w);
            r = blend (r, shiftedR[i], w);
        }

        // DRIVE: the tanh with gain compensation, crossfaded in so 0 is a true bypass;
        // TONE tilts the saturated signal before that crossfade; MIX and on after it.
        {
            auto& k = kind (SingleKind::drive);
            const float on = k.on.next(), d = k.amount.next(), tone = k.a.next(), mix = k.b.next();
            if (on > 0.0f && d > 1e-4f)
            {
                const float g = 1.0f + 15.0f * d * d;
                const float comp = 1.0f / std::sqrt (g);
                float sl = std::tanh (g * l) * comp, sr = std::tanh (g * r) * comp;
                if (tone != tiltTone)
                    updateTilt (tone);
                const float lowL = tilt[0].low (sl, tiltG), lowR = tilt[1].low (sr, tiltG);
                if (tone != 0.0f)
                {
                    sl = tiltLow * lowL + tiltHigh * (sl - lowL);
                    sr = tiltLow * lowR + tiltHigh * (sr - lowR);
                }
                const float weight = on * mix;
                l = blend (l, l + d * (sl - l), weight);
                r = blend (r, r + d * (sr - r), weight);
            }
        }

        // CRUSH: the crusher, RATE weighing its rate half against its bits half.
        {
            auto& k = kind (SingleKind::crush);
            const float on = k.on.next(), c = k.amount.next(), rate = k.a.next(), mix = k.b.next();
            if (on > 0.0f && c > 1e-4f)
            {
                const float rateAmount = c * std::min (1.0f, 2.0f * rate), bitAmount = c * std::min (1.0f, 2.0f * (1.0f - rate));
                const float weight = on * mix;
                l = blend (l, crusher[0].process (l, rateAmount, bitAmount), weight);
                r = blend (r, crusher[1].process (r, rateAmount, bitAmount), weight);
            }
        }

        // FILTER: the SVF, its coefficient every 32 samples. It comes in from where the
        // signal is (a low-pass holding it, a high-pass at rest), so turning the knob never clicks.
        {
            auto& k = kind (SingleKind::filter);
            const float on = k.on.next(), f = k.amount.next(), reso = k.a.next(), motion = k.b.next();
            const bool active = on > 0.0f && std::abs (f) > 1e-4f;
            if (active && ! filterActive)
            {
                svf[0].reset();
                svf[1].reset();
                if (f < 0)
                {
                    svf[0].ic2 = l;
                    svf[1].ic2 = r;
                }
                filterCountdown = 0;
            }
            filterActive = active;
            if (active)
            {
                if (--filterCountdown <= 0)
                {
                    filterCountdown = 32;
                    updateFilter (f, reso, motion, lfo[i]);
                }
                float low, high;
                svf[0].process (l, filterG, filterK, low, high);
                const float fl = filterIsHigh > 0 ? high : low;
                svf[1].process (r, filterG, filterK, low, high);
                const float fr = filterIsHigh > 0 ? high : low;
                l = blend (l, fl, on);
                r = blend (r, fr, on);
            }
        }

        // PUNCH: the transient shaper, its times scaled by SPEED, SUSTAIN on the tail.
        {
            auto& k = kind (SingleKind::punch);
            const float on = k.on.next(), p = k.amount.next(), speed = k.a.next(), sustain = k.b.next();
            if (speed != shaperSpeed)
            {
                shaperSpeed = speed;
                shaper.setScale (sampleRate, std::pow (4.0, 1.0 - 2.0 * speed));
            }
            const float shaped = shaper.gainFor (std::max (std::abs (l), std::abs (r)), p, sustain);
            if (on > 0.0f && (std::abs (p) > 1e-3f || std::abs (sustain) > 1e-3f))
            {
                l = blend (l, l * shaped, on);
                r = blend (r, r * shaped, on);
            }
        }

        // PAN: WIDTH on mid and side, then the balance at the knob plus AUTO's sine.
        {
            auto& k = kind (SingleKind::pan);
            const float on = k.on.next(), pn = k.amount.next(), width = k.a.next(), depth = k.b.next();
            if (on > 0.0f)
            {
                float wl = l, wr = r;
                if (width != 1.0f)
                {
                    const float mid = 0.5f * (l + r), side = 0.5f * (l - r) * width;
                    wl = mid + side;
                    wr = mid - side;
                }
                const float p = depth != 0.0f ? std::clamp (pn + depth * lfo[i], -1.0f, 1.0f) : pn;
                const float gl = p > 0 ? std::cos (p * (float) dsp::kPi * 0.5f) : 1.0f;
                const float gr = p < 0 ? std::cos (-p * (float) dsp::kPi * 0.5f) : 1.0f;
                l = blend (l, wl * gl, on);
                r = blend (r, wr * gr, on);
            }
        }

        // DELAY: a send into the line and its tap back on top. Off and faded out, the line empties.
        {
            const float on = echo.on.next(), send = echo.amount.next(), feedback = echo.b.next();
            if (echo.on.target == 0.0f && on < kDelayOffBelow)
                clearLine();
            else
                delayStep (l, r, on, send, feedback);
        }

        // VERB: scale the reverb return by the send amount.
        const float vOn = verb.on.next(), v = verb.amount.next();
        verb.a.next();
        verb.b.next();
        sendL[i] = l * v;
        sendR[i] = r * v;
        verbOn[i] = vOn;
        outL[i] = l;
        outR[i] = r;
    }

    if (! verbRuns)
    {
        if (! reverbQuiet)
        {
            reverb.reset();
            reverbQuiet = true;
        }
        return;
    }
    reverbQuiet = false;
    reverb.processStereo (sendL, sendR, n);
    for (int i = 0; i < n; ++i)
    {
        outL[i] += verbOn[i] == 1.0f ? sendL[i] : verbOn[i] * sendL[i];
        outR[i] += verbOn[i] == 1.0f ? sendR[i] : verbOn[i] * sendR[i];
    }
}

} // namespace dfx
