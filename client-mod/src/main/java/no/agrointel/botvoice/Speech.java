package no.agrointel.botvoice;

import java.nio.ByteBuffer;
import java.util.ArrayDeque;
import java.util.Random;
import net.minecraft.world.phys.Vec3;
import org.lwjgl.system.MemoryStack;

import static org.lwjgl.openal.AL10.*;

final class Speech implements AutoCloseable {
    private static final int BUFFER_COUNT = 4;

    final VoiceMessage.Start line;
    private final RadioFilter filter;
    private final ArrayDeque<ByteBuffer> pcm = new ArrayDeque<>();
    private final ArrayDeque<Integer> free = new ArrayDeque<>();
    private final int[] buffers = new int[BUFFER_COUNT];
    private int source;
    private boolean ended;
    private boolean sentAudio;
    private boolean radio;
    private boolean endClick;

    Speech(VoiceMessage.Start line) {
        this.line = line;
        filter = new RadioFilter(line.sampleRate(), new Random());
    }

    void accept(ByteBuffer frame) {
        if (!ended) pcm.add(frame);
    }

    void end() {
        ended = true;
    }

    boolean tick(Vec3 sourceOffset, double distance, float master) {
        boolean useRadio = sourceOffset == null || distance > VoiceLevel.RADIO_AFTER_BLOCKS;
        if (source == 0) {
            if (pcm.isEmpty()) return !ended;
            if (!allocate()) return false;
        }
        reap();
        alSourcef(source, AL_GAIN, master * (useRadio ? 1 : VoiceLevel.positionalGain(distance)));
        var offset = useRadio ? Vec3.ZERO : sourceOffset;
        alSource3f(source, AL_POSITION, (float) offset.x, (float) offset.y, (float) offset.z);
        fill(useRadio);
        if (free.size() == BUFFER_COUNT) return !ended;
        if (alGetSourcei(source, AL_SOURCE_STATE) != AL_PLAYING) alSourcePlay(source);
        return true;
    }

    private boolean allocate() {
        alGetError();
        source = alGenSources();
        if (source == 0 || alGetError() != AL_NO_ERROR) return false;
        for (int i = 0; i < BUFFER_COUNT; i++) {
            int buffer = alGenBuffers();
            if (buffer == 0 || alGetError() != AL_NO_ERROR) return false;
            buffers[i] = buffer;
            free.add(buffer);
        }
        alSourcei(source, AL_SOURCE_RELATIVE, AL_TRUE);
        alSourcef(source, AL_ROLLOFF_FACTOR, 0);
        return true;
    }

    private void reap() {
        int processed = alGetSourcei(source, AL_BUFFERS_PROCESSED);
        for (int i = 0; i < processed; i++) free.add(alSourceUnqueueBuffers(source));
    }

    private void fill(boolean useRadio) {
        if (useRadio && !radio && !pcm.isEmpty() && free.size() >= 2) {
            click();
            radio = true;
        }
        if (useRadio && !radio && !pcm.isEmpty()) return;
        if (!useRadio) radio = false;
        try (var stack = MemoryStack.stackPush()) {
            var samples = stack.mallocShort(line.sampleRate() / 50);
            while (!free.isEmpty() && !pcm.isEmpty()) {
                samples.clear();
                while (samples.hasRemaining() && !pcm.isEmpty()) {
                    var frame = pcm.getFirst();
                    var value = VoiceLevel.boost(frame.getShort());
                    samples.put(useRadio ? (short) filter.sample(value) : value);
                    if (!frame.hasRemaining()) pcm.removeFirst();
                }
                int buffer = free.removeFirst();
                alBufferData(buffer, AL_FORMAT_MONO16, samples.flip(), line.sampleRate());
                alSourceQueueBuffers(source, buffer);
                sentAudio = true;
            }
        }
        if (ended && sentAudio && useRadio && pcm.isEmpty() && !endClick && !free.isEmpty()) {
            click();
            endClick = true;
        }
    }

    private void click() {
        int buffer = free.removeFirst();
        alBufferData(buffer, AL_FORMAT_MONO16, filter.squelch(), line.sampleRate());
        alSourceQueueBuffers(source, buffer);
    }

    @Override
    public void close() {
        if (source != 0) {
            alSourceStop(source);
            alDeleteSources(source);
            source = 0;
        }
        for (int buffer : buffers) {
            if (buffer != 0) alDeleteBuffers(buffer);
        }
    }
}
