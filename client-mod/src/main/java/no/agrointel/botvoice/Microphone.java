package no.agrointel.botvoice;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.function.Consumer;
import org.lwjgl.system.MemoryStack;

import static org.lwjgl.openal.AL10.AL_FORMAT_MONO16;
import static org.lwjgl.openal.ALC10.*;
import static org.lwjgl.openal.ALC11.*;

final class Microphone implements AutoCloseable {
    private static final int RATE = 16000;
    private static final int FRAME = RATE / 50;
    private static final int CAPACITY = RATE / 4;
    private long device;

    boolean start() {
        device = alcCaptureOpenDevice((ByteBuffer) null, RATE, AL_FORMAT_MONO16, CAPACITY);
        if (device == 0) return false;
        alcCaptureStart(device);
        if (alcGetError(device) == ALC_NO_ERROR) return true;
        alcCaptureCloseDevice(device);
        device = 0;
        return false;
    }

    void pump(Consumer<byte[]> send) {
        if (device != 0) drain(send, false);
    }

    void finish(Consumer<byte[]> send) {
        if (device == 0) return;
        alcCaptureStop(device);
        try {
            drain(send, true);
        } finally {
            alcCaptureCloseDevice(device);
            device = 0;
        }
    }

    private void drain(Consumer<byte[]> send, boolean tail) {
        int samples = Math.min(CAPACITY, alcGetInteger(device, ALC_CAPTURE_SAMPLES));
        try (var stack = MemoryStack.stackPush()) {
            var input = stack.mallocShort(FRAME);
            while (samples >= FRAME || (tail && samples > 0)) {
                int count = Math.min(samples, FRAME);
                alcCaptureSamples(device, input.clear().limit(count), count);
                if (alcGetError(device) != ALC_NO_ERROR) return;
                var frame = ByteBuffer.allocate(count * Short.BYTES).order(ByteOrder.LITTLE_ENDIAN);
                while (input.hasRemaining()) frame.putShort(input.get());
                send.accept(frame.array());
                samples -= count;
            }
        }
    }

    @Override
    public void close() {
        if (device == 0) return;
        alcCaptureStop(device);
        alcCaptureCloseDevice(device);
        device = 0;
    }
}
