package no.agrointel.botvoice;

import com.google.gson.JsonObject;
import com.google.gson.JsonParseException;
import com.google.gson.JsonParser;
import com.google.gson.JsonPrimitive;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

final class DaemonSocket implements AutoCloseable {
    private static final URI ENDPOINT = URI.create("ws://127.0.0.1:25599/ws");
    private static final int MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
    private static final int MAX_PENDING_SENDS = 64;

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
    private Attempt attempt;
    private long retryAt;
    private int retrySeconds = 1;

    void tick(String player, long now) {
        if (attempt != null) {
            if (!attempt.closed) {
                if (connected()) retrySeconds = 1;
                return;
            }
            attempt = null;
            retryAt = now + TimeUnit.SECONDS.toNanos(retrySeconds);
            retrySeconds = Math.min(30, retrySeconds * 2);
        }
        if (retryAt != 0 && now - retryAt < 0) return;
        var next = new Attempt(player);
        attempt = next;
        http.newWebSocketBuilder().connectTimeout(Duration.ofSeconds(2)).buildAsync(ENDPOINT, next)
                .whenComplete((socket, error) -> { if (error != null) next.closed = true; });
    }

    boolean connected() {
        return attempt != null && attempt.ready && !attempt.closed;
    }

    VoiceMessage poll() {
        return connected() ? attempt.inbound.poll() : null;
    }

    void startCapture() {
        send(ws -> ws.sendText("{\"type\":\"ptt_start\",\"sampleRate\":16000}", true));
    }

    void audio(byte[] pcm) {
        send(ws -> ws.sendBinary(ByteBuffer.wrap(pcm), true));
    }

    void stopCapture() {
        send(ws -> ws.sendText("{\"type\":\"ptt_stop\"}", true));
    }

    private void send(Function<WebSocket, CompletableFuture<WebSocket>> frame) {
        if (connected()) attempt.send(frame);
    }

    @Override
    public void close() {
        if (attempt != null) attempt.abort();
        attempt = null;
        retryAt = 0;
        retrySeconds = 1;
    }

    void shutdown() {
        close();
        http.shutdownNow();
    }

    private static VoiceMessage parseText(String json) {
        try {
            if (!(JsonParser.parseString(json) instanceof JsonObject fields)) return null;
            return switch (string(fields, "type")) {
                case "speech_start" -> {
                    if (!(fields.get("sampleRate") instanceof JsonPrimitive rate) || !rate.isNumber()) yield null;
                    int hz = rate.getAsBigDecimal().intValueExact();
                    if (hz < 8000 || hz > 192000) yield null;
                    yield new VoiceMessage.Start(string(fields, "id"), string(fields, "bot"), string(fields, "text"), hz);
                }
                case "speech_end" -> new VoiceMessage.End(string(fields, "id"));
                case "transcript" -> new VoiceMessage.Transcript(string(fields, "speaker"), string(fields, "text"));
                case "error" -> new VoiceMessage.Error(string(fields, "message"));
                // The roster and remote PTT state don't change this client's controls.
                default -> null;
            };
        } catch (JsonParseException | IllegalArgumentException | ArithmeticException malformed) {
            return null;
        }
    }

    private static String string(JsonObject fields, String name) {
        if (fields.get(name) instanceof JsonPrimitive field && field.isString()) return field.getAsString();
        throw new IllegalArgumentException(name);
    }

    private static final class Attempt implements WebSocket.Listener {
        private final String player;
        private final ArrayBlockingQueue<VoiceMessage> inbound = new ArrayBlockingQueue<>(128);
        private final StringBuilder text = new StringBuilder();
        private final ByteArrayOutputStream binary = new ByteArrayOutputStream();
        private volatile boolean closed;
        private volatile boolean ready;
        private volatile WebSocket socket;
        private CompletableFuture<WebSocket> tail;
        private int pending;

        Attempt(String player) {
            this.player = player;
        }

        @Override
        public void onOpen(WebSocket ws) {
            socket = ws;
            if (closed) {
                ws.abort();
                return;
            }
            var hello = new JsonObject();
            hello.addProperty("type", "hello");
            hello.addProperty("client", "mod");
            hello.addProperty("player", player);
            tail = ws.sendText(hello.toString(), true).orTimeout(3, TimeUnit.SECONDS);
            tail.whenComplete((sent, error) -> {
                if (error != null) abort();
                else if (!closed) {
                    ready = true;
                    ws.request(1);
                }
            });
        }

        synchronized void send(Function<WebSocket, CompletableFuture<WebSocket>> frame) {
            if (closed) return;
            if (pending == MAX_PENDING_SENDS) {
                abort();
                return;
            }
            pending++;
            tail = tail.thenCompose(frame).orTimeout(3, TimeUnit.SECONDS);
            tail.whenComplete((sent, error) -> {
                synchronized (this) { pending--; }
                if (error != null) abort();
            });
        }

        @Override
        public CompletionStage<?> onText(WebSocket ws, CharSequence data, boolean last) {
            if (data.length() > MAX_MESSAGE_BYTES - text.length()) {
                abort();
                return null;
            }
            text.append(data);
            if (last) {
                var message = parseText(text.toString());
                if (message != null) enqueue(message);
                text.setLength(0);
            }
            if (!closed) ws.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onBinary(WebSocket ws, ByteBuffer data, boolean last) {
            if (data.remaining() > MAX_MESSAGE_BYTES - binary.size()) {
                abort();
                return null;
            }
            byte[] chunk = new byte[data.remaining()];
            data.get(chunk);
            binary.writeBytes(chunk);
            if (last) {
                AudioFrame.parse(ByteBuffer.wrap(binary.toByteArray())).ifPresent(this::enqueue);
                binary.reset();
            }
            if (!closed) ws.request(1);
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket ws, int status, String reason) {
            closed = true;
            return null;
        }

        @Override
        public void onError(WebSocket ws, Throwable error) {
            abort();
        }

        private void enqueue(VoiceMessage message) {
            if (!inbound.offer(message)) abort();
        }

        void abort() {
            closed = true;
            var ws = socket;
            if (ws != null) ws.abort();
        }
    }
}
