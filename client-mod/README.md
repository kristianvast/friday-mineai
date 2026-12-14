# Friday Bot Voice

Client-only mod for Minecraft 26.3, Fabric Loader 0.19.5, Fabric API
0.161.0+26.3 and Java 25. Hold **X** in-world to talk to the bots (it works alongside Simple Voice Chat on the same key). Rebind
**Talk to bots** under **Bot Voice** in Controls. The daemon must be listening
on `ws://127.0.0.1:25599/ws`.

Build with `JAVA_HOME` pointing at Java 25 and run `./gradlew build`. The
standalone checks run as part of `build`; run them alone with
`./gradlew standaloneTest`. Install the regular jar from `build/libs/` into a
compatible Fabric instance alongside Fabric API. This project uses the
unobfuscated game jar: there are no mappings or remap step.

Speech spatializes against the game camera if the bot is loaded and at most
48 blocks from the local player. Otherwise it plays centered through the radio
filter. Speech captions stay up until queued audio drains, not just until
the daemon sends its end-of-stream marker. Only a transcript with your exact
player name is labeled `You:`; other speakers keep their own names.
