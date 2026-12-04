#pragma once

// The incoming audio's recent past, stereo, by absolute sample index (shared/contract.ts § STEP,
// "Where the output reads"). Sample i is the i-th the plugin received since prepare. A read of a
// sample not received yet, never received, or overwritten is silence. prepare() allocates;
// nothing else does.

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <vector>

namespace dfx
{

class Capture
{
public:
    /** Room for at least `samples`. Not on the audio thread. */
    void prepare (std::int64_t samples)
    {
        std::int64_t size = 1;
        while (size < samples)
            size <<= 1;
        left.assign ((size_t) size, 0.0f);
        right.assign ((size_t) size, 0.0f);
        mask = size - 1;
        received = 0;
    }

    /** Nothing received. */
    void reset()
    {
        std::fill (left.begin(), left.end(), 0.0f);
        std::fill (right.begin(), right.end(), 0.0f);
        received = 0;
    }

    void push (float l, float r)
    {
        left[(size_t) (received & mask)] = l;
        right[(size_t) (received & mask)] = r;
        ++received;
    }

    /** The index the next push gets. */
    std::int64_t size() const { return received; }

    void at (std::int64_t i, float& l, float& r) const
    {
        if (i < 0 || i >= received || received - i > mask + 1)
        {
            l = r = 0;
            return;
        }
        l = left[(size_t) (i & mask)];
        r = right[(size_t) (i & mask)];
    }

    /** Linearly interpolate between adjacent samples. */
    void read (double p, float& l, float& r) const
    {
        const double floored = std::floor (p);
        const auto i0 = (std::int64_t) floored;
        const auto f = (float) (p - floored);
        at (i0, l, r);
        if (f == 0.0f)
            return;
        float l1, r1;
        at (i0 + 1, l1, r1);
        l += f * (l1 - l);
        r += f * (r1 - r);
    }

private:
    std::vector<float> left, right;
    std::int64_t mask = 0, received = 0;
};

} // namespace dfx
