package no.agrointel.botvoice;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Random;

public final class VoiceTest {
    public static void main(String[] args) {
        decodesUnsignedUtf8LengthAndLittleEndianSamples();
        rejectsMalformedAudioFrames();
        radioRemainsInS16RangeOnFullScaleInput();
        radioRejectsLowAndHighFrequencies();
        positionalVolumeStaysFullToSixteenBlocksThenEasesToFortyPercent();
        boostLiftsQuietSpeechWithoutClipping();
        System.out.println("VoiceTest: 6 checks passed");
    }

    private static void decodesUnsignedUtf8LengthAndLittleEndianSamples() {
        String id = "å".repeat(65);
        byte[] utf8 = id.getBytes(StandardCharsets.UTF_8);
        var wire = ByteBuffer.allocate(136);
        wire.put((byte) 99).put((byte) 130).put(utf8);
        wire.put(new byte[]{0x34, 0x12, 0, (byte) 0x80}).flip().position(1);

        var frame = AudioFrame.parse(wire).orElseThrow();

        check(frame.id().equals(id), "ID length is unsigned and counts UTF-8 bytes");
        check(frame.pcm().remaining() == 4 && frame.pcm().getShort() == 0x1234
                && frame.pcm().getShort() == Short.MIN_VALUE, "payload is signed little-endian PCM");
    }

    private static void rejectsMalformedAudioFrames() {
        byte[][] malformed = {{}, {0, 0, 0}, {3, 'a', 0}, {1, 'a'}, {1, 'a', 1}, {1, (byte) 0xFF, 1, 0}};
        for (byte[] bytes : malformed) {
            check(AudioFrame.parse(ByteBuffer.wrap(bytes)).isEmpty(), "truncated, odd or invalid UTF-8 frame accepted");
        }
    }

    private static void radioRemainsInS16RangeOnFullScaleInput() {
        int[] rates = {8000, 16000, 24000, 48000, 192000};
        for (int rate : rates) {
            var input = new Random(23);
            var filter = new RadioFilter(rate, new Random(17));
            for (int i = 0; i < rate; i++) {
                int sample = filter.sample(input.nextBoolean() ? Short.MAX_VALUE : Short.MIN_VALUE);
                check(sample >= Short.MIN_VALUE && sample <= Short.MAX_VALUE, "radio sample outside s16");
            }
        }
        // Full-scale steps produce filter overshoot; peak static makes this sample saturate.
        var peak = new RadioFilter(16000, () -> -1L);
        for (int i = 0; i < 45; i++) peak.sample(i < 28 ? Short.MAX_VALUE : Short.MIN_VALUE);
        peak.sample(Short.MAX_VALUE);
        peak.sample(Short.MAX_VALUE);
        check(peak.sample(Short.MAX_VALUE) == Short.MAX_VALUE, "radio peak did not saturate");
    }

    private static void radioRejectsLowAndHighFrequencies() {
        double speech = steadyEnergy(1200);
        check(speech > 10_000_000, "radio suppressed the speech band");
        check(steadyEnergy(60) < speech / 50, "radio passed bass");
        check(steadyEnergy(8000) < speech / 15, "radio passed treble");
    }

    private static double steadyEnergy(int frequency) {
        int rate = 24000;
        var filter = new RadioFilter(rate, new Random(17));
        double energy = 0;
        for (int i = 0; i < rate; i++) {
            int sample = filter.sample((short) (12000 * Math.sin(2 * Math.PI * frequency * i / rate)));
            if (i >= rate / 4) energy += (double) sample * sample;
        }
        return energy / (rate * 0.75);
    }

    private static void positionalVolumeStaysFullToSixteenBlocksThenEasesToFortyPercent() {
        double[][] expected = {{0, 1}, {16, 1}, {32, 0.7}, {48, 0.4}, {60, 0.4}};
        for (double[] row : expected) {
            check(Math.abs(VoiceLevel.positionalGain(row[0]) - row[1]) < 1e-6, "wrong gain at " + row[0] + " blocks");
        }
    }

    private static void boostLiftsQuietSpeechWithoutClipping() {
        check(VoiceLevel.boost((short) 3000) > 7000, "quiet speech was not lifted");
        check(VoiceLevel.boost((short) -3000) == -VoiceLevel.boost((short) 3000), "boost is not symmetric");
        check(VoiceLevel.boost(Short.MAX_VALUE) <= Short.MAX_VALUE && VoiceLevel.boost(Short.MIN_VALUE) >= -Short.MAX_VALUE,
                "boost left s16 range");
        check(VoiceLevel.boost((short) 20000) > VoiceLevel.boost((short) 12000), "boost is not monotonic near the top");
    }

    private static void check(boolean condition, String failure) {
        if (!condition) throw new AssertionError(failure);
    }
}
