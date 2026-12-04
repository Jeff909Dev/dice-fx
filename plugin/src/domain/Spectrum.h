#pragma once

// The spectrogram's bands and levels, and the meter's rule (shared/contract.ts § The spectrogram;
// shared/spectrum.ts and shared/meter.ts). shared/golden/spectrum-bands.json, spectrum-db.json and
// level-db.json pin them against the TypeScript.

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>

namespace dfx
{

namespace spectrum
{
    inline constexpr int kBands = 64;
    inline constexpr double kMinHz = 30, kMaxHz = 20000;
    inline constexpr int kFps = 30;
    inline constexpr double kWindowSeconds = 0.085;
    inline constexpr int kFloorDb = -90, kCeilDb = 0;

    /** spectrumEdges: the kBands + 1 edges, log-spaced. */
    inline std::array<double, kBands + 1> bandEdges()
    {
        std::array<double, kBands + 1> edges {};
        for (int k = 0; k <= kBands; ++k)
            edges[(size_t) k] = kMinHz * std::pow (kMaxHz / kMinHz, (double) k / kBands);
        return edges;
    }

    /** spectrumDb: 10·log10, floor(x + 0.5), inside kFloorDb..kCeilDb. */
    inline int db (double power)
    {
        if (! (power > 0))
            return kFloorDb;
        return std::clamp ((int) std::floor (10.0 * std::log10 (power) + 0.5), kFloorDb, kCeilDb);
    }

    /** The FFT's order: the smallest power of two at or over kWindowSeconds of the rate (4096 at 44.1 and 48 kHz). */
    inline int fftOrder (double sampleRate)
    {
        int order = 8;
        while ((double) (1 << order) < kWindowSeconds * sampleRate && order < 16)
            ++order;
        return order;
    }

    /** SpectrumSide: kBands levels of the mid, the same of the side, and the waveform column since the last frame. */
    struct Side
    {
        std::array<int, kBands> bands {};
        /** (L - R) / 2 on the same bands, by the same law: where PAN and WIDTH show. */
        std::array<int, kBands> side {};
        float min = 0, max = 0, rms = 0;
    };

    struct Frame
    {
        Side input, output;
        /** Where the output window's centre played, on the delayed timeline; none before anything played. */
        std::optional<double> ppq;
    };
}

/** LEVEL_FLOOR_DB. */
inline constexpr double kLevelFloorDb = -60;

/** levelDb of shared/meter.ts: 20·log10, rounded half up to 0.1 dB, never under kLevelFloorDb. */
inline double levelDb (double amplitude)
{
    if (! (amplitude > 0))
        return kLevelFloorDb;
    return std::max (kLevelFloorDb, std::floor (200.0 * std::log10 (amplitude) + 0.5) / 10.0);
}

} // namespace dfx
