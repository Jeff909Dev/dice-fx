import { mix } from "./color";

/** The display's black (--display), where the meters, the waveform strip and the spectrogram draw. */
export const DISPLAY_BG = "#0a0a0c";

/** An envelope's two tones: the peak, and the RMS body lighter over it. Computed colors, never opacity. */
export type SideTones = { peak: string; rms: string };

const tones = (peak: string): SideTones => ({ peak, rms: mix(peak, "#ffffff", 0.32) });

/**
 * The input and the output, wherever both show (the meters, the waveform strip, the spectrogram's
 * compare). Rules, pinned by tones.test.ts, use an HSL hue outside 30-50 deg, so
 * neither reads as the amber accent; at least 4.5:1 on DISPLAY_BG; and far apart from each other.
 */
export const SIDE_TONES = { input: tones("#8e97ab"), output: tones("#2fc6b4") } as const;

/**
 * The spectrogram's stereo tint: where the output's side, (L - R) / 2, rises toward its mid, so
 * PAN, WIDTH and AUTO show. The same rules as SIDE_TONES (tones.test.ts), and far from both. A
 * lime, on the output teal's green side: the painter mixes the two in sRGB, and a hue across the
 * wheel (a purple, a pink) greys out halfway into the input ghost's grey-blue.
 */
export const STEREO_TONE = "#a3e635";
