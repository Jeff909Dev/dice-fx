// The host parameters (shared/contract.ts § Host parameters): the APVTS layout is PARAMS, in order,
// with the ranges, defaults and choices of the table (shared/golden/params.json pins the table
// itself), and what a host shows for each value.

#include "Harness.h"
#include "Test.h"

using namespace dfx;

TEST_CASE ("params: the APVTS has every parameter of the table, in host order, at its default")
{
    dfxtest::Host host;
    const auto& params = host.getParameters();
    CHECK_EQ (params.size(), (int) paramSpecs().size());
    for (int i = 0; i < params.size() && i < (int) paramSpecs().size(); ++i)
    {
        const auto& spec = paramSpecs()[(size_t) i];
        auto* p = dynamic_cast<juce::RangedAudioParameter*> (params[i]);
        CHECK (p != nullptr);
        if (p == nullptr)
            continue;
        CHECK_EQ (p->getParameterID().toStdString(), spec.id);
        CHECK_EQ (p->getName (64).toStdString(), spec.name);
        CHECK_EQ (p->getVersionHint(), 1);
        CHECK_NEAR (p->getNormalisableRange().start, spec.min, 1e-6);
        CHECK_NEAR (p->getNormalisableRange().end, spec.max, 1e-6);
        CHECK_NEAR (p->convertFrom0to1 (p->getValue()), spec.def, 1e-6);
        CHECK_NEAR (host.state.apvts.getRawParameterValue (spec.id)->load(), spec.def, 1e-6);
    }
}

TEST_CASE ("params: 49 parameters, 4 global, 28 SINGLE and 17 STEP; every id is unique")
{
    const auto& specs = paramSpecs();
    CHECK_EQ (specs.size(), (size_t) 49);
    std::set<std::string> ids;
    int single = 0, step = 0;
    for (const auto& s : specs)
    {
        ids.insert (s.id);
        single += findParam (s.id) != nullptr && s.id.find ('.') != std::string::npos && s.id.rfind ("step.", 0) != 0;
        step += s.id.rfind ("step.", 0) == 0;
    }
    CHECK_EQ (ids.size(), specs.size());
    CHECK_EQ (single, 28);
    CHECK_EQ (step, 17);
}

TEST_CASE ("params: a host shows each value with its unit, and BYPASS is the host's bypass")
{
    const auto text = [] (const char* id, double v) { return displayValue (*findParam (id), v).toStdString(); };
    CHECK_EQ (text ("pitch.amount", 3), std::string ("+3 st"));
    CHECK_EQ (text ("pitch.amount", -12), std::string ("-12 st"));
    CHECK_EQ (text ("pitch.amount", 0), std::string ("0 st"));
    CHECK_EQ (text ("pitch.a", -12.5), std::string ("-12.5 ct"));
    CHECK_EQ (text ("drive.amount", 0.42), std::string ("42 %"));
    CHECK_EQ (text ("filter.amount", -0.35), std::string ("-35"));
    CHECK_EQ (text ("filter.amount", 0), std::string ("0"));
    CHECK_EQ (text ("pan.a", 1.6), std::string ("1.60x"));
    CHECK_EQ (text ("output", -6), std::string ("-6.0 dB"));
    CHECK_EQ (text ("mode", 1), std::string ("STEP FX"));
    CHECK_EQ (text ("step.echo.option", 2), std::string ("3/16"));
    CHECK_EQ (text ("bypass", 1), std::string ("ON"));
}
