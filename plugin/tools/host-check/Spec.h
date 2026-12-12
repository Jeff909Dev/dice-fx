#pragma once

#include <juce_core/juce_core.h>

namespace dfxhost
{
// A parameter of shared/golden/params.json, normalized as the host sees it.

struct Spec
{
    juce::String id, name, type;
    double min = 0, max = 1, def = 0, step = 0;
    int choices = 0;

    double normalized (double v) const
    {
        if (type == "bool")
            return v;
        if (type == "choice")
            return v / (choices - 1);
        return (v - min) / (max - min);
    }

    /** A value other than the default, on the parameter's grid. */
    double otherThanDefault() const
    {
        if (type == "bool")
            return 1 - def;
        if (type == "choice")
            return normalized (std::fmod (def + 1, choices));
        double v = min + (def - min > 0.5 * (max - min) ? 0.3 : 0.7) * (max - min);
        if (step > 0)
            v = min + std::round ((v - min) / step) * step;
        return normalized (v);
    }
};

inline std::vector<Spec> readGolden (const juce::File& file)
{
    std::vector<Spec> specs;
    const auto json = juce::JSON::parse (file);
    for (const auto& p : *json["cases"][0]["expected"].getArray())
    {
        Spec s;
        s.id = p["id"].toString();
        s.name = p["name"].toString();
        s.type = p["type"].toString();
        s.def = p["default"];
        if (s.type == "float" || s.type == "int")
        {
            s.min = p["min"];
            s.max = p["max"];
            s.step = p["step"];
        }
        if (s.type == "choice")
            s.choices = p["choices"].getArray()->size();
        specs.push_back (s);
    }
    return specs;
}

} // namespace dfxhost
