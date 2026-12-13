# Piano61 user guide

The default sound is **Development sound • Salamander Grand**, sampled from a Yamaha C5 acoustic grand. Yamaha PSR-E383 voice 001 remains unavailable.

## Play

1. Open the app. The first visit starts with a short tour: find Middle C, number your fingers, and learn the three practice steps. Press **Start**, or tap **Turn on sound**. Sound unlocks only from that gesture. **Help** in the header reopens the tour.
2. Wait for **Ready**. Do not play during **Preparing**.
3. Touch or click keys. Use two or more fingers. Drag across keys for a glissando.
4. **Panic** stops every sounding note. Escape also panics.
5. **Grand piano reset** in Settings returns to the development grand, transpose 0 and A4 440. Master level and saved takes stay.

## Learn Steps

1. Select **Learn Steps**. Eighteen lessons run from **Meet Middle C** through **Sa Re Ga Ma**. On a phone, tap **Lessons** to open the list.
2. Choose **1 Listen**, **2 Wait for me**, or **3 Play in time**.
3. In Wait for me, press the highlighted note. A missed note gives a direction cue. For a chord, add the highlighted notes until the step advances.
4. Choose **Right**, **Left**, or **Both**. With one hand selected, the app plays the other hand and moves on.
5. **Play in time** counts four clicks, then scores each note. Stars stay on this device.
6. Choose an act to practice a short section. Finish the lesson and select **Next lesson** to continue.
7. Settings → **Key labels** → **Sa Re Ga** puts Sa on the key note of the current lesson.

## Song Lab

1. Upload an audio or video file up to 100 MB, or choose **Try Sample Song**. Both paths use the on-device AI model; the sample is a clean 12-step melody. Start with solo piano or a clear melody. The map covers up to the first 150 seconds.
2. Read the key, tempo, chords and detected notes. Pick **Easy · Melody**, **Medium · Melody + Bass**, or **Full · All notes**, then follow the coach plan: slow to 50%, loop one act, use Wait mode for one hand, then Play in time for stars.
3. A YouTube link is a watch-along reference. The app does not download or isolate YouTube audio. Upload a local audio copy you have permission to use.
4. **Watch here** embeds the reference. **Export practice MIDI** saves the current practice map.

## iPad on your Wi-Fi

```bash
npm run build
npm run ipad
```

`npm run ipad` serves the built app on your local network at port 4173. Open `http://<this-computer-LAN-IP>:4173` on the iPad. Plain HTTP is enough to play. Add to Home Screen and offline install need HTTPS, which this preview does not provide. Turn the Ring/Silent switch off if the iPad stays silent; the app asks iOS for playback audio, and that path is unverified on a physical iPad.

## Performance controls

- Sustain is momentary unless **Latch** is on in Settings.
- Transpose ±12. A4 427.0–453.0 Hz in 0.2 Hz steps.
- Metronome uses the audio clock. Tap sets tempo. Count-in waits for the current meter.
- Record, Play, Pause, Stop. Takes stay in this browser. MIDI and WAV export the development take.
- Settings holds dual/split, part levels, effects, labels, theme, dual-row view, dual start, metro level and MIDI.
- **Fullscreen** expands the playing surface. **Perform** hides settings and keeps Sustain plus Panic.

## Offline

After the service worker installs and the grand finishes loading, the keyboard can reload from the local cache. A successful AI import also caches its model assets. The browser can evict local caches. Airplane-mode iPad install remains unverified.

## Limits

Yamaha 001, certified effects and iPad latency gates remain blocked until rights, reference vectors and a physical iPad exist.
