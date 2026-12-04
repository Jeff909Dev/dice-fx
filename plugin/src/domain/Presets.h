#pragma once

// The factory presets (shared/contract.ts § Presets): shared/presets.json, embedded as BinaryData,
// each resolved to the whole SINGLE chain as shared/presets.ts resolvePreset does.

#include "Params.h"

#include <string>
#include <string_view>
#include <vector>

namespace dfx
{

/** DEFAULT_PRESET: a fresh instance's chain. */
inline constexpr const char* kDefaultPreset = "INIT";

struct Preset
{
    std::string name;
    std::string description;
    /** What the preset gives, the rest at its spec's defaults. */
    SingleFx single;
};

/** shared/presets.json, in its order. */
const std::vector<Preset>& factoryPresets();
/** By exact name; nullptr when there is none. */
const Preset* findPreset (std::string_view name);
/** sameChain: equal to within float noise (1e-6), on alike. */
bool sameChain (const SingleFx& a, const SingleFx& b);

} // namespace dfx
