// DiceFxHostCheck: loads the built VST3 the way a DAW does and checks what Live relies on.
// npm run host:check builds and runs it (plugin/scripts/host-check.mjs, which draws the table).
//
//   DiceFxHostCheck <name>.vst3 <shared/golden/params.json>
//
// It hosts through JUCE's headless VST3 format: the hosted instance has no editor (createEditor
// returns nullptr), so no window can exist, and the last check counts this process's windows.
// Every check runs at 44.1 and 48 kHz, in blocks of 512 and of 333 samples, on a transport that
// plays from ppq 0 at 124 BPM, with parameters moved through the host as automation moves them.
// Prints one JSON object per check and configuration: { check, config, ok, value }. Exits 1 when
// any check fails.

#include <juce_audio_processors_headless/juce_audio_processors_headless.h>

#include <CoreGraphics/CoreGraphics.h>
#include <unistd.h>

#include <iostream>
#include <map>
#include <set>

namespace
{
constexpr double kBpm = 124;
constexpr float kSilent = 1.0e-6f;   // -120 dBFS: below it, a sample counts as nothing

/** PITCH's latency (docs/architecture.md § Latency): presetDefault's inputLatency() + outputLatency(). */
int expectedLatency (double rate)
{
    return rate == 44100 ? 5292 : rate == 48000 ? 5760 : -1;
}

int failures = 0;

void report (const juce::String& check, const juce::String& config, bool ok, const juce::String& value)
{
    auto* row = new juce::DynamicObject();
    row->setProperty ("check", check);
    row->setProperty ("config", config);
    row->setProperty ("ok", ok);
    row->setProperty ("value", value);
    std::cout << juce::JSON::toString (juce::var (row), true) << std::endl;
    failures += ok ? 0 : 1;
}

juce::String db (float gain)
{
    return gain <= 0 ? "-inf dB" : juce::String (juce::Decibels::gainToDecibels (gain, -400.0f), 1) + " dB";
}

/** The host's transport: playing from ppq 0 at kBpm, in 4/4. */
struct Transport final : juce::AudioPlayHead
{
    double rate = 44100;
    juce::int64 sample = 0;

    juce::Optional<PositionInfo> getPosition() const override
    {
        const double ppq = (double) sample * kBpm / (60.0 * rate);
        PositionInfo p;
        p.setTimeInSamples (sample);
        p.setTimeInSeconds ((double) sample / rate);
        p.setBpm (kBpm);
        p.setTimeSignature (TimeSignature { 4, 4 });
        p.setPpqPosition (ppq);
        p.setPpqPositionOfLastBarStart (std::floor (ppq / 4) * 4);
        p.setIsPlaying (true);
        return p;
    }
};

struct Config
{
    double rate;
    int block;

    juce::String name() const { return juce::String (rate / 1000.0, 1) + " kHz · " + juce::String (block); }
};

/** A plugin instance as a DAW holds it: loaded from the bundle, its buses on, prepared, on a transport. */
struct Hosted
{
    std::unique_ptr<juce::AudioPluginInstance> plugin;
    Transport transport;
    juce::PluginDescription description;
    juce::String error;

    Hosted (const juce::File& bundle, const Config& config)
    {
        juce::VST3PluginFormatHeadless format;
        juce::OwnedArray<juce::PluginDescription> found;
        format.findAllTypesForFile (found, bundle.getFullPathName());
        if (found.isEmpty())
        {
            error = "no VST3 in " + bundle.getFullPathName();
            return;
        }
        description = *found[0];
        plugin = format.createInstanceFromDescription (description, config.rate, config.block, error);
        if (plugin == nullptr)
            return;
        transport.rate = config.rate;
        plugin->setPlayHead (&transport);
        plugin->enableAllBuses();
        plugin->prepareToPlay (config.rate, config.block);
    }

    ~Hosted()
    {
        if (plugin != nullptr)
            plugin->releaseResources();
    }

