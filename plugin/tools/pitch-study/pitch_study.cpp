// Dice FX pitch study: realtime signalsmith-stretch configurations against
// the offline pitch reference (presetDefault + exact), on a synthesized chord
// and a synthesized drum loop. Build and run with run.sh (docs/architecture.md § Latency).
//
// DECISION RULE (written before the first run)
// A candidate is acceptable when all of these hold:
//   G1 alignment  its output, shifted back by inputLatency()+outputLatency(),
//                 lines up with the input: the shift-0 waveform
//                 cross-correlation peak is within 1 sample of that number,
//                 on the chord, the drums, and the drums after 1 s of
//                 digital silence.
//   G2 purity     chord partial purity >= reference purity - 3 dB, at every
//                 shift.
//   G3 pre-echo   drum pre-echo <= reference pre-echo + 3 dB, at every shift.
//   G4 spectrum   log-spectral distance, mean over shifts, per signal,
//                 <= the presetDefault-realtime row + 1.0 dB. That row is
//                 the same algorithm and settings as the reference, so its
//                 distance is the floor that frame-grid differences alone
//                 produce. 1 dB of extra mean band error is about the level
//                 change a listener starts to notice.
// Recommendation: the acceptable candidate with the lowest latency; ties go
// to the lower steady-state worst-case CPU per call.
// Known bias, stated up front: on drums, LSD against a 120 ms-block
// reference also penalises a candidate for being sharper than the
// reference. If a candidate fails only G4 on drums while beating the
// reference on pre-echo, the report says so instead of hiding it.
//
// REVISION 1 (written after the first run, before the grid rows existed)
// The first run showed the presetDefault-realtime row matches the reference
// almost sample for sample (LSD 0.03 dB, identical partial errors), so it is
// a floor for "identical", not for "equally good". The vocoder's output
// phase is free-running, and the chord's near-coincident partials (196.0 vs
// 196.2 Hz, 493.9 vs 494.4 Hz) beat differently under any other rendering.
// The floor for an equally good rendering is presetDefault with the signal
// moved against its frame grid (grid+360, grid+720 rows). Revised gates:
//   G2' purity    >= min(reference, grid rows) - 3 dB, at every shift.
//   G4' spectrum  mean LSD per signal <= the worse grid row + 1.0 dB.
// G1 and G3 are unchanged. Both verdicts are printed.

#include <signalsmith-stretch/signalsmith-stretch.h>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <complex>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <functional>
#include <map>
#include <numeric>
#include <set>
#include <sstream>
#include <string>
#include <vector>

using Stretch = signalsmith::stretch::SignalsmithStretch<float>;
using cd = std::complex<double>;

static constexpr int SR = 48000;
static constexpr int N = 8 * SR;
static constexpr int BLOCK = 512;
static constexpr long SEED = 0x1d1ce;
static const double PI = 3.14159265358979323846;

struct Stereo {
	std::vector<float> l, r;
	explicit Stereo(int n = 0) : l(n, 0.f), r(n, 0.f) {}
	std::vector<float> &ch(int c) { return c ? r : l; }
	const std::vector<float> &ch(int c) const { return c ? r : l; }
	int size() const { return int(l.size()); }
};

// ---------------------------------------------------------------- synthesis

struct Rng {
	uint32_t s;
	explicit Rng(uint32_t seed) : s(seed) {}
	double uni() { // [-1, 1)
		s ^= s << 13; s ^= s >> 17; s ^= s << 5;
		return s / 2147483648.0 - 1.0;
	}
};

