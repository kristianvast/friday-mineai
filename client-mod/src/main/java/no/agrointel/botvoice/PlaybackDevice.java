package no.agrointel.botvoice;

import java.nio.ByteBuffer;
import java.nio.IntBuffer;
import org.lwjgl.openal.AL;
import org.lwjgl.openal.ALC;
import org.lwjgl.openal.ALCapabilities;

import static org.lwjgl.openal.ALC10.*;
import static org.lwjgl.openal.EXTThreadLocalContext.*;

final class PlaybackDevice implements AutoCloseable {
    private long device;
    private long context;
    private ALCapabilities capabilities;

    boolean open() {
        var previousAlc = ALC.getCapabilities();
        if (!previousAlc.ALC_EXT_thread_local_context) return false;
        device = alcOpenDevice((ByteBuffer) null);
        if (device == 0) return false;
        try {
            var deviceCaps = ALC.createCapabilities(device);
            if (!deviceCaps.ALC_EXT_thread_local_context) return false;
            context = alcCreateContext(device, (IntBuffer) null);
            if (context == 0) return false;
            long previous = alcGetThreadContext();
            var previousAl = previous == 0 ? null : AL.getCapabilities();
            if (!alcSetThreadContext(context)) return false;
            try {
                capabilities = AL.createCapabilities(deviceCaps);
                return true;
            } finally {
                alcSetThreadContext(previous);
                AL.setCurrentThread(previousAl);
            }
        } finally {
            ALC.setCapabilities(previousAlc);
            if (capabilities == null) close();
        }
    }

    void use(Runnable action) {
        long previous = alcGetThreadContext();
        var previousAl = previous == 0 ? null : AL.getCapabilities();
        if (!alcSetThreadContext(context)) throw new IllegalStateException("Cannot activate voice playback context");
        AL.setCurrentThread(capabilities);
        try {
            action.run();
        } finally {
            alcSetThreadContext(previous);
            AL.setCurrentThread(previousAl);
        }
    }

    @Override
    public void close() {
        if (context != 0) alcDestroyContext(context);
        if (device != 0) alcCloseDevice(device);
        context = device = 0;
        capabilities = null;
    }
}
