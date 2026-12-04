#include "Presets.h"

#include <BinaryData.h>

#include <cmath>

namespace dfx
{

namespace
{
    std::vector<Preset> parsePresets()
    {
        const auto json = juce::JSON::parse (juce::String::fromUTF8 (BinaryData::presets_json, BinaryData::presets_jsonSize));
        std::vector<Preset> out;
        if (const auto* list = json["presets"].getArray())
            for (const auto& p : *list)
            {
                Preset preset { p["name"].toString().toStdString(), p["description"].toString().toStdString(), defaultSingle() };
                for (size_t k = 0; k < kSingleSpecs.size(); ++k)
                {
                    const auto& given = p["single"][kSingleSpecs[k].id];
                    auto& slot = preset.single[k];
                    if (given["on"].isBool())
                        slot.on = (bool) given["on"];
                    for (auto [key, value] : { std::pair { "amount", &slot.amount }, std::pair { "a", &slot.a }, std::pair { "b", &slot.b } })
                        if (const auto& v = given[key]; v.isDouble() || v.isInt() || v.isInt64())
                            *value = (double) v;
                }
                out.push_back (std::move (preset));
            }
        return out;
    }
}

const std::vector<Preset>& factoryPresets()
{
    static const std::vector<Preset> presets = parsePresets();
    return presets;
}

const Preset* findPreset (std::string_view name)
{
    for (const auto& p : factoryPresets())
        if (p.name == name)
            return &p;
    return nullptr;
}

bool sameChain (const SingleFx& a, const SingleFx& b)
{
    const auto near = [] (double x, double y) { return std::abs (x - y) <= 1e-6; };
    for (size_t k = 0; k < a.size(); ++k)
        if (a[k].on != b[k].on || ! near (a[k].amount, b[k].amount) || ! near (a[k].a, b[k].a) || ! near (a[k].b, b[k].b))
            return false;
    return true;
}

} // namespace dfx