struct Biquad {
	double b0, b1, b2, a1, a2, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
	static Biquad hpf(double fc, double q) {
		double w = 2 * PI * fc / SR, al = std::sin(w) / (2 * q), c = std::cos(w), a0 = 1 + al;
		return {(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, -2 * c / a0, (1 - al) / a0};
	}
	static Biquad bpf(double fc, double q) {
		double w = 2 * PI * fc / SR, al = std::sin(w) / (2 * q), c = std::cos(w), a0 = 1 + al;
		return {al / a0, 0, -al / a0, -2 * c / a0, (1 - al) / a0};
	}
	double operator()(double x) {
		double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
		x2 = x1; x1 = x; y2 = y1; y1 = y;
		return y;
	}
};

static void normalise(Stereo &s, double peak) {
	float m = 0;
	for (int c = 0; c < 2; ++c) for (float v : s.ch(c)) m = std::max(m, std::abs(v));
	for (int c = 0; c < 2; ++c) for (float &v : s.ch(c)) v = float(v * peak / m);
}

// Three chords of N/3 samples each: bass + four voices, 8 harmonics at 1/k.
struct ChordSeg { double bass; double voices[4]; };
static const ChordSeg CHORDS[3] = {
	{65.406, {130.813, 164.814, 195.998, 246.942}}, // Cmaj7 over C2
	{87.307, {174.614, 220.000, 261.626, 329.628}}, // Fmaj7 over F2
	{97.999, {146.832, 174.614, 195.998, 246.942}}, // G7 over G2
};
static constexpr int SEG = N / 3;
static constexpr int HARMONICS = 8;

static Stereo makeChord() {
	Stereo s(N);
	Rng rng(777);
	const double pans[5] = {0, -0.4, 0.4, -0.2, 0.2}, gains[5] = {0.5, 0.3, 0.3, 0.3, 0.3};
	for (int seg = 0; seg < 3; ++seg) {
		double f0s[5] = {CHORDS[seg].bass, CHORDS[seg].voices[0], CHORDS[seg].voices[1], CHORDS[seg].voices[2], CHORDS[seg].voices[3]};
		for (int note = 0; note < 5; ++note) {
			double gl = std::cos((pans[note] + 1) * PI / 4), gr = std::sin((pans[note] + 1) * PI / 4);
			for (int k = 1; k <= HARMONICS; ++k) {
				double f = f0s[note] * k, ph = PI * rng.uni(), a = gains[note] / k;
				for (int n = 0; n < SEG; ++n) {
					double t = double(n) / SR;
					double att = t < 0.03 ? 0.5 - 0.5 * std::cos(PI * t / 0.03) : 1;
					double tr = double(SEG - 1 - n) / SR;
					double rel = tr < 0.06 ? 0.5 - 0.5 * std::cos(PI * tr / 0.06) : 1;
					double v = a * att * rel * std::exp(-t / 2.0) * std::sin(2 * PI * f * t + ph);
					s.l[seg * SEG + n] += float(v * gl);
					s.r[seg * SEG + n] += float(v * gr);
				}
			}
		}
	}
	normalise(s, 0.5);
	return s;
}

// 124 BPM: kick on every beat, snare on 2 and 4, closed hats on every 16th.
static std::vector<int> drumOnsets() {
	std::vector<int> on;
	double sixteenth = 60.0 / 124 * SR / 4;
	for (int i = 0;; ++i) {
		int t = int(std::lround(i * sixteenth));
		if (t >= N) break;
		on.push_back(t);
	}
	return on;
}

static Stereo makeDrums() {
	Stereo s(N);
	Rng rng(12345);
	std::vector<int> on = drumOnsets();
	const double hatVel[4] = {0.55, 0.3, 0.75, 0.3};
	const double hatL = std::cos((0.25 + 1) * PI / 4), hatR = std::sin((0.25 + 1) * PI / 4);
	for (size_t i = 0; i < on.size(); ++i) {
		int t0 = on[i];
		if (i % 4 == 0) { // kick: sine sweep 150 -> 50 Hz, fast decay
			double ph = 0;
			for (int n = 0; n < SR / 2 && t0 + n < N; ++n) {
				double t = double(n) / SR, f = 50 + 100 * std::exp(-t / 0.025);
				ph += 2 * PI * f / SR;
				double v = 0.9 * std::exp(-t / 0.04) * std::sin(ph);
				s.l[t0 + n] += float(v);
				s.r[t0 + n] += float(v);
			}
		}
		if (i % 8 == 4) { // snare: band-passed noise burst + 185 Hz body, decorrelated L/R
			Biquad bl = Biquad::bpf(1800, 0.7), br = Biquad::bpf(1800, 0.7);
			for (int n = 0; n < int(0.3 * SR) && t0 + n < N; ++n) {
				double t = double(n) / SR;
				double body = 0.3 * std::exp(-t / 0.03) * std::sin(2 * PI * 185 * t);
				double e = 1.2 * std::exp(-t / 0.05);
				s.l[t0 + n] += float(body + e * bl(rng.uni()));
				s.r[t0 + n] += float(body + e * br(rng.uni()));
			}
		}
		{ // closed hat: noise through two 7 kHz high-passes, 12 ms decay
			Biquad h1 = Biquad::hpf(7000, 0.707), h2 = Biquad::hpf(7000, 0.707);
			for (int n = 0; n < int(0.08 * SR) && t0 + n < N; ++n) {
				double t = double(n) / SR;
				double v = hatVel[i % 4] * std::exp(-t / 0.012) * h2(h1(rng.uni()));
				s.l[t0 + n] += float(v * hatL);
				s.r[t0 + n] += float(v * hatR);
			}
		}
	}
	normalise(s, 0.5);
	return s;
}

// --------------------------------------------------------------------- FFT

static void fft(std::vector<cd> &a, bool inverse) {
	size_t n = a.size();
	for (size_t i = 1, j = 0; i < n; ++i) {
		size_t bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) std::swap(a[i], a[j]);
	}
	std::vector<cd> tw(n / 2);
	for (size_t k = 0; k < n / 2; ++k) tw[k] = std::polar(1.0, (inverse ? 2 : -2) * PI * double(k) / double(n));
	for (size_t len = 2; len <= n; len <<= 1) {
		size_t step = n / len;
		for (size_t i = 0; i < n; i += len) {
			for (size_t j = 0; j < len / 2; ++j) {
				cd u = a[i + j], v = a[i + j + len / 2] * tw[j * step];
				a[i + j] = u + v;
				a[i + j + len / 2] = u - v;
			}
		}
	}
	if (inverse) for (auto &v : a) v /= double(n);
}

// Lag (sub-sample) at which `a` best matches `b` delayed: a[n + lag] ~ b[n].
struct Xcorr { double lag; double peak; };
static Xcorr xcorr(const std::vector<double> &a, const std::vector<double> &b, int maxLag) {
	size_t n = 1;
	while (n < a.size() + b.size()) n <<= 1;
	std::vector<cd> A(n), B(n);
	for (size_t i = 0; i < a.size(); ++i) A[i] = a[i];
	for (size_t i = 0; i < b.size(); ++i) B[i] = b[i];
	fft(A, false);
	fft(B, false);
	for (size_t i = 0; i < n; ++i) A[i] *= std::conj(B[i]);
	fft(A, true);
	auto at = [&](long lag) { return A[size_t((lag % long(n) + long(n)) % long(n))].real(); };
	long best = -maxLag;
	for (long lag = -maxLag; lag <= maxLag; ++lag) if (at(lag) > at(best)) best = lag;
	double ym = at(best - 1), y0 = at(best), yp = at(best + 1);
	double den = ym - 2 * y0 + yp;
	double frac = den != 0 ? 0.5 * (ym - yp) / den : 0;
	double ea = 0, eb = 0;
	for (double v : a) ea += v * v;
	for (double v : b) eb += v * v;
	return {best + frac, y0 / std::sqrt(ea * eb + 1e-300)};
}

