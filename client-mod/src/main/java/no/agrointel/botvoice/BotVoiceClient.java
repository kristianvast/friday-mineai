package no.agrointel.botvoice;

import com.mojang.blaze3d.platform.InputConstants;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientLifecycleEvents;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.keymapping.v1.KeyMappingHelper;
import net.fabricmc.fabric.api.client.networking.v1.ClientPlayConnectionEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.fabricmc.fabric.api.client.rendering.v1.hud.VanillaHudElements;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphicsExtractor;
import net.minecraft.resources.Identifier;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.phys.Vec3;

public final class BotVoiceClient implements ClientModInitializer {
    private static final String MOD_ID = "friday_bot_voice";
    private static final long NOTICE_DURATION = TimeUnit.SECONDS.toNanos(5);
    private final DaemonSocket daemon = new DaemonSocket();
    private final Microphone microphone = new Microphone();
    private final PlaybackDevice output = new PlaybackDevice();
    private final Map<String, Speech> speeches = new LinkedHashMap<>();
    private KeyMapping talk;
    private boolean captureStarted;
    private boolean triedMic;
    private boolean outputOpen;
    private Notice transcript;
    private Notice error;

    @Override
    public void onInitializeClient() {
        var category = KeyMapping.Category.register(Identifier.fromNamespaceAndPath(MOD_ID, "voice"));
        talk = KeyMappingHelper.registerKeyMapping(new KeyMapping("key.friday_bot_voice.talk", InputConstants.KEY_X, category) {
            @Override
            public void setDown(boolean down) {
                super.setDown(down);
                if (!down) releaseTalk();
            }
        });
        ClientTickEvents.END_CLIENT_TICK.register(this::tick);
        ClientPlayConnectionEvents.DISCONNECT.register((handler, client) -> closeWorld());
        ClientLifecycleEvents.CLIENT_STOPPING.register(client -> {
            closeWorld();
            daemon.shutdown();
        });
        HudElementRegistry.attachElementBefore(VanillaHudElements.CHAT,
                Identifier.fromNamespaceAndPath(MOD_ID, "status"), this::hud);
    }

    private void tick(Minecraft client) {
        if (client.level == null || client.player == null) {
            closeWorld();
            return;
        }
        String player = client.player.getGameProfile().name();
        long now = System.nanoTime();
        daemon.tick(player, now);
        if (!daemon.connected()) {
            microphone.close();
            captureStarted = triedMic = false;
            clearPlayback();
            transcript = error = null;
            return;
        }
        if (held(client)) {
            if (!triedMic) {
                triedMic = true;
                captureStarted = microphone.start();
                if (captureStarted) daemon.startCapture();
                else error = new Notice("microphone unavailable", now);
            }
            microphone.pump(daemon::audio);
        } else {
            releaseTalk();
        }

        for (VoiceMessage message; (message = daemon.poll()) != null;) {
            switch (message) {
                case VoiceMessage.Start start -> startSpeech(start, now);
                case VoiceMessage.End end -> {
                    var speech = speeches.get(end.id());
                    if (speech != null) speech.end();
                }
                case AudioFrame audio -> {
                    var speech = speeches.get(audio.id());
                    if (speech != null) speech.accept(audio.pcm());
                }
                case VoiceMessage.Transcript heard -> transcript = new Notice(
                        (heard.speaker().equals(player) ? "You" : heard.speaker()) + ": " + heard.text(), now);
                case VoiceMessage.Error failure -> error = new Notice(failure.message(), now);
            }
        }
        if (outputOpen && !speeches.isEmpty()) output.use(() -> updateSpeech(client));
    }

    private void startSpeech(VoiceMessage.Start start, long now) {
        if (!outputOpen) outputOpen = output.open();
        if (!outputOpen) {
            error = new Notice("voice playback unavailable", now);
            return;
        }
        output.use(() -> speeches.values().removeIf(speech -> {
            if (!speech.line.bot().equals(start.bot()) && !speech.line.id().equals(start.id())) return false;
            speech.close();
            return true;
        }));
        speeches.put(start.id(), new Speech(start));
    }

