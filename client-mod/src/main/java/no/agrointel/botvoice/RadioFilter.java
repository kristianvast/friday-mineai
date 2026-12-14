package no.agrointel.botvoice;

import java.util.random.RandomGenerator;

final class RadioFilter {
    private final Biquad highPass;
    private final Biquad lowPass;
    private final RandomGenerator noise;
    private final int sampleRate;

    RadioFilter(int sampleRate, RandomGenerator noise) {
        this.sampleRate = sampleRate;
        this.noise = noise;
        highPass = new Biquad(300.0 / sampleRate, true);
        lowPass = new Biquad(3400.0 / sampleRate, false);
    }

    int sample(short input) {
        double filtered = lowPass.apply(highPass.apply(input / 32768.0));
        return toPcm(Math.tanh(1.35 * filtered) + 0.008 * noise());
    }

    short[] squelch() {
        short[] click = new short[sampleRate * 25 / 1000];
        for (int i = 0; i < click.length; i++) {
            double envelope = 1.0 - (double) i / click.length;
            click[i] = (short) toPcm(0.13 * envelope * envelope * noise());
        }
        return click;
    }

    private double noise() {
        return 2.0 * noise.nextDouble() - 1.0;
    }

    private static int toPcm(double value) {
        return (int) Math.clamp(Math.round(value * 32768), Short.MIN_VALUE, Short.MAX_VALUE);
    }

    private static final class Biquad {
        private final double b0, b1, a1, a2;
        private double z1, z2;

        Biquad(double frequency, boolean highPass) {
            double omega = 2 * Math.PI * frequency;
            double cosine = Math.cos(omega);
            double alpha = Math.sin(omega) / Math.sqrt(2);
            double a0 = 1 + alpha;
            b0 = (1 + (highPass ? cosine : -cosine)) / (2 * a0);
            b1 = (highPass ? -2 : 2) * b0;
            a1 = -2 * cosine / a0;
            a2 = (1 - alpha) / a0;
        }

        double apply(double input) {
            double output = b0 * input + z1;
            z1 = b1 * input - a1 * output + z2;
            z2 = b0 * input - a2 * output;
            return output;
        }
    }
}
