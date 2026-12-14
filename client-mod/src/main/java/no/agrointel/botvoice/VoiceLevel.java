package no.agrointel.botvoice;

/** How loud a bot's speech plays: a fixed lift for the quiet TTS audio, then a gentle fade with distance. */
final class VoiceLevel {
    static final double RADIO_AFTER_BLOCKS = 48;
    private static final double FULL_VOLUME_BLOCKS = 16;
    private static final double EDGE_GAIN = 0.4;
    private static final double BOOST = 2.5;

    private VoiceLevel() {}

    static float positionalGain(double blocks) {
        double fade = Math.clamp((blocks - FULL_VOLUME_BLOCKS) / (RADIO_AFTER_BLOCKS - FULL_VOLUME_BLOCKS), 0, 1);
        return (float) (1 - fade * (1 - EDGE_GAIN));
    }

    /** About +8 dB, with tanh rounding off the peaks so loud syllables never hard-clip. */
    static short boost(short sample) {
        return (short) Math.round(Math.tanh(BOOST * sample / 32768.0) * Short.MAX_VALUE);
    }
}