static std::vector<double> mono(const Stereo &s, int from = 0) {
	std::vector<double> m(s.size(), 0.0);
	for (int i = from; i < s.size(); ++i) m[i] = double(s.l[i]) + s.r[i];
	return m;
}

// Energy envelope, centred 33-sample box (no added delay), mean removed.
static std::vector<double> envelope(const Stereo &s) {
	int n = s.size(), h = 16;
	std::vector<double> e(n), out(n);
	for (int i = 0; i < n; ++i) e[i] = double(s.l[i]) * s.l[i] + double(s.r[i]) * s.r[i];
	std::vector<double> cum(n + 1, 0);
	for (int i = 0; i < n; ++i) cum[i + 1] = cum[i] + e[i];
	double mean = cum[n] / n;
	for (int i = 0; i < n; ++i) {
		int lo = std::max(0, i - h), hi = std::min(n, i + h + 1);
		out[i] = (cum[hi] - cum[lo]) / (hi - lo) - mean;
	}
	return out;
}

// Envelope of the content above 2 kHz (hats, snare noise): sharp onsets whose
// timing survives a phase vocoder even when its fine phase does not. The
// filter is the same on both sides of a comparison, so its delay cancels.
static std::vector<double> hiEnvelope(const Stereo &s) {
	Stereo h(s.size());
	for (int c = 0; c < 2; ++c) {
		Biquad a = Biquad::hpf(2000, 0.707), b = Biquad::hpf(2000, 0.707);
		for (int i = 0; i < s.size(); ++i) h.ch(c)[i] = float(b(a(s.ch(c)[i])));
	}
	return envelope(h);
}

// ----------------------------------------------------------------- metrics

static constexpr int LSD_FFT = 4096, LSD_HOP = 1024, BANDS = 64;
static constexpr double LSD_FLOOR = -100, LSD_GATE = -80;

struct BandDb { std::vector<double> db; int frames; };

static std::vector<int> bandOfBin() {
	std::vector<int> map(LSD_FFT / 2 + 1, -1);
	for (int k = 1; k <= LSD_FFT / 2; ++k) {
		double f = double(k) * SR / LSD_FFT;
		if (f >= 30 && f < 20000) map[k] = int(std::floor(BANDS * std::log(f / 30) / std::log(20000.0 / 30)));
	}
	return map;
}

static BandDb bandDb(const std::vector<float> &x) {
	static const std::vector<int> map = bandOfBin();
	std::vector<double> w(LSD_FFT);
	double sw = 0;
	for (int i = 0; i < LSD_FFT; ++i) sw += (w[i] = 0.5 - 0.5 * std::cos(2 * PI * i / LSD_FFT));
	int frames = (int(x.size()) - LSD_FFT) / LSD_HOP + 1;
	BandDb out{std::vector<double>(size_t(frames) * BANDS, NAN), frames};
	std::vector<cd> buf(LSD_FFT);
	std::vector<double> p(BANDS);
	std::vector<int> count(BANDS, 0);
	for (int k = 0; k <= LSD_FFT / 2; ++k) if (map[k] >= 0) ++count[map[k]];
	for (int fr = 0; fr < frames; ++fr) {
		for (int i = 0; i < LSD_FFT; ++i) buf[i] = x[size_t(fr) * LSD_HOP + i] * w[i];
		fft(buf, false);
		std::fill(p.begin(), p.end(), 0.0);
		for (int k = 0; k <= LSD_FFT / 2; ++k) if (map[k] >= 0) p[map[k]] += std::norm(buf[k]);
		for (int b = 0; b < BANDS; ++b) {
			if (!count[b]) continue; // band narrower than one bin, no bin centre inside it
			out.db[size_t(fr) * BANDS + b] = std::max(LSD_FLOOR, 10 * std::log10(p[b] * 2 / (sw * sw) + 1e-30));
		}
	}
	return out;
}

static int emptyBands() {
	std::vector<int> map = bandOfBin(), count(BANDS, 0);
	for (int b : map) if (b >= 0) ++count[b];
	return int(std::count(count.begin(), count.end(), 0));
}

static double lsd(const BandDb ref[2], const Stereo &cand) {
	double sum = 0;
	long n = 0;
	for (int c = 0; c < 2; ++c) {
		BandDb x = bandDb(cand.ch(c));
		for (size_t i = 0; i < x.db.size(); ++i) {
			double r = ref[c].db[i];
			if (std::isnan(r) || r <= LSD_GATE) continue;
			sum += std::abs(x.db[i] - r);
			++n;
		}
	}
	return sum / n;
}

