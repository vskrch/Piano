# Play on my piano

Play a Learn Steps lesson or a Song Lab arrangement on a real keyboard, such as a Yamaha, with the iPad standing on its music rest. The app listens through the microphone and checks each step.

The mode is off until you turn it on. While it is off, the app never opens the microphone.

## Turn it on

1. Open **Learn Steps** or **Song Lab** and pick a lesson or arrangement.
2. Tap **🎹 Play on my piano** in the practice controls. Allow the microphone when the browser asks.
3. The panel shows a red dot and **Listening**. The bar beside it moves with the sound it hears. Sound stays on this device: nothing is recorded or uploaded.
4. Tap **Play on my piano** again to turn it off. Listening also stops when you switch to free play, hide the app or leave the page. Turn it on again when you come back.

## What it checks

- **2 Wait for me:** play the highlighted key on your keyboard. A heard note counts as if you had tapped it. **✓ Right!** moves the lesson on. A wrong note shows, for example, **✗ That was D4 — try E4** and flashes that key red. If the sound was too soft or unclear, the app asks you to play it again a little firmer.
- **3 Play in time:** each note you play is scored for timing from the moment you struck it, as with screen keys.
- **1 Listen**, Song Lab review, and any time Song Lab's **Original** recording is playing, only show what the microphone heard (**Heard: C4 E4 G4**). The keys it heard flash blue.

The app's own sound (demos, the other hand, Hear it) is ignored, so it does not count against you.

## Help when a step is hard

- **Hear it** plays the step's notes together, softly. **Show me** plays them one at a time and lights each key blue as it sounds.
- After two misses on a step, a hint tells you which finger to use. After three, **Skip for now** moves on; the step is marked for a recheck and a skipped step never counts as a hit.
- At the end of a run the panel shows how many steps you played right first time and how many to recheck. **Recheck** replays only those steps. A recheck never changes your stars.

## Any octave counts

Tick **Any octave counts** in the panel to accept the right note in any octave. Use it when your keyboard has fewer keys than the song needs, or when the microphone sometimes hears a key an octave off. A note with the wrong name still counts as wrong. The setting is saved on this device when storage is available. It also applies to MIDI and screen keys within the app's 61 keys (C2–C7); notes outside that range are ignored. For the large Stand view and the other play-along options, see [Play along on your own keyboard](play-along.md).

## Check my keyboard

If your keyboard has transpose pressed, or is tuned away from standard pitch, its keys sound different notes from the ones you press. Tap **Check my keyboard**, play middle C once, then **Use this**. The panel shows the offset it found, for example **+2 semitones ±0 cents**. **Try again** repeats the check. The setting is saved on this device; **Tuning: standard** means no offset.

## If listening stops

- **Paused — microphone interrupted:** iOS took the microphone, for example for a call or Siri. Listening picks up again when sound comes back.
- **Paused — tap to resume:** the app's audio was interrupted. Tap the message to carry on.
- **Microphone stopped** or **Couldn't keep listening:** the microphone was taken away or listening broke. Tap **Play on my piano** to start again.

## Good to know

- Talking, counting aloud or singing near the iPad can be heard as notes, but it is rarely counted wrong. A voice between the keys, a sliding or wavering voice (vibrato), and a hum or sung note that swells up over about 60 ms or more and holds a fairly even loudness are shown as heard and almost never counted as a mistake, even when they sit exactly on a key (in our tests about 0 to 10 percent still did). A quiet hum under a key you play is ignored too, while the key you play still counts. A voice that starts quickly (an attack of about 30 ms or less, or a sharp "ta") and holds perfectly steady, with no vibrato, is **not** ignored and can count as a wrong note. Neither is a hum that is already going before you play, or a voice below about 110 Hz or above about 1 kHz (a whistle, or a very high voice). Keys you strike are not ignored in our chord, repeated-note and legato tests. In a very echoey room (a long reverb about as loud as the piano itself) a few chord notes may not be scored in Play in time, about 3% fewer than before.
- The mic ignores the app's own sound. In Wait for me, a note you play at the same moment as the app (the other hand, Hear it, Show me) is not judged. In Play in time with one hand, a note you play together with the app's other-hand note may not be heard and can count as missed. The same goes for notes right on a count-in or metronome click. While Song Lab's **Original** plays, nothing is judged.
- The app's own sound follows its **Transpose** and part octaves: with Transpose at +2, an app note on C4 is heard as D4 and is still ignored. Check my keyboard is separate: it only describes your keyboard.
- While the **Watch here** video in Song Lab plays, Play on my piano shows what it hears but does not judge it; when you pause the video it judges again. If the player cannot report its state, an open player counts as playing.
- The plain-HTTP `npm run ipad` preview can't use the microphone on a real iPad. Use the published site.

## Tips and limits

- Place the iPad close to the keyboard's speakers and play at a normal volume in a quiet room.
- On iPad, if the panel says **Microphone blocked**, open Settings › Apps › Safari › Microphone, choose Allow, then reload.
- Browsers allow the microphone only on HTTPS or on this computer (localhost); elsewhere the panel says the browser can't use the microphone.
- Tested with recorded piano samples (Salamander Grand) and synthetic tones, not yet on a real iPad with a keyboard.
- Listening is approximate. Fast passages, sustained pedal and loud rooms can cause missed or wrong readings. Screen keys and MIDI keyboards keep working while listening is on.
