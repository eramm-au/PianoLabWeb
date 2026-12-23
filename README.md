# Piano Lab for the web

Play the piano and see the notes and the name of each chord, in a browser. A smaller sibling of the Piano Lab
Android app.

- **Microphone:** tap it and play any piano. Big chords may miss a note.
- **Touch:** touch keys to add or remove notes, or slide to the right one. **Clear** removes them all, and **Undo**
  brings them back.
- **Play:** plays the chord. Hold it down to roll the chord.
- **Key:** choose the key and the staff shows its key signature, and each chord its job.
- **Holding a chord:** tap its name to keep it on screen while playing on.
- **Connecting a digital piano:** by Bluetooth or USB cable, in Chrome on a computer or Android phone. Safari
  can't, and nor can Chrome on an iPhone; there, a MIDI browser from the App Store adds it. A cable is remembered, but
  Bluetooth has to be picked again on each visit.

Takes, voices, reverb and tuning are only in the Android app.

Sound is worked out on the device. Nothing is recorded or sent anywhere.

## Putting it online

It is plain files, with nothing to build. GitHub Pages can serve them: **Settings → Pages → Deploy from a branch**,
then **main** and **/ (root)**. The microphone only works over https, which Pages provides.

## Where things are

| File | Job |
| --- | --- |
| `app.js`, `index.html`, `style.css` | The screen, and what happens when |
| `theory.js` | Naming chords, their job in a key, and key signatures |
| `draw.js` | The staff and the keyboard |
| `audio.js`, `microphone.js`, `listener.js` | Playing chords, and getting sound from the microphone |
| `detector.js`, `notes.bin` | Working out which keys are sounding |
| `midi.js` | A connected piano |

`theory.js`, `detector.js` and `draw.js` are ports of the Android app's code. Change both together.

## Credits

The piano sound is from Salamander Grand Piano V3 by Alexander Holm, licensed
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), shortened and compressed. The detector was trained partly
on it too, and on tonejs-instruments piano samples.

Fonts are subsets of Sora and Bravura, renamed because they were modified. Both use the SIL Open Font License; the full
texts are in `licenses`.