// Energy within max(1 %, 3 bins) of the expected shifted partials, against
// the energy elsewhere in 20 Hz..20 kHz. 65536-sample Hann window placed in
// the steady part of each chord (0.35 s after its start), summed over the
// three chords and both channels.
static constexpr int PUR_FFT = 65536, PUR_OFFSET = int(0.35 * SR);
static double purityDb(const Stereo &x, double semis, double tolFrac = 0.01) {
	double ratio = std::pow(2.0, semis / 12), binHz = double(SR) / PUR_FFT;
	double ein = 0, eout = 0;
	std::vector<cd> buf(PUR_FFT);
	for (int seg = 0; seg < 3; ++seg) {
		std::vector<char> in(PUR_FFT / 2 + 1, 0);
		double f0s[5] = {CHORDS[seg].bass, CHORDS[seg].voices[0], CHORDS[seg].voices[1], CHORDS[seg].voices[2], CHORDS[seg].voices[3]};
		for (double f0 : f0s) {
			for (int k = 1; k <= HARMONICS; ++k) {
				double f = f0 * k * ratio, tol = std::max(tolFrac * f, 3 * binHz);
				int lo = std::max(0, int(std::ceil((f - tol) / binHz))), hi = std::min(PUR_FFT / 2, int(std::floor((f + tol) / binHz)));
				for (int b = lo; b <= hi; ++b) in[b] = 1;
			}
		}
		int start = seg * SEG + PUR_OFFSET;
		for (int c = 0; c < 2; ++c) {
			for (int i = 0; i < PUR_FFT; ++i) buf[i] = x.ch(c)[start + i] * (0.5 - 0.5 * std::cos(2 * PI * i / PUR_FFT));
			fft(buf, false);
			for (int b = 0; b <= PUR_FFT / 2; ++b) {
				double f = b * binHz;
				if (f < 20 || f > 20000) continue;
				(in[b] ? ein : eout) += std::norm(buf[b]);
			}
		}
	}
	return 10 * std::log10(ein / eout);
}

// Per onset: energy in the 10 ms before against the 10 ms after, dB, averaged.
static double preEchoDb(const Stereo &x) {
	static const std::vector<int> onsets = drumOnsets();
	const int W = SR / 100;
	double sum = 0;
	int n = 0;
	for (int t : onsets) {
		if (t - W < 0 || t + W > x.size()) continue;
		double pre = 0, post = 0;
		for (int i = t - W; i < t; ++i) pre += double(x.l[i]) * x.l[i] + double(x.r[i]) * x.r[i];
		for (int i = t; i < t + W; ++i) post += double(x.l[i]) * x.l[i] + double(x.r[i]) * x.r[i];
		sum += 10 * std::log10((pre + 1e-20) / (post + 1e-20));
		++n;
	}
	return sum / n;
}

// -------------------------------------------------------------- processing

struct Candidate {
	std::string name;
	std::function<void(Stretch &)> setup;
	int preDelay = 0; // samples of silence fed first: moves the signal against the frame grid
};

static Candidate configured(int block, int interval, bool split = false) {
	std::string name = "B" + std::to_string(block) + "/" + std::to_string(interval) + (split ? " split" : "");
	return {name, [=](Stretch &s) { s.configure(2, block, interval, split); }};
}

static std::vector<Candidate> candidates() {
	std::vector<Candidate> c = {
		{"presetDefault", [](Stretch &s) { s.presetDefault(2, float(SR)); }},
		// Same settings, signal moved against the frame grid: an equally good
		// rendering that is not sample-identical to the reference.
		{"presetDefault grid+360", [](Stretch &s) { s.presetDefault(2, float(SR)); }, 360},
		{"presetDefault grid+720", [](Stretch &s) { s.presetDefault(2, float(SR)); }, 720},
		{"presetCheaper", [](Stretch &s) { s.presetCheaper(2, float(SR), false); }},
		{"presetCheaper split", [](Stretch &s) { s.presetCheaper(2, float(SR), true); }},
	};
	for (int b : {4096, 3072, 2048, 1536, 1024}) c.push_back(configured(b, b / 4));
	for (int b : {2048, 1536}) {
		c.push_back(configured(b, b / 3));
		c.push_back(configured(b, b / 6));
	}
	// Beyond the brief's list: below 1024 to show where drums run out, and
	// between 4096 and 5760 to find the chord's knee.
	for (int b : {768, 512}) c.push_back(configured(b, b / 4));
	for (int b : {5120, 4800, 4608}) c.push_back(configured(b, b / 4));
	c.push_back(configured(4096, 4096 / 6));
	return c;
}

static Stereo offline(const Stereo &in, double semis) {
	Stretch s(SEED);
	s.presetDefault(2, float(SR));
	s.setTransposeSemitones(float(semis));
	Stereo src = in, out(in.size());
	float *ip[2] = {src.l.data(), src.r.data()};
	float *op[2] = {out.l.data(), out.r.data()};
	s.exact(ip, in.size(), op, out.size());
	return out;
}

struct RtResult {
	Stereo raw, aligned;
	int latency;
	std::vector<double> callUs;
	double checksum;
};

static RtResult realtime(const Candidate &cand, const Stereo &in, double semis) {
	Stretch s(SEED);
	cand.setup(s);
	s.setTransposeSemitones(float(semis));
	RtResult r;
	r.latency = s.inputLatency() + s.outputLatency();
	int skip = r.latency + cand.preDelay;
	int total = (in.size() + skip + BLOCK - 1) / BLOCK * BLOCK;
	Stereo src(total);
	std::copy(in.l.begin(), in.l.end(), src.l.begin() + cand.preDelay);
	std::copy(in.r.begin(), in.r.end(), src.r.begin() + cand.preDelay);
	r.raw = Stereo(total);
	r.callUs.reserve(total / BLOCK);
	for (int pos = 0; pos < total; pos += BLOCK) {
		float *ip[2] = {src.l.data() + pos, src.r.data() + pos};
		float *op[2] = {r.raw.l.data() + pos, r.raw.r.data() + pos};
		auto t0 = std::chrono::steady_clock::now();
		s.process(ip, BLOCK, op, BLOCK);
		auto t1 = std::chrono::steady_clock::now();
		r.callUs.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());
	}
	r.aligned = Stereo(in.size());
	r.checksum = 0;
	for (int c = 0; c < 2; ++c) {
		std::copy(r.raw.ch(c).begin() + skip, r.raw.ch(c).begin() + skip + in.size(), r.aligned.ch(c).begin());
		for (float v : r.aligned.ch(c)) r.checksum += std::abs(v);
	}
	return r;
}

