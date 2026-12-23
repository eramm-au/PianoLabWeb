# Piano Lab for the web

Play the piano and see the notes and the name of each chord, in a browser. A smaller sibling of the Piano Lab
Android app.

- **Microphone:** tap it and play any piano. Big chords may miss a note.
- **Touch:** touch keys to add or remove notes, or slide to the right one. **Clear** removes them all, and **Undo**
  brings them back.
- **Play:** plays the chord. Hold it down to roll the chord.
- **Key:** choose the key and the staff shows its key signature, and each chord its job.
- **Holding a chord:** tap its name to keep it on screen while playing on.
- **Takes:** everything played on a connected piano is remembered. Eight quiet seconds end a take. Tap **Keep** to keep
  it; otherwise it stays under Recent for a week. By microphone, only kept takes are saved. Takes play back on the piano
  itself, or through the speaker, and export as MIDI or sound files.
- **Connecting a digital piano:** by Bluetooth or USB cable, in Chrome on a computer or Android phone. Safari
  can't, and nor can Chrome on an iPhone; there, a MIDI browser from the App Store adds it. A cable is remembered, but
  Bluetooth has to be picked again on each visit.

Voices, reverb, tuning, and folders and stars for takes are only in the Android app.

Everything stays on the device. Takes are kept in the browser's own storage, so clearing it deletes them, and they don't
move between browsers. Safari can erase them after a week without a visit, unless the page is on the Home Screen.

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
| `takes.js`, `tape.js` | Recording takes from a piano and from the microphone, and writing MIDI files |
| `store.js`, `player.js` | Saving takes, and playing them |

`theory.js`, `detector.js`, `draw.js`, `takes.js` and `tape.js` are ports of the Android app's code. Change both together.

## Credits

The piano sound is from Salamander Grand Piano V3 by Alexander Holm, licensed
[CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), shortened and compressed. The detector was trained partly
on it too, and on tonejs-instruments piano samples.

Fonts are subsets of Sora and Bravura, renamed because they were modified. Both use the SIL Open Font License; the full
texts are in `licenses`.
