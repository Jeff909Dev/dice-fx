#include "Analyser.h"

#include <cmath>
#include <cstring>
#include <limits>

namespace dfx
{

namespace
{
    constexpr float kNone = std::numeric_limits<float>::infinity();

    float sumOf (std::uint64_t word) noexcept
    {
        const auto bits = (std::uint32_t) word;
        float sum;
        std::memcpy (&sum, &bits, sizeof sum);
        return sum;
    }

    std::uint64_t pack (float sum, std::uint32_t count) noexcept
    {
        std::uint32_t bits;
        std::memcpy (&bits, &sum, sizeof bits);
        return ((std::uint64_t) count << 32) | bits;
    }
}

Analyser::Analyser() : ring (kRingSize, 0.0f), sideRing (kRingSize, 0.0f), ppqRing (kRingSize, 0.0)
{
    lowest = kNone;
    highest = -kNone;
}

void Analyser::prepare (double sampleRate) noexcept
{
    rate.store (sampleRate, std::memory_order_relaxed);
}

void Analyser::push (const float* left, const float* right, int samples, const double* ppq) noexcept
{
    if (samples <= 0)
        return;
    float lo = kNone, hi = -kNone, squares = 0;
    const auto start = written.load (std::memory_order_relaxed);
    for (int i = 0; i < samples; ++i)
    {
        const float l = left[i], r = right[i];
        ring[(start + (std::uint32_t) i) & (kRingSize - 1)] = 0.5f * (l + r);
        sideRing[(start + (std::uint32_t) i) & (kRingSize - 1)] = 0.5f * (l - r);
        lo = std::min ({ lo, l, r });
        hi = std::max ({ hi, l, r });
        squares += l * l + r * r;
    }
    if (ppq != nullptr)
    {
        for (int i = 0; i < samples; ++i)
            ppqRing[(start + (std::uint32_t) i) & (kRingSize - 1)] = ppq[i];
        timed.store (true, std::memory_order_relaxed);
    }
    written.store (start + (std::uint32_t) samples, std::memory_order_release);

    float was = lowest.load (std::memory_order_relaxed);
    while (lo < was && ! lowest.compare_exchange_weak (was, lo, std::memory_order_relaxed))
    {
    }
    was = highest.load (std::memory_order_relaxed);
    while (hi > was && ! highest.compare_exchange_weak (was, hi, std::memory_order_relaxed))
    {
    }
    auto word = energy.load (std::memory_order_relaxed);
    for (;;)
    {
        const auto count = (std::uint32_t) (word >> 32);
        // Nobody took for hours (no editor open): start again from this block.
        const bool full = (std::uint64_t) count + 2u * (std::uint64_t) samples > (1ull << 31);
        const auto next = pack ((full ? 0.0f : sumOf (word)) + squares, (full ? 0u : count) + 2u * (std::uint32_t) samples);
        if (energy.compare_exchange_weak (word, next, std::memory_order_relaxed))
            break;
    }
}

void Analyser::plan (double sampleRate)
{
    plannedRate = sampleRate;
    order = spectrum::fftOrder (sampleRate);
    const int n = 1 << order;
    fft = std::make_unique<juce::dsp::FFT> (order);
    window.resize ((size_t) n);
    work.assign (2 * (size_t) n, 0.0f);
    double squares = 0;
    for (int i = 0; i < n; ++i)
    {
        window[(size_t) i] = (float) (0.5 - 0.5 * std::cos (2.0 * juce::MathConstants<double>::pi * i / n));
        squares += (double) window[(size_t) i] * window[(size_t) i];
    }
    scale = 4.0 / (n * squares);

    const auto edges = spectrum::bandEdges();
    const double binHz = sampleRate / n;
    for (size_t k = 0; k < bins.size(); ++k)
    {
        auto& b = bins[k];
        b.first = (int) std::ceil (edges[k] / binHz);
        b.last = std::min ((int) std::ceil (edges[k + 1] / binHz) - 1, n / 2);
        if (b.last < b.first)
            b.first = b.last = (int) std::lround (std::sqrt (edges[k] * edges[k + 1]) / binHz);
        if (b.first > n / 2)
            b.first = b.last = -1;   // above Nyquist: the floor
    }
}

std::array<int, spectrum::kBands> Analyser::levels (const std::vector<float>& source, std::uint32_t end)
{
    const int n = 1 << order;
    for (int i = 0; i < n; ++i)
        work[(size_t) i] = source[(end - (std::uint32_t) n + (std::uint32_t) i) & (kRingSize - 1)] * window[(size_t) i];
    std::array<int, spectrum::kBands> out {};
    // A silent window (including the side of a mono signal) is already at the floor in every band.
    if (std::all_of (work.begin(), work.begin() + n, [] (float sample) { return sample == 0.0f; }))
    {
        out.fill (spectrum::kFloorDb);
        return out;
    }
    std::fill (work.begin() + n, work.end(), 0.0f);
    fft->performFrequencyOnlyForwardTransform (work.data(), true);
    for (size_t k = 0; k < bins.size(); ++k)
    {
        double power = 0;
        for (int j = bins[k].first; j >= 0 && j <= bins[k].last; ++j)
            power += (double) work[(size_t) j] * work[(size_t) j];
        out[k] = spectrum::db (power * scale);
    }
    return out;
}

spectrum::Side Analyser::take (std::optional<double>* centrePpq)
{
    spectrum::Side side;
    if (const double sampleRate = rate.load (std::memory_order_relaxed); sampleRate != plannedRate)
        plan (sampleRate);
    const int n = 1 << order;
    const auto end = written.load (std::memory_order_acquire);
    if (centrePpq != nullptr)
        *centrePpq = timed.load (std::memory_order_relaxed) ? std::optional<double> (ppqRing[(end - (std::uint32_t) n / 2) & (kRingSize - 1)])
                                                             : std::nullopt;
    side.bands = levels (ring, end);
    side.side = levels (sideRing, end);

    const auto word = energy.exchange (0, std::memory_order_relaxed);
    const float lo = lowest.exchange (kNone, std::memory_order_relaxed);
    const float hi = highest.exchange (-kNone, std::memory_order_relaxed);
    if (const auto count = (std::uint32_t) (word >> 32); count > 0 && lo <= hi)
    {
        side.min = lo;
        side.max = hi;
        side.rms = std::sqrt (std::max (0.0f, sumOf (word)) / (float) count);
    }
    return side;
}

} // namespace dfx