// ------------------------------------------------------------------ output

static void writeWav(const std::string &path, const Stereo &s) {
	FILE *f = std::fopen(path.c_str(), "wb");
	if (!f) { std::fprintf(stderr, "cannot write %s\n", path.c_str()); return; }
	auto u32 = [&](uint32_t v) { std::fwrite(&v, 4, 1, f); };
	auto u16 = [&](uint16_t v) { std::fwrite(&v, 2, 1, f); };
	uint32_t frames = uint32_t(s.size()), data = frames * 8;
	std::fwrite("RIFF", 1, 4, f); u32(4 + 26 + 12 + 8 + data);
	std::fwrite("WAVE", 1, 4, f);
	std::fwrite("fmt ", 1, 4, f); u32(18); u16(3); u16(2); u32(SR); u32(SR * 8); u16(8); u16(32); u16(0);
	std::fwrite("fact", 1, 4, f); u32(4); u32(frames);
	std::fwrite("data", 1, 4, f); u32(data);
	for (int i = 0; i < s.size(); ++i) { std::fwrite(&s.l[i], 4, 1, f); std::fwrite(&s.r[i], 4, 1, f); }
	std::fclose(f);
}

static std::string slug(std::string s) {
	for (char &c : s) if (c == '/' || c == ' ') c = '_';
	return s;
}

static double percentile(std::vector<double> v, double p) {
	std::sort(v.begin(), v.end());
	return v[std::min(v.size() - 1, size_t(p * (v.size() - 1) + 0.5))];
}
static double median(std::vector<double> v) { return percentile(std::move(v), 0.5); }

struct Row {
	std::string cand, sig;
	double shift;
	int latency;
	double lsd, purCand, purRef, preCand, preRef, envLag;
};

// Diagnostic: what the purity number is made of. For one shift, prints purity
// at wider tolerances and, for chord 1, each expected partial's measured
// frequency error in cents and level.
static void diagnose(double semis) {
	const Stereo chord = makeChord();
	std::vector<std::pair<std::string, Stereo>> outs;
	outs.push_back({"offline", offline(chord, semis)});
	for (const Candidate &c : candidates()) {
		if (c.name == "presetDefault grid+720" || c.name == "B5120/1280" || c.name == "B4800/1200" || c.name == "B4096/1024" || c.name == "B2048/512")
			outs.push_back({c.name, realtime(c, chord, semis).aligned});
	}
	double ratio = std::pow(2.0, semis / 12), binHz = double(SR) / PUR_FFT;
	std::vector<double> expected;
	for (double f0 : {CHORDS[0].bass, CHORDS[0].voices[0], CHORDS[0].voices[1], CHORDS[0].voices[2], CHORDS[0].voices[3]})
		for (int k = 1; k <= HARMONICS; ++k) expected.push_back(f0 * k * ratio);
	std::sort(expected.begin(), expected.end());
	std::vector<double> uniq;
	for (double f : expected) if (uniq.empty() || f > uniq.back() * 1.012) uniq.push_back(f); // merge partials closer than 0.2 semitone
	std::printf("shift %+g: purity dB at tolerance 1%% / 2%% / 3%% / 6%%\n", semis);
	for (auto &o : outs) std::printf("  %-14s %6.1f %6.1f %6.1f %6.1f\n", o.first.c_str(), purityDb(o.second, semis, 0.01), purityDb(o.second, semis, 0.02), purityDb(o.second, semis, 0.03), purityDb(o.second, semis, 0.06));
	std::printf("chord 1 partials (mono), measured error in cents @ level dB re strongest; '.' = no peak within the search range\n%9s", "Hz");
	for (auto &o : outs) std::printf(" %15s", o.first.substr(0, 15).c_str());
	std::printf("\n");
	std::vector<std::vector<double>> pw;
	for (auto &o : outs) {
		std::vector<cd> buf(PUR_FFT);
		for (int i = 0; i < PUR_FFT; ++i) buf[i] = (double(o.second.l[PUR_OFFSET + i]) + o.second.r[PUR_OFFSET + i]) * (0.5 - 0.5 * std::cos(2 * PI * i / PUR_FFT));
		fft(buf, false);
		std::vector<double> p(PUR_FFT / 2 + 1);
		for (int b = 0; b <= PUR_FFT / 2; ++b) p[b] = 10 * std::log10(std::norm(buf[b]) + 1e-30);
		pw.push_back(p);
	}
	for (size_t i = 0; i < uniq.size(); ++i) {
		double f = uniq[i];
		double lo = i ? std::max(f * 0.97, (f + uniq[i - 1]) / 2) : f * 0.97;
		double hi = i + 1 < uniq.size() ? std::min(f * 1.03, (f + uniq[i + 1]) / 2) : f * 1.03;
		std::printf("%9.1f", f);
		for (auto &p : pw) {
			double top = *std::max_element(p.begin(), p.end());
			int b0 = int(std::ceil(lo / binHz)), b1 = int(std::floor(hi / binHz)), best = b0;
			for (int b = b0; b <= b1; ++b) if (p[b] > p[best]) best = b;
			if (best <= b0 || best >= b1) { std::printf(" %15s", "."); continue; }
			double den = p[best - 1] - 2 * p[best] + p[best + 1];
			double fm = (best + (den != 0 ? 0.5 * (p[best - 1] - p[best + 1]) / den : 0)) * binHz;
			std::printf("   %+6.1f @%5.1f", 1200 * std::log2(fm / f), p[best] - top);
		}
		std::printf("\n");
	}
}

