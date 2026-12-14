package no.agrointel.botvoice;

sealed interface VoiceMessage permits AudioFrame, VoiceMessage.Start, VoiceMessage.End,
        VoiceMessage.Transcript, VoiceMessage.Error {
    record Start(String id, String bot, String text, int sampleRate) implements VoiceMessage {}
    record End(String id) implements VoiceMessage {}
    record Transcript(String speaker, String text) implements VoiceMessage {}
    record Error(String message) implements VoiceMessage {}
}