    private void updateSpeech(Minecraft client) {
        var camera = client.gameRenderer.mainCamera();
        var cameraPosition = camera.position();
        var playerPosition = client.player.position();
        float master = client.options.getSoundSourceVolume(SoundSource.MASTER)
                * client.options.getSoundSourceVolume(SoundSource.VOICE);
        speeches.values().removeIf(speech -> {
            Vec3 offset = null;
            double distance = 0;
            for (var player : client.level.players()) {
                if (!player.getGameProfile().name().equals(speech.line.bot())) continue;
                distance = player.position().distanceTo(playerPosition);
                var eyes = player.getEyePosition().subtract(cameraPosition);
                var left = camera.leftVector();
                var up = camera.upVector();
                var forward = camera.forwardVector();
                offset = new Vec3(-eyes.dot(new Vec3(left)), eyes.dot(new Vec3(up)), -eyes.dot(new Vec3(forward)));
                break;
            }
            if (speech.tick(offset, distance, master)) return false;
            speech.close();
            return true;
        });
    }

    private boolean held(Minecraft client) {
        return client.isWindowActive() && client.mouseHandler.isMouseGrabbed() && talkKeyDown(client);
    }

    // A key shared with another binding, such as Simple Voice Chat's push-to-talk, reaches only one
    // KeyMapping, so a keyboard key is read directly from the window.
    private boolean talkKeyDown(Minecraft client) {
        InputConstants.Key key = KeyMappingHelper.getBoundKeyOf(talk);
        if (key.getType() == InputConstants.Type.KEYBOARD) {
            return InputConstants.isKeyDown(key.getValue());
        }
        return talk.isDown();
    }

    private void releaseTalk() {
        if (captureStarted) {
            captureStarted = false;
            if (daemon.connected()) {
                microphone.finish(daemon::audio);
                daemon.stopCapture();
            } else {
                microphone.close();
            }
        }
        triedMic = false;
    }

    private void clearPlayback() {
        // Destroying the context releases all sources and queued buffers.
        speeches.clear();
        if (outputOpen) output.close();
        outputOpen = false;
    }

    private void closeWorld() {
        microphone.close();
        captureStarted = triedMic = false;
        daemon.close();
        clearPlayback();
        transcript = error = null;
    }

    private void hud(GuiGraphicsExtractor graphics, DeltaTracker time) {
        var client = Minecraft.getInstance();
        if (client.level == null || client.player == null) return;
        if (!daemon.connected()) {
            if (held(client)) draw(graphics, "voice offline", 6, 0xFF999999);
            return;
        }
        int y = 6;
        if (held(client)) {
            draw(graphics, "REC", y, 0xFFFF7777);
            y += 11;
        }
        for (var speech : speeches.values()) {
            draw(graphics, speech.line.bot() + ": " + speech.line.text(), y, 0xFFE0E0E0);
            y += 11;
        }
        long now = System.nanoTime();
        if (transcript != null && transcript.visible(now)) {
            draw(graphics, transcript.text(), y, 0xFFB7CFBA);
            y += 11;
        }
        if (error != null && error.visible(now)) draw(graphics, error.text(), y, 0xFFDBB698);
    }

    private static void draw(GuiGraphicsExtractor graphics, String text, int y, int color) {
        var font = Minecraft.getInstance().font;
        int width = Math.max(0, Math.min(290, graphics.guiWidth() - 12));
        if (font.width(text) > width) text = font.plainSubstrByWidth(text, Math.max(0, width - font.width("…"))) + "…";
        graphics.text(font, text, 6, y, color, true);
    }

    private record Notice(String text, long since) {
        boolean visible(long now) {
            return now - since < NOTICE_DURATION;
        }
    }
}