int main(int argc, char **argv) {
	if (argc > 2 && std::string(argv[1]) == "--diag") { diagnose(std::atof(argv[2])); return 0; }
	std::string dir = argc > 1 ? argv[1] : ".";
	std::set<std::string> wavCands;
	if (argc > 2) {
		std::stringstream ss(argv[2]);
		std::string item;
		while (std::getline(ss, item, ',')) wavCands.insert(item);
	}

	const Stereo chord = makeChord(), drums = makeDrums();
	Stereo drumsGap = drums; // 1 s of digital silence from 3.5 s, to test latency across the silence bypass
	for (int c = 0; c < 2; ++c) std::fill(drumsGap.ch(c).begin() + int(3.5 * SR), drumsGap.ch(c).begin() + int(4.5 * SR), 0.f);
	struct Sig { std::string name; const Stereo *x; };
	const Sig sigs[2] = {{"chord", &chord}, {"drums", &drums}};
	const double shifts[5] = {-12, -5, 0.5, 7, 12};
	auto shiftName = [](double s) { char b[16]; std::snprintf(b, sizeof b, "%+g", s); return std::string(b); };

	FILE *out = std::fopen((dir + "/results.txt").c_str(), "w");
	auto both = [&](const char *fmt, auto... args) {
		std::printf(fmt, args...);
		std::fprintf(out, fmt, args...);
	};

	both("Dice FX pitch study, 48 kHz stereo, %d samples (%.1f s), process() blocks of %d\n", N, double(N) / SR, BLOCK);
	both("Decision rule and its revision: header of pitch_study.cpp. Rerun: ./run.sh [wav candidates]\n");
	both("LSD: 4096 Hann, hop 1024, 64 log bands 30 Hz..20 kHz, %d bands hold no bin centre and are skipped; cells where the reference band is above -80 dB; floor -100 dB\n\n", emptyBands());

	// References and their own checks.
	std::map<std::pair<int, double>, Stereo> ref;
	std::map<std::pair<int, double>, std::array<BandDb, 2>> refDb;
	std::map<std::pair<int, double>, double> refPur, refPre;
	for (int si = 0; si < 2; ++si) {
		for (double sh : shifts) {
			Stereo r = offline(*sigs[si].x, sh);
			refDb[{si, sh}] = {bandDb(r.l), bandDb(r.r)};
			if (si == 0) refPur[{si, sh}] = purityDb(r, sh);
			else refPre[{si, sh}] = preEchoDb(r);
			ref[{si, sh}] = std::move(r);
		}
	}
	both("Input itself: chord purity %.1f dB (ceiling), drum pre-echo %.1f dB (floor)\n", purityDb(chord, 0), preEchoDb(drums));
	{
		Stereo r0c = offline(chord, 0), r0d = offline(drums, 0);
		Xcorr a = xcorr(mono(r0c), mono(chord), 8192), b = xcorr(mono(r0d), mono(drums), 8192);
		both("Offline reference vs input, shift 0, waveform xcorr lag: chord %+.2f (r=%.3f), drums %+.2f (r=%.3f)\n", a.lag, a.peak, b.lag, b.peak);
		both("Offline reference vs input, drum envelope xcorr lag by shift:");
		for (double sh : shifts) both(" %s:%+.1f", shiftName(sh).c_str(), xcorr(envelope(ref[{1, sh}]), envelope(drums), 8192).lag);
		both("\n\n");
	}

	std::vector<Candidate> cands = candidates();
	std::vector<Row> rows;
	std::string vsRefLines;
	std::vector<double> hiEnv0;
	struct Align { double chord0, chordR, drums0, drumsR, gap0, envMin, envMax, minR = 1; };
	std::vector<Align> align(cands.size());

	FILE *tsv = std::fopen((dir + "/results.tsv").c_str(), "w");
	std::fprintf(tsv, "candidate\tsignal\tshift\tlatency_samples\tlatency_ms\tlsd_db\tpurity_cand_db\tpurity_ref_db\tpreecho_cand_db\tpreecho_ref_db\tdrum_hienv_lag_vs_shift0\tcpu_mean_us\tcpu_max_us\n");

	for (size_t ci = 0; ci < cands.size(); ++ci) {
		const Candidate &cand = cands[ci];
		Align &al = align[ci];
		{ // shift-0 waveform alignment against the input
			RtResult rc = realtime(cand, chord, 0), rd = realtime(cand, drums, 0), rg = realtime(cand, drumsGap, 0);
			int L = rc.latency + cand.preDelay, maxLag = L + 8192;
			Xcorr a = xcorr(mono(rc.raw), mono(chord), maxLag), b = xcorr(mono(rd.raw), mono(drums), maxLag);
			Xcorr g = xcorr(mono(rg.raw, int(4.5 * SR) + cand.preDelay), mono(drumsGap, int(4.5 * SR)), maxLag); // after the silence only
			al.chord0 = a.lag - L; al.chordR = a.peak;
			al.drums0 = b.lag - L; al.drumsR = b.peak;
			al.gap0 = g.lag - L;
			al.envMin = 1e9; al.envMax = -1e9;
			hiEnv0 = hiEnvelope(rd.aligned);
		}
		for (int si = 0; si < 2; ++si) {
			for (double sh : shifts) {
				RtResult r = realtime(cand, *sigs[si].x, sh);
				Row row{cand.name, sigs[si].name, sh, r.latency, lsd(refDb[{si, sh}].data(), r.aligned), NAN, NAN, NAN, NAN, NAN};
				if (si == 0) {
					row.purCand = purityDb(r.aligned, sh);
					row.purRef = refPur[{si, sh}];
				} else {
					row.preCand = preEchoDb(r.aligned);
					row.preRef = refPre[{si, sh}];
					Xcorr x = xcorr(hiEnvelope(r.aligned), hiEnv0, 2048);
					row.envLag = x.lag;
					al.envMin = std::min(al.envMin, row.envLag);
					al.envMax = std::max(al.envMax, row.envLag);
					al.minR = std::min(al.minR, x.peak);
				}
				if (ci == 0) { // presetDefault realtime against the offline reference itself
					std::vector<double> a = mono(r.aligned), b = mono(ref[{si, sh}]);
					Xcorr x = xcorr(a, b, 8192);
					double ab = 0, aa = 0, bb = 0;
					for (size_t i = 0; i < a.size(); ++i) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
					char line[160];
					std::snprintf(line, sizeof line, "  %s %s: r at lag 0 = %.4f; xcorr peak at %+.2f (r=%.4f)\n", sigs[si].name.c_str(), shiftName(sh).c_str(), ab / std::sqrt(aa * bb), x.lag, x.peak);
					vsRefLines += line;
				}
				std::vector<double> steady(r.callUs.begin() + 8, r.callUs.end());
				std::fprintf(tsv, "%s\t%s\t%s\t%d\t%.2f\t%.3f\t%.2f\t%.2f\t%.2f\t%.2f\t%.2f\t%.2f\t%.2f\n", cand.name.c_str(), sigs[si].name.c_str(), shiftName(sh).c_str(),
					r.latency, r.latency * 1000.0 / SR, row.lsd, row.purCand, row.purRef, row.preCand, row.preRef, row.envLag,
					std::accumulate(steady.begin(), steady.end(), 0.0) / steady.size(), *std::max_element(steady.begin(), steady.end()));
				rows.push_back(row);
				if (wavCands.count(cand.name) && (sh == 7 || sh == -12)) {
					writeWav(dir + "/wav/" + sigs[si].name + "_" + shiftName(sh) + "_" + slug(cand.name) + ".wav", r.aligned);
				}
			}
		}
		std::fprintf(stderr, "done %s\n", cand.name.c_str());
	}
	std::fclose(tsv);
	if (!wavCands.empty()) {
		for (int si = 0; si < 2; ++si) {
			writeWav(dir + "/wav/" + sigs[si].name + "_dry.wav", *sigs[si].x);
			for (double sh : {7.0, -12.0}) writeWav(dir + "/wav/" + sigs[si].name + "_" + shiftName(sh) + "_REFERENCE_offline.wav", ref[{si, sh}]);
		}
	}

	// CPU pass: 5 rounds, candidate order rotated each round; chord at +7.
	const int ROUNDS = 5;
	std::vector<std::vector<double>> cpuMean(cands.size()), cpuP99(cands.size()), cpuMax(cands.size());
	double sink = 0;
	for (int round = 0; round < ROUNDS; ++round) {
		for (size_t k = 0; k < cands.size(); ++k) {
			size_t ci = (k + round * 3) % cands.size();
			RtResult r = realtime(cands[ci], chord, 7);
			sink += r.checksum;
			std::vector<double> steady(r.callUs.begin() + 8, r.callUs.end()); // first 8 calls are start-up
			cpuMean[ci].push_back(std::accumulate(steady.begin(), steady.end(), 0.0) / steady.size());
			cpuP99[ci].push_back(percentile(steady, 0.99));
			cpuMax[ci].push_back(*std::max_element(steady.begin(), steady.end()));
		}
	}

	// Alignment table.
	both("ALIGNMENT. Measured lag minus reported latency (inputLatency()+outputLatency()), in samples.\n");
	both("  shift-0 waveform xcorr of raw output vs input; shift lag = xcorr of the >2 kHz drum envelope at each shift vs the same candidate at shift 0 (both re-aligned), range over the 5 shifts and lowest peak r\n");
	both("%-22s %7s %9s %8s %6s %8s %6s %8s %16s %6s\n", "candidate", "latency", "in+out", "chord0", "r", "drums0", "r", "gap0", "shift lag", "min r");
	for (size_t ci = 0; ci < cands.size(); ++ci) {
		Stretch s(SEED);
		cands[ci].setup(s);
		const Align &a = align[ci];
		char io[32];
		std::snprintf(io, sizeof io, "%d+%d", s.inputLatency(), s.outputLatency());
		both("%-22s %7d %9s %+8.2f %6.3f %+8.2f %6.3f %+8.2f %+7.2f..%+6.2f %6.3f\n", cands[ci].name.c_str(), s.inputLatency() + s.outputLatency(), io,
			a.chord0, a.chordR, a.drums0, a.drumsR, a.gap0, a.envMin, a.envMax, a.minR);
	}
	both("presetDefault realtime (re-aligned) vs offline reference, waveform:\n%s\n", vsRefLines.c_str());

	// Per-shift detail.
	both("PER SHIFT. LSD dB vs offline reference; purity dB (cand/ref); pre-echo dB (cand/ref)\n");
	both("%-22s %6s | %6s %13s | %6s %13s\n", "candidate", "shift", "LSDch", "purity c/r", "LSDdr", "pre-echo c/r");
	for (size_t ci = 0; ci < cands.size(); ++ci) {
		for (double sh : shifts) {
			const Row *c = nullptr, *d = nullptr;
			for (const Row &r : rows) if (r.cand == cands[ci].name && r.shift == sh) (r.sig == "chord" ? c : d) = &r;
			both("%-22s %6s | %6.2f %6.1f/%6.1f | %6.2f %6.1f/%6.1f\n", cands[ci].name.c_str(), shiftName(sh).c_str(), c->lsd, c->purCand, c->purRef, d->lsd, d->preCand, d->preRef);
		}
	}
	both("\n");

	// Summary and verdict.
	auto meanLsd = [&](const std::string &cand, const std::string &sig) {
		double s = 0; int n = 0;
		for (const Row &r : rows) if (r.cand == cand && r.sig == sig) { s += r.lsd; ++n; }
		return s / n;
	};
	double floorChord = meanLsd(cands[0].name, "chord"), floorDrums = meanLsd(cands[0].name, "drums");
	double gridChord = 0, gridDrums = 0;
	std::map<double, double> purFloor; // per shift: min of reference and grid rows
	for (double sh : shifts) purFloor[sh] = refPur[{0, sh}];
	for (const Candidate &c : cands) {
		if (!c.preDelay) continue;
		gridChord = std::max(gridChord, meanLsd(c.name, "chord"));
		gridDrums = std::max(gridDrums, meanLsd(c.name, "drums"));
		for (const Row &r : rows) if (r.cand == c.name && r.sig == "chord") purFloor[r.shift] = std::min(purFloor[r.shift], r.purCand);
	}
	both("SUMMARY. LSD = mean over the 5 shifts (G4 gate: presetDefault-realtime %.2f/%.2f + 1.0 dB; G4' gate: worse grid row %.2f/%.2f + 1.0 dB).\n", floorChord, floorDrums, gridChord, gridDrums);
	both("  G2' purity floor per shift (min of reference and grid rows):");
	for (double sh : shifts) both(" %s:%.1f", shiftName(sh).c_str(), purFloor[sh]);
	both("\n");
	both("  purity d = worst (cand - ref) over shifts, gate >= -3; pre-echo d = worst (cand - ref), gate <= +3.\n");
	both("  CPU = per 512-sample stereo process() call, chord +7, steady state, median of %d rounds (range of the mean); budget 10667 us.\n", ROUNDS);
	both("%-22s %6s %7s | %6s %6s | %7s %8s | %9s %12s %8s %8s | %-8s | %s\n", "candidate", "lat", "ms", "LSDch", "LSDdr", "pur d", "pre d", "cpu mean", "(range)", "p99", "max", "revised", "original rule");
	for (size_t ci = 0; ci < cands.size(); ++ci) {
		const std::string &name = cands[ci].name;
		double purD = 1e9, preD = -1e9, purD2 = 1e9;
		int L = 0;
		for (const Row &r : rows) {
			if (r.cand != name) continue;
			L = r.latency;
			if (r.sig == "chord") {
				purD = std::min(purD, r.purCand - r.purRef);
				purD2 = std::min(purD2, r.purCand - purFloor[r.shift]);
			}
			else preD = std::max(preD, r.preCand - r.preRef);
		}
		double lc = meanLsd(name, "chord"), ld = meanLsd(name, "drums");
		const Align &a = align[ci];
		std::string fails;
		if (std::abs(a.chord0) > 1 || std::abs(a.drums0) > 1 || std::abs(a.gap0) > 1) fails += " G1-align";
		if (purD < -3) fails += " G2-purity";
		if (preD > 3) fails += " G3-preecho";
		if (lc > floorChord + 1) fails += " G4-LSDchord";
		if (ld > floorDrums + 1) fails += " G4-LSDdrums";
		std::string fails2;
		if (fails.find("G1") != std::string::npos) fails2 += " G1";
		if (purD2 < -3) fails2 += " G2'";
		if (preD > 3) fails2 += " G3";
		if (lc > gridChord + 1 || ld > gridDrums + 1) fails2 += " G4'";
		auto mm = std::minmax_element(cpuMean[ci].begin(), cpuMean[ci].end());
		char range[32];
		std::snprintf(range, sizeof range, "(%.0f..%.0f)", *mm.first, *mm.second);
		both("%-22s %6d %7.1f | %6.2f %6.2f | %+7.1f %+8.1f | %9.1f %12s %8.0f %8.0f | %-8s | %s\n", name.c_str(), L, L * 1000.0 / SR, lc, ld, purD, preD,
			median(cpuMean[ci]), range, median(cpuP99[ci]), median(cpuMax[ci]), fails2.empty() ? "PASS" : fails2.c_str(), fails.empty() ? "PASS" : ("fail:" + fails).c_str());
	}
	both("\n(checksum %.3g)\n", sink);
	std::fclose(out);
	return 0;
}
