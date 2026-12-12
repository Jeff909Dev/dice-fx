#pragma once

#include <algorithm>

namespace dfx
{
struct BuildMacro
{
    double filter, noise, roll;
    int cycles;
    double verb, pitch;
};

/** shared/build.ts, before the levers. */
inline BuildMacro buildMacro (double b)
{
    const auto clamp = [] (double x) { return std::clamp (x, 0.0, 1.0); };
    const double pitch = clamp (4 * b - 3);
    return { b, clamp ((b - 0.25) / 0.75), clamp (2 * b - 1),
             b < 0.7 ? 1 : b < 0.85 ? 2 : b < 0.95 ? 4 : 8, 0.6 * b * b, 12 * pitch * pitch };
}
} // namespace dfx
