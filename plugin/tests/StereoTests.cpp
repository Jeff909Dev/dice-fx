// The spectrogram's side (shared/contract.ts § The spectrogram): what PAN and WIDTH do shows in the
// real engine's frames. The mid, (L + R) / 2, barely moves under them: WIDTH leaves it as it is
// and a pan only dips it. The side, (L - R) / 2 on the same bands, is where they show.

#include "Audio.h"
#include "Test.h"

#include "../src/bridge/Contract.h"

#include <algorithm>
#include <cstdio>
#include <map>
#include <numeric>

using namespace dfxtest;

namespace
{
    constexpr double kRate = 48000;

    void report (const std::string& line) { std::printf ("    %s\n", line.c_str()); }

    /** The output's side and its side over its mid, in dB, averaged over the bands from 200 Hz to
        10 kHz, in one frame every 4096 samples from 1 s on (the latency played out). */
    struct Reading
    {
        std::vector<double> side, sideOverMid;
        double mean (const std::vector<double>& x) const { return std::accumulate (x.begin(), x.end(), 0.0) / (double) x.size(); }
    };

    Reading read (const std::map<std::string, double>& params, const Stereo& in)
    {
        Plugin p;
        for (const auto& [id, value] : params)
            p.set (id, value);
        p.prepare (kRate);
        const auto edges = dfx::spectrum::bandEdges();
        Reading r;
        p.play (in, 512, Timeline::at (124), [&] (long at) {
            if (at < 48000 || at % 4096 != 0)
                return;
            const auto frame = p->takeFrame();
            double side = 0, over = 0;
            int bands = 0;
            for (size_t k = 0; k < (size_t) dfx::spectrum::kBands; ++k)
                if (const double hz = std::sqrt (edges[k] * edges[k + 1]); hz >= 200 && hz <= 10000)
                {
                    side += frame.output.side[k];
                    over += frame.output.side[k] - frame.output.bands[k];
                    ++bands;
                }
            r.side.push_back (side / bands);
            r.sideOverMid.push_back (over / bands);
        });
        return r;
    }
}

TEST_CASE ("stereo: WIDTH 0, 1 and 2 give the output's side three levels: the floor, about the mid, about 6 dB over it")
{
    const auto in = noise (6 * (size_t) kRate, 0.3, 11);   // independent sides: the side as loud as the mid
    const auto mono = read ({ { "pan.a", 0 } }, in), as = read ({}, in), wide = read ({ { "pan.a", 2 } }, in);
    report ("WIDTH 0: side " + std::to_string (mono.mean (mono.side)) + " dB; WIDTH 1: side over mid " + std::to_string (as.mean (as.sideOverMid))
            + " dB; WIDTH 2: " + std::to_string (wide.mean (wide.sideOverMid)) + " dB");
    CHECK (mono.mean (mono.side) <= -85);
    CHECK_NEAR (as.mean (as.sideOverMid), 0, 1.5);
    CHECK_NEAR (wide.mean (wide.sideOverMid), 6, 1.5);
}

TEST_CASE ("stereo: PAN shows in the side: a mono input centred has none, hard left as much as its mid, and AUTO sweeps it once a bar")
{
    const auto in = noise (6 * (size_t) kRate, 0.3, 12, true);
    const auto centred = read ({}, in), left = read ({ { "pan.amount", -1 } }, in), autoPan = read ({ { "pan.b", 1 } }, in);
    const auto [lo, hi] = std::minmax_element (autoPan.sideOverMid.begin(), autoPan.sideOverMid.end());
    report ("PAN centred: side " + std::to_string (centred.mean (centred.side)) + " dB; hard left: side over mid " + std::to_string (left.mean (left.sideOverMid))
            + " dB; AUTO: side over mid from " + std::to_string (*lo) + " to " + std::to_string (*hi) + " dB");
    CHECK (centred.mean (centred.side) <= -85);
    CHECK_NEAR (left.mean (left.sideOverMid), 0, 1.5);
    CHECK (*hi >= -3);
    CHECK (*hi - *lo >= 20);
}

TEST_CASE ("stereo: dfx_spectrum carries each side's side as 64 whole dB, as its bands")
{
    Plugin p;
    p.prepare (kRate);
    p.play (noise (24000, 0.3, 13), 512, Timeline::at (124));
    const auto sent = dfx::bridge::toVar (p->takeFrame());
    for (const char* which : { "input", "output" })
    {
        const auto* side = sent[which]["side"].getArray();
        CHECK (side != nullptr);
        CHECK_EQ (side != nullptr ? side->size() : 0, dfx::spectrum::kBands);
        if (side != nullptr)
            for (const auto& b : *side)
                CHECK (b.isInt() && (int) b >= dfx::spectrum::kFloorDb && (int) b <= dfx::spectrum::kCeilDb);
    }
}
