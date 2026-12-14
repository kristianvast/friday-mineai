package no.agrointel.botvoice;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Optional;

record AudioFrame(String id, ByteBuffer pcm) implements VoiceMessage {
    static Optional<AudioFrame> parse(ByteBuffer message) {
        var bytes = message.asReadOnlyBuffer();
        if (!bytes.hasRemaining()) return Optional.empty();
        int length = Byte.toUnsignedInt(bytes.get());
        int audioLength = bytes.remaining() - length;
        if (length == 0 || audioLength <= 0 || (audioLength & 1) != 0) return Optional.empty();
        try {
            String id = StandardCharsets.UTF_8.newDecoder().decode(bytes.slice(bytes.position(), length)).toString();
            bytes.position(bytes.position() + length);
            return Optional.of(new AudioFrame(id, bytes.slice().order(ByteOrder.LITTLE_ENDIAN)));
        } catch (CharacterCodingException malformedId) {
            return Optional.empty();
        }
    }
}