    /** The host's parameter for one of the plugin's ids: JUCE's VST3 wrapper gives each id this ParamID. */
    juce::AudioProcessorParameter* param (const juce::String& id) const
    {
        const auto vstId = juce::String (juce::VST3ClientExtensions::convertJuceParameterId (id, true));
        for (auto* p : plugin->getParameters())
            if (auto* hosted = dynamic_cast<juce::HostedAudioProcessorParameter*> (p); hosted != nullptr && hosted->getParameterID() == vstId)
                return p;
        return nullptr;
    }

    /** Plays `in` from ppq 0 in blocks of `block`, as a host does: `before` runs before each block,
        with the block's first sample, and moves parameters as automation would. */
    juce::AudioBuffer<float> play (const juce::AudioBuffer<float>& in, int block, const std::function<void (int)>& before = {})
    {
        juce::AudioBuffer<float> out (2, in.getNumSamples()), buffer (2, block);
        juce::MidiBuffer midi;
        for (int s = 0; s < in.getNumSamples(); s += block)
        {
            const int n = std::min (block, in.getNumSamples() - s);
            if (before)
                before (s);
            juce::AudioBuffer<float> view (buffer.getArrayOfWritePointers(), 2, n);
            for (int c = 0; c < 2; ++c)
                view.copyFrom (c, 0, in, c, s, n);
            transport.sample = s;
            plugin->processBlock (view, midi);
            for (int c = 0; c < 2; ++c)
                out.copyFrom (c, s, view, c, 0, n);
        }
        return out;
    }
};

juce::AudioBuffer<float> impulses (int length, const std::vector<int>& at)
{
    juce::AudioBuffer<float> b (2, length);
    b.clear();
    for (int a : at)
        for (int c = 0; c < 2; ++c)
            b.setSample (c, a, 1.0f);
    return b;
}

float level (const juce::AudioBuffer<float>& b, int i)
{
    return std::max (std::abs (b.getSample (0, i)), std::abs (b.getSample (1, i)));
}

/** The loudest sample's level in [from, to). */
float peak (const juce::AudioBuffer<float>& b, int from, int to)
{
    float p = 0;
    for (int i = from; i < std::min (to, b.getNumSamples()); ++i)
        p = std::max (p, level (b, i));
    return p;
}

/** Where each impulse came out: the centre of the output's energy over [at + from, at + to), whose
    width the caller keeps under the impulses' spacing, so each window holds one impulse. An impulse
    that comes out as an impulse is centred on its sample; one through PITCH comes out as a short
    pulse whose phase the shifter turns, so its loudest sample can be either neighbour of its centre,
    while its centre of energy stays put. -1 when the window is silent. */
std::vector<double> delays (const juce::AudioBuffer<float>& out, const std::vector<int>& at, int from, int to)
{
    std::vector<double> d;
    for (int a : at)
    {
        double energy = 0, moment = 0;
        for (int i = std::max (0, a + from); i < std::min (a + to, out.getNumSamples()); ++i)
        {
            const double e = juce::square ((double) out.getSample (0, i)) + juce::square ((double) out.getSample (1, i));
            energy += e;
            moment += e * (i - a);
        }
        d.push_back (energy > 0 ? moment / energy : -1);
    }
    return d;
}

/** Every delay rounds to `x`: within half a sample, so a latency off by one sample fails. */
bool allEqual (const std::vector<double>& v, int x)
{
    return ! v.empty() && std::all_of (v.begin(), v.end(), [x] (double d) { return std::abs (d - x) <= 0.5; });
}

juce::String describe (const std::vector<double>& v)
{
    if (v.empty())
        return "nothing";
    std::map<long, int> counts;
    for (double d : v)
        ++counts[std::lround (d)];
    juce::StringArray parts;
    for (auto [d, n] : counts)
        parts.add (juce::String (d) + " x" + juce::String (n));
    return parts.joinIntoString (", ");
}

// ==============================================================================
// The state as the host keeps it: VST3PluginState > IComponent (base64) holds the plugin's own
// state, the APVTS tree as XML with the step grid as JSON in its `grid` property.

std::unique_ptr<juce::XmlElement> pluginXml (const juce::MemoryBlock& hostState)
{
    const auto head = juce::AudioProcessor::getXmlFromBinary (hostState.getData(), (int) hostState.getSize());
    const auto* component = head != nullptr ? head->getChildByName ("IComponent") : nullptr;
    juce::MemoryBlock block;
    if (component == nullptr || ! block.fromBase64Encoding (component->getAllSubText()))
        return {};
    return juce::AudioProcessor::getXmlFromBinary (block.getData(), (int) block.getSize());
}

/** The host's state with the plugin's grid replaced: what a Live set saved with that grid carries. */
juce::MemoryBlock withGrid (const juce::MemoryBlock& hostState, const juce::String& grid)
{
    auto head = juce::AudioProcessor::getXmlFromBinary (hostState.getData(), (int) hostState.getSize());
    auto xml = pluginXml (hostState);
    auto* component = head != nullptr ? head->getChildByName ("IComponent") : nullptr;
    if (xml == nullptr || component == nullptr)
        return {};
    xml->setAttribute ("grid", grid);
    juce::MemoryBlock block, out;
    juce::AudioProcessor::copyXmlToBinary (*xml, block);
    component->deleteAllTextElements();
    component->addTextElement (block.toBase64Encoding());
    juce::AudioProcessor::copyXmlToBinary (*head, out);
    return out;
}

juce::String savedGrid (juce::AudioPluginInstance& plugin)
{
    juce::MemoryBlock state;
    plugin.getStateInformation (state);
    const auto xml = pluginXml (state);
    return xml != nullptr ? juce::JSON::toString (juce::JSON::parse (xml->getStringAttribute ("grid")), true) : juce::String ("no state");
}

juce::String gridJson (int steps, const juce::String& rate, const std::map<juce::String, std::vector<int>>& rows)
{
    auto* r = new juce::DynamicObject();
    for (const auto* kind : { "repeat", "reverse", "tape", "gate", "filter", "crush", "echo", "verb" })
    {
        juce::Array<juce::var> list;
        if (auto it = rows.find (kind); it != rows.end())
            for (int s : it->second)
                list.add (s);
        r->setProperty (kind, list);
    }
    auto* g = new juce::DynamicObject();
    g->setProperty ("steps", steps);
    g->setProperty ("rate", rate);
    g->setProperty ("rows", juce::var (r));
    return juce::JSON::toString (juce::var (g), true);
}

// ==============================================================================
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

std::vector<Spec> readGolden (const juce::File& file)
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
        if (s.type == "float")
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

// ==============================================================================
// The checks.

void checkParams (const Hosted& host, const std::vector<Spec>& specs, const juce::String& config)
{
    const auto& params = host.plugin->getParameters();
    juce::String bad;
    for (size_t i = 0; i < specs.size() && bad.isEmpty(); ++i)
    {
        const auto& s = specs[i];
        auto* p = i < (size_t) params.size() ? params[(int) i] : nullptr;
        if (p == nullptr || p != host.param (s.id))
            bad = s.id + " is not parameter " + juce::String (i);
        else if (p->getName (64) != s.name)
            bad = s.id + " is named " + p->getName (64) + ", not " + s.name;
        else if (std::abs (p->getDefaultValue() - s.normalized (s.def)) > 1.0e-6)
            bad = s.id + " defaults to " + juce::String (p->getDefaultValue()) + ", not " + juce::String (s.normalized (s.def));
    }
    if (bad.isEmpty() && (size_t) params.size() != specs.size())
        bad = juce::String (params.size()) + " parameters, the golden has " + juce::String (specs.size());
    if (bad.isEmpty() && host.plugin->getBypassParameter() != host.param ("bypass"))
        bad = "the host's bypass is not `bypass`";
    report ("parameters: ids, names, defaults (params.json)", config, bad.isEmpty(),
            bad.isEmpty() ? juce::String (params.size()) + "/" + juce::String (specs.size()) + ", the host's bypass is bypass" : bad);
}

/** The delays against the latency the host compensates by, which a failure names. */
void reportDelays (const juce::String& check, const Config& c, const std::vector<double>& d, int reported, const juce::String& detail, bool alsoOk = true)
{
    const bool ok = allEqual (d, reported);
    report (check, c.name(), ok && alsoOk, describe (d) + detail + (ok ? juce::String() : ", reports " + juce::String (reported)));
}

/** SINGLE at INIT (a fresh instance): six impulses at different block and chunk alignments. */
void checkSingle (const juce::File& bundle, const Config& c)
{
    Hosted host (bundle, c);
    const int latency = host.plugin->getLatencySamples();
    const int spacing = latency + 1237;
    std::vector<int> at;
    for (int k = 0; k < 6; ++k)
        at.push_back (1000 + k * spacing);
    const auto out = host.play (impulses (at.back() + 2 * spacing, at), c.block);
    reportDelays ("delay: SINGLE at INIT", c, delays (out, at, 0, spacing), latency, {});
}

/** PITCH at +7 st: the reported latency does not move, and an impulse comes out where it says. */
void checkPitch (const juce::File& bundle, const Config& c)
{
    Hosted host (bundle, c);
    const int before = host.plugin->getLatencySamples();
    auto* pitch = host.param ("pitch.amount");
    const int spacing = 3 * before;
    std::vector<int> at;
    for (int k = 0; k < 4; ++k)
        at.push_back ((int) c.rate / 2 + k * spacing);
    const auto out = host.play (impulses (at.back() + spacing, at), c.block, [&] (int s)
    {
        if (s == 0)
            pitch->setValue ((7.0f + 12.0f) / 24.0f);
    });
    const int after = host.plugin->getLatencySamples();
    const auto d = delays (out, at, 0, spacing);
    const auto [lo, hi] = std::minmax_element (d.begin(), d.end());
    reportDelays ("delay: PITCH +7 st", c, d, after, " (centres " + juce::String (*lo, 2) + " to " + juce::String (*hi, 2) + ")"
                  + (after == before ? juce::String() : ", latency moved from " + juce::String (before)), after == before);
}

/** STEP with GATE on the odd steps of a 16-step bar, through the state as a saved set carries it:
    an impulse in the middle of each step; the open ones come out at the latency, the gated ones
    not at all. A grid read on the undelayed timeline would gate the wrong ones. Each impulse is
    looked for within half a step of where the latency puts it. */
void checkStep (const juce::File& bundle, const Config& c)
{
    Hosted host (bundle, c);
    const int latency = host.plugin->getLatencySamples();
    juce::MemoryBlock state;
    host.plugin->getStateInformation (state);
    const auto gated = withGrid (state, gridJson (16, "1/16", { { "gate", { 1, 3, 5, 7, 9, 11, 13, 15 } } }));
    host.plugin->setStateInformation (gated.getData(), (int) gated.getSize());

    const double stepLength = c.rate * 60.0 / kBpm / 4.0;
    std::vector<int> at;
    for (int s = 0; s < 32; ++s)
        at.push_back ((int) std::round ((s + 0.5) * stepLength));
    auto* mode = host.param ("mode");
    const auto out = host.play (impulses (at.back() + 2 * latency, at), c.block, [&] (int s)
    {
        if (s == 0)
            mode->setValue (1.0f);
    });
    const int from = latency - (int) (stepLength / 2), to = latency + (int) (stepLength / 2);
    const auto d = delays (out, at, from, to);
    std::vector<double> open;
    float closed = 0;
    for (size_t k = 0; k < at.size(); ++k)
        if (k % 2 == 0)
            open.push_back (d[k]);
        else
            closed = std::max (closed, peak (out, at[k] + from, at[k] + to));
    reportDelays ("delay: STEP (GATE on odd steps)", c, open, latency, ", the 16 gated at " + db (closed), closed < kSilent);
}

/** BYPASS through the host's bypass parameter, with OUTPUT at -12 dB so it is heard: an impulse
    train spaced closer than the latency, bypass on and off mid-stream with impulses in flight. Both
    toggles fall on a block edge of 512 and of 333 alike. Every impulse must come out at the
    latency, bypassed (1.0) or not (-12 dB), and nothing anywhere else. */
void checkBypass (const juce::File& bundle, const Config& c)
{
    Hosted host (bundle, c);
    const int latency = host.plugin->getLatencySamples();
    auto* bypass = host.plugin->getBypassParameter();
    auto* output = host.param ("output");
    const int on = 512 * 333, off = 2 * on, spacing = 2203;
    std::vector<int> at;
    for (int a = 3000; a < off + (int) c.rate / 2; a += spacing)
        at.push_back (a);
    const auto out = host.play (impulses (at.back() + latency + 1000, at), c.block, [&] (int s)
    {
        if (s == 0)
            output->setValue (12.0f / 36.0f);
        if (s == on || s == off)
            bypass->setValue (s == on ? 1.0f : 0.0f);
    });

    // Nothing anywhere but where each impulse should land.
    std::set<int> landings;
    for (int a : at)
        landings.insert (a + latency);
    float elsewhere = 0;
    int missing = 0;
    for (int i = 0; i < out.getNumSamples(); ++i)
        if (landings.count (i) == 0)
            elsewhere = std::max (elsewhere, level (out, i));
        else if (level (out, i) < 0.2f)
            ++missing;

    // Measure at a + latency, but judge the gain and the 10 ms fades at input sample a.
    // An impulse already in flight at a toggle keeps the setting it arrived with.
    const int settle = (int) (0.02 * c.rate);
    const float active = juce::Decibels::decibelsToGain (-12.0f);
    int nActive = 0, nBypassed = 0, inFlight = 0, wrong = 0;
    for (int a : at)
    {
        const int t = a + latency;
        const float g = level (out, t);
        inFlight += (a < on && t >= on) || (a < off && t >= off);
        if (a < on || a >= off + settle)
        {
            ++nActive;
            wrong += std::abs (g - active) > 1.0e-3f;
        }
        else if (a >= on + settle && a < off)
        {
            ++nBypassed;
            wrong += std::abs (g - 1.0f) > 1.0e-4f;
        }
    }
    report ("bypass: gain follows the input", c.name(), missing + wrong == 0 && nActive > 0 && nBypassed > 0 && inFlight > 0,
            juce::String (at.size()) + " impulses at " + juce::String (latency) + ": " + juce::String (nBypassed) + " bypassed at 1.0, "
                + juce::String (nActive) + " active at -12 dB" + (missing + wrong > 0 ? ", " + juce::String (missing + wrong) + " wrong" : juce::String()));
    report ("bypass: toggled mid-stream, nothing moves", c.name(), missing == 0 && elsewhere < kSilent,
            juce::String (inFlight) + " in flight at the toggles, elsewhere " + db (elsewhere));
}

/** A state round trip through the VST3: every parameter away from its default (moved by the host)
    and a grid unlike the default one (in the state, as a saved set carries it); a fresh instance
    restores the lot and saves the same bytes. */
void checkState (const juce::File& bundle, const std::vector<Spec>& specs, const Config& c)
{
    Hosted a (bundle, c), b (bundle, c);
    const auto grid = gridJson (32, "1/32", { { "repeat", { 0, 9, 31 } }, { "reverse", { 1, 10 } }, { "tape", { 2, 11 } }, { "gate", { 3, 12, 20 } },
                                               { "filter", { 4, 13 } }, { "crush", { 5, 14 } }, { "echo", { 6, 15 } }, { "verb", { 7, 16, 30 } } });
    juce::MemoryBlock fresh;
    a.plugin->getStateInformation (fresh);
    const auto withG = withGrid (fresh, grid);
    a.plugin->setStateInformation (withG.getData(), (int) withG.getSize());
    a.play (impulses (c.block, {}), c.block, [&] (int)
    {
        for (const auto& s : specs)
            if (auto* p = a.param (s.id))
                p->setValue ((float) s.otherThanDefault());
    });
    juce::MemoryBlock saved, again;
    a.plugin->getStateInformation (saved);

    b.plugin->setStateInformation (saved.getData(), (int) saved.getSize());
    int restored = 0;
    juce::String bad;
    for (const auto& s : specs)
    {
        auto* p = b.param (s.id);
        const double got = p != nullptr ? p->getValue() : -1;
        if (std::abs (got - s.otherThanDefault()) < 1.0e-6)
            ++restored;
        else if (bad.isEmpty())
            bad = ", " + s.id + (p != nullptr ? " at " + juce::String (got) + ", not " + juce::String (s.otherThanDefault()) : juce::String (" missing"));
    }
    const bool gridOk = savedGrid (*b.plugin) == grid;
    b.plugin->getStateInformation (again);
    report ("state: round trip through the VST3", c.name(), restored == (int) specs.size() && gridOk && again == saved,
            juce::String (restored) + "/" + juce::String (specs.size()) + " parameters" + bad + ", grid " + (gridOk ? "kept" : "lost")
                + (again == saved ? ", same bytes" : ", different bytes"));
}

/** Windows on screen or not, as the window server counts them: this process's, and the Dock's (which
    always has some, so a count of 0 here is not a window list the check cannot see). */
std::pair<int, int> windowsOfThisProcessAndTheDock()
{
    int mine = 0, dock = 0;
    if (const auto list = CGWindowListCopyWindowInfo (kCGWindowListOptionAll, kCGNullWindowID))
    {
        for (CFIndex i = 0; i < CFArrayGetCount (list); ++i)
        {
            const auto info = (CFDictionaryRef) CFArrayGetValueAtIndex (list, i);
            int pid = 0;
            if (const auto owner = (CFNumberRef) CFDictionaryGetValue (info, kCGWindowOwnerPID))
                CFNumberGetValue (owner, kCFNumberIntType, &pid);
            const auto name = (CFStringRef) CFDictionaryGetValue (info, kCGWindowOwnerName);
            mine += pid == getpid();
            dock += name != nullptr && CFStringCompare (name, CFSTR ("Dock"), 0) == kCFCompareEqualTo;
        }
        CFRelease (list);
    }
    return { mine, dock };
}
} // namespace

