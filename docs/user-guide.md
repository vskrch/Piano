# Piano61 user guide

The default sound is **Development sound • Salamander Grand**, sampled from a Yamaha C5 acoustic grand. Yamaha PSR-E383 voice 001 remains unavailable.

## Play

1. Open the app. The first visit starts with a short tour: find Middle C, number your fingers, and learn the three practice steps. Press **Start**, or tap **Turn on sound**. Opening Learn Steps or tapping a key also starts loading. **Help** in the header reopens the tour.
2. Wait for **Ready**. Do not play during **Preparing**.
3. Touch or click keys. Use two or more fingers. Drag across keys for a glissando. Touch starts at a fixed velocity of 96. For expressive playing, choose **Loudness from where you tap** in Settings. Tap closer to the bottom of each key for a louder note.
4. **Panic** stops every sounding note. Escape also panics.
5. **Grand piano reset** in Settings returns to the development grand, transpose 0 and A4 440. Master level and saved takes stay.

## Learn Steps

1. Select **Learn Steps**. Eighteen lessons run from **Meet Middle C** through **Sa Re Ga Ma**. On a phone, tap **Lessons** to open the list.
2. Choose **1 Listen**, **2 Wait for me**, or **3 Play in time**.
3. In Wait for me, press the highlighted note. A missed note gives a direction cue. For a chord, add the highlighted notes until the step advances.
4. Choose **Right**, **Left**, or **Both**. With one hand selected, the app plays the other hand and moves on.
5. **Play in time** counts four clicks, then scores each note. Stars stay on this device.
6. Choose an act to practice a short section. **Loop** repeats the selection. Changing speed during playback restarts the passage. Finish the lesson and select **Next lesson** to continue.
7. Settings → **Key labels** → **Sa Re Ga** puts Sa on the key note of the current lesson.
8. New to the piano? Tap **Sticky notes**, then **Teach me**, to learn the tune one line at a time from letters. See [Sticky notes](play-along.md#sticky-notes).
9. To play a lesson on a real keyboard while the iPad listens, see [Play on my piano](play-on-my-piano.md).

## Song Lab

1. Upload an audio or video file up to 100 MB, or choose **Try Sample Song**. Both paths use the on-device AI; the sample is a clean 12-step melody. The first song downloads about 22 MB of models, then analysis also works offline. For a sung song, the app separates the vocals, follows the sung melody, and finds the chords and bass in the music without the voice. The summary says where the melody came from: the vocals, a lead line, or the top notes. When the recording is tuned away from A440 by 10 cents or more, it shows the offset; notes are rounded to the nearest key after it. The map covers the full recording up to 10 minutes. Full keeps the original detected octaves in playback and export. The coach shifts out-of-range keys by octaves to fit the keyboard. Use **Original** to listen to your local file. **Play Keys** pauses it and plays the piano arrangement. Full retains individual detected strikes for playback and MIDI export. On long maps the step strip follows the current act. If the vocal models could not load, Song Lab says so and the melody then comes from the instruments; check your connection and analyse again for the sung tune. A song without singing can still confuse accompaniment with melody. If Song Lab says the on-device AI could not run, reload the page (or reopen the installed app) and analyse again, because basic detection is much less accurate on real songs.
2. Read the key, tempo, chords and detected notes. Pick **Easy · Melody**, **Medium · Melody + Bass**, or **Full · All notes**, then follow the coach plan: slow to 50%, loop one act, use Wait mode for one hand, then Play in time for stars.
3. For uploaded recordings, open **Review notes** or **Next flagged step**. Flags can mean an unclear sung pitch (breathy, very fast or ornamented singing), weak pitch evidence, disagreement between detectors or a wide reach. Unflagged notes can also be wrong. Compare **Hear original here** with **Hear piano**. Wait mode pauses so you can try the keys freely.
4. Choose a pitch or **Remove** for each note, then confirm. Removing every note deletes the step. **Undo last edit** restores the last change while the panel stays open. Corrections apply only to this arrangement. Use **Export practice MIDI** before reloading or replacing the song. Close review to resume Wait mode.
5. A YouTube link can be a watch-along reference or a source for transcription. In the local app (`npm run dev` or `npm run preview`), **Transcribe from link** fetches the video's audio through the same-origin local helper and runs the on-device AI on it, exactly like an uploaded recording. With a cloud transcription service configured, **Transcribe from link** asks that service instead. On a static host without the helper, add a cloud service or upload a local audio copy you have permission to use. Only transcribe content you have the right to use.
6. **MP3 to sticky notes** opens the finished song as [Sticky notes](play-along.md#sticky-notes), the simplest view for a beginner.
7. **Watch here** embeds the reference. **Export practice MIDI** saves the current practice map.

### Following a singer

Use **Easy · Melody** for a simpler right-hand line. **Original octave** appears when the detected register differs from Easy. **Expressive melody** follows more pitch changes in a detected vocal line, so it can require faster playing. Both preserve detected octaves in playback and MIDI export. The keyboard can move cues by whole octaves to keep them in reach. A short instrumental phrase between vocal lines can appear when both pitch detectors agree. Check flagged notes against **Original** before practising them.

In Song Lab the piano and live keys follow the estimated recording tuning. Your usual A4 setting still applies outside Song Lab. MIDI export contains note numbers and timing, so playback elsewhere may differ in tuning. Sargam labels use **Estimated Sa** when drone and vocal evidence agree. If Sa is uncertain, they use the displayed key.

Flagged notes can get a second opinion from an automatic repeat check and, optionally, your own AI service: see [Song Lab second pass](song-lab-second-pass.md).

### Optional cloud transcription

Song Lab is on-device by default. In the local app (`npm run dev` or `npm run preview`), YouTube links need no cloud service: the local helper fetches the audio over the same origin and the on-device AI transcribes it. A cloud service is opt-in and only runs when you open **Cloud transcription (optional)**, enter an endpoint, tick **Use a cloud transcription service** and confirm you have the right to use the song with it (an uploaded recording or a pasted YouTube link). The endpoint and an optional access token stay in this browser; clearing site data removes them.

- The endpoint must be https (http is allowed only on localhost). A small proxy you host should hold any provider API key, so it never ships in the app.
- For an uploaded recording the request is `POST` with `content-type: audio/wav`, `x-piano61-schema: 1` and, when set, `authorization: Bearer <token>`. The body is a mono 16-bit WAV at 22.05 kHz (about 1.3 MB per minute).
- For a YouTube link (via **Transcribe from link**, when a cloud service is enabled) the request is the same `POST` with `content-type: application/json` and body `{"kind": "youtube", "youtubeId": "<11-character video id>"}`. Your service fetches the audio itself — only for content you have the rights to process — and answers the same notes JSON below. It may include `"durationSec"` (seconds, 0–1800) for the song length; without it the app uses the last note's end.
- The response is JSON: `{"notes": [{"midi": 60, "startMs": 300, "durationMs": 500, "velocity": 90, "confidence": 0.9}], "bpm": 120}`. Only `midi` (21–108), `startMs` and `durationMs` are required; `velocity` (1–127), `confidence` (0–1), `bpm` (40–300) and `durationSec` are optional.
- Piano61 still builds the key map, chords, acts, fingering and review locally. For an uploaded recording, a failed request, timeout, invalid payload or cancel message falls back to the on-device models and says why.
- Audio leaves the device only for the endpoint you configure. Upload only recordings you may share, and keep private material off third-party services.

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