int main (int argc, char** argv)
{
    // The VST3 needs a message thread; nothing here ever makes a window.
    const juce::ScopedJuceInitialiser_GUI juce;
    if (argc != 3)
    {
        std::cerr << "usage: DiceFxHostCheck <" DICEFX_NAME ".vst3> <shared/golden/params.json>\n";
        return 2;
    }
    const juce::File bundle (juce::File::getCurrentWorkingDirectory().getChildFile (argv[1]));
    const auto specs = readGolden (juce::File::getCurrentWorkingDirectory().getChildFile (argv[2]));

    for (const double rate : { 44100.0, 48000.0 })
        for (const int block : { 512, 333 })
        {
            const Config c { rate, block };
            const Hosted host (bundle, c);
            const bool loaded = host.plugin != nullptr;
            const int ins = loaded ? host.plugin->getTotalNumInputChannels() : 0, outs = loaded ? host.plugin->getTotalNumOutputChannels() : 0;
            const bool named = loaded && host.plugin->getName() == DICEFX_NAME && host.description.manufacturerName == "Stepista";
            report ("loads, names itself, stereo in and out", c.name(), named && ins == 2 && outs == 2,
                    loaded ? host.plugin->getName() + " by " + host.description.manufacturerName + ", " + juce::String (ins) + " in, " + juce::String (outs) + " out"
                           : host.error);
            if (! loaded)
                continue;
            const int reported = host.plugin->getLatencySamples();
            report ("latency reported, PITCH's", c.name(), reported == expectedLatency (rate),
                    juce::String (reported) + (reported == expectedLatency (rate) ? juce::String() : ", PITCH's is " + juce::String (expectedLatency (rate))));
            checkParams (host, specs, c.name());
            checkSingle (bundle, c);
            checkPitch (bundle, c);
            checkStep (bundle, c);
            checkBypass (bundle, c);
            checkState (bundle, specs, c);
        }

    const auto [windows, dock] = windowsOfThisProcessAndTheDock();
    report ("windows of this process", "all", windows == 0 && dock > 0, juce::String (windows) + " (the Dock's: " + juce::String (dock) + ")");
    return failures == 0 ? 0 : 1;
}
