# Amirus Dictator

Free Bengali and English voice typing. Speak, and your words become text, with spoken punctuation and automatic
clean-up. No account, no ads, no tracking, no server.

**Use it now: <https://amirusdev.github.io/AmirusDictator/>**

| | What it does | How to get it |
|---|---|---|
| **Web app** | Dictate into a page, then copy, share or save the text. Installs as an app and opens offline. | Open the link above |
| **Chrome extension** | Dictate straight into text boxes on other websites | [Chrome extension](#chrome-extension) below |
| **Windows helper** | Types what you say into any Windows app (Word, WhatsApp, …) | `AmirusDictatorHelper.exe`, from Settings in the web app |
| **Android app** | A voice keyboard and a floating mic for any Android app | `AmirusDictator.apk`, from Settings in the web app |
| **iPhone and iPad** | The web app, in Safari | [iPhone and iPad](#iphone-and-ipad) below |

## Where it works

Amirus Dictator does not recognize speech itself. It uses the speech service built into the browser or phone, so
what works depends on that service.

| Browser or device | Dictation | Bengali |
|---|---|---|
| Google Chrome on Windows, Mac, Linux, ChromeOS | Yes | Yes |
| Google Chrome on Android | Yes | Yes |
| Safari on iPhone and iPad (iOS 14.5 or later), Safari on Mac | Yes | Only where Apple offers Bengali dictation |
| Microsoft Edge | Unreliable. Edge has a speech service of its own, which fails with a network error in some versions. The app says so and suggests Chrome. | Not checked |
| Other browsers on iPhone and iPad, and links opened inside other apps | No. Apple lets only Safari recognize speech. The app says so. | |
| Firefox, Brave, Opera, Vivaldi | No, or not checked. They have no speech service that this project could use. The app says so when dictation cannot start. | |

Dictation needs an internet connection, because the speech services run online. The app itself opens without one.

## Web app

- Bengali (Bangladesh or India) and English (US, UK or India), switched with one tap or `Ctrl` `Shift` `L`
- Start and stop with the mic button or `Ctrl` `Space`
- Spoken punctuation: দাঁড়ি, কমা, প্রশ্নবোধক চিহ্ন, নতুন লাইন, “comma”, “full stop”, “new paragraph” and more
- Automatic punctuation, spacing, English capitals, Bengali or Latin digits, and your own list of corrections
- Undo, copy, share (phones) or save as a file (computers); the text is kept on your device between visits
- Light and dark themes, adjustable text size, works with a keyboard and with a screen reader
- Installs from the browser’s menu in Chrome and Edge

## Chrome extension

For Google Chrome, version 116 or later, on Windows, Mac, Linux and Chromebooks. It also installs in other
Chromium browsers, where dictation depends on that browser’s own speech service (see the table above).

**Install it** (until it is in the Chrome Web Store):

1. Download [`AmirusDictatorExtension.zip`](AmirusDictatorExtension.zip) and unzip it.
2. Open `chrome://extensions`, switch on **Developer mode**, choose **Load unpacked** and pick the unzipped folder.

**Use it:** click into a text box on any page and press `Alt` `Shift` `D`, or click the extension’s button. A small
bar shows what it hears; the words go in at the cursor. Press the shortcut again to stop. `Alt` `Shift` `L`
switches language. You can also right-click a text box and choose **Dictate here with Amirus Dictator**.
Dictation also stops when you go to another tab or window, or to another site in the same tab.

It works in ordinary text boxes, text areas and rich-text editors (the `contenteditable` kind that most mail and
chat sites use). Large sites build their text boxes on editors that keep the text themselves, so the extension
types the way a keyboard does: it announces each piece first, and the editor writes it itself if it wants to. It
is tested against Quill, Lexical, ProseMirror, Tiptap, Draft.js, Slate, CKEditor 5, TinyMCE, Trix and CodeMirror
(`npm run test:editors`). The tests run those editors, not the sites built on them, so try the sites you care
about.

**It never presses Enter.** In chat boxes Enter sends the message, so “new line” goes in as a line break, the
one `Shift` `Enter` makes, and “new paragraph” as two of them, which leaves an empty line. In a box that holds a
single line, such as a title, a space goes in instead.

It cannot type on Chrome’s own pages, in PDFs, or in editors that draw their own text, such as Google Docs.

**What it asks for, and why**

| Permission | Why |
|---|---|
| `activeTab`, `scripting` | To put the mic bar and your words into the page you start dictation on, and only that page |
| `offscreen` | Chrome needs a hidden page of the extension to hold the microphone while you dictate |
| `storage` | Your settings, kept in the browser |
| `contextMenus` | The right-click entry |
| All websites (optional, off by default) | Only if you switch on **Allow on all websites**: dictation then goes with you to other tabs, windows and sites, and reaches text boxes that a page shows from another site |

It has no access to any site until you start dictation there, and it sends nothing anywhere: there is no network
code in it, which `tests/unit/extension.test.js` checks. See [Privacy](https://amirusdev.github.io/AmirusDictator/privacy.html).

Publishing it in the Chrome Web Store is described in [docs/chrome-web-store.md](docs/chrome-web-store.md).

## iPhone and iPad

Open the web app in Safari. For an icon, tap **Share**, then **Add to Home Screen**. If iOS shows an **Open as Web
App** switch there (iOS 26 and later), turn it off, so that the icon opens Safari.

The reason: Apple lets Safari itself recognize speech and, as a rule, nothing else. Not a web app opened from the
Home Screen ([WebKit bug 225298](https://bugs.webkit.org/show_bug.cgi?id=225298)), not another browser, not the
browser built into another app. The app is set up around that:

- Its manifest asks iOS for a Home Screen icon that opens Safari (`"display": "browser"`), while Chrome and Edge
  still install it as an app window (`"display_override": ["standalone"]`).
- If it is opened as a web app anyway and Apple’s recognizer refuses or stays silent, the app says so within a
  few seconds and explains how to get to Safari, instead of showing “Listening” for ever.
- In another browser, or in a link opened inside another app, it tells you to open Safari.

The page itself is built for iOS: it respects the notch and the home indicator, stays above the keyboard, does
not zoom when a field is tapped, and listens phrase by phrase, which is how Apple’s recognizer works.

What a web page cannot change on iOS:

- **Languages.** Apple’s service decides. English works. Bengali works only if the device offers Bengali
  dictation; if it does not, the app says so and suggests English.
- **Other apps.** A web page cannot type into other apps, so copy or share the text. A system-wide voice
  keyboard would need a native iOS app, which this project does not have.

## Privacy

Nobody behind this project receives your voice or your text. The audio goes from your browser or phone to its own
speech service (Google, Microsoft or Apple) and nowhere else; text and settings stay on your device. The full
statement is in [privacy.html](https://amirusdev.github.io/AmirusDictator/privacy.html).

## Development

The web app and the extension are plain HTML, CSS and JavaScript: there is no build step for the site, and no
runtime dependency. Node 22 or later is needed only for the tools.

```bash
npm ci
```

```bash
npx playwright install chromium
```

```bash
npm start
```

```bash
npm test
```

| Command | What it does |
|---|---|
| `npm start` | Serves the repository at <http://127.0.0.1:5173/>, an address the Windows helper accepts |
| `npm test` | Lint, unit tests and end-to-end tests |
| `npm run lint` | ESLint |
| `npm run test:unit` | Text clean-up, speech engine, helper protocol, and checks of the site and the extension package |
| `npm run test:e2e` | The app and the extension in a real browser (`BROWSER=webkit` for Safari’s engine) |
| `npm run test:editors` | The extension in the editors that large sites are built on. Installs them into `tests/editors/` first; not part of `npm test` |
| `npm run build:extension` | Builds `dist/extension/` and `AmirusDictatorExtension.zip` |
| `npm run icons` | Redraws the icons in `icons/` and `extension/icons/` |

**After changing anything in `extension/`, `core/` or `fonts/`, run `npm run build:extension` and commit the new
zip.** A unit test fails if the zip does not match the sources.

### Layout

```
index.html, app.js, app.css     the web app
boot.js                         theme and window mode, before the first paint
sw.js, manifest.webmanifest     offline start and installation
privacy.html, 404.html, page.css
core/text.js                    clean-up of each phrase: punctuation, spacing, commands   (shared)
core/speech.js                  the recognizer: restarts, pauses, errors                  (shared)
core/live.js                    what the Windows helper types while you speak
core/tokens.css                 colours, type and spacing                                 (shared)
extension/                      the Chrome extension’s own files
scripts/                        local server, extension build, icon drawing
tests/unit/                     node:test, no browser
tests/e2e/                      Playwright, with a stand-in for the speech service
tests/editors/                  the extension in real rich-text editors, which npm installs there
helper/                         Windows helper (C#, built with helper/build.cmd on Windows)
android/                        Android app (Java, built with android/build.sh)
```

The files marked *shared* are used by both the web app and the extension. The extension build copies them, so
there is one copy to edit.

### What the tests cover, and what they cannot

The end-to-end tests drive the real pages and the real extension in Chromium, and the web app again in WebKit,
the engine of Safari. In place of the speech service they use a stand-in recognizer
(`tests/e2e/helpers/fake-speech.js`) that follows the Web Speech API, including the ways Chrome, Android and
Safari differ. They cover dictation, clean-up, settings, storage, offline start, updates over a slow or failing
server, installability, the Windows helper’s protocol, accessibility (axe, WCAG 2.2 AA, keyboard use) and
layouts from a small phone to a desktop.
One test runs Chrome’s own recognizer inside the extension, to see that Chrome allows it there. The unit tests
put the speech engine through 3,000 dictations with a recognizer that misbehaves at random, in the ways real ones
do, and check that no word is lost, comes twice or comes out of order. Another 3,000 go through live typing, with a
recognizer that keeps rewording what it has heard. The unit tests also run the Android app’s copy of the text
clean-up (`TextFix.java`) against the same phrases as the web one, when a JDK is installed.

`npm run test:editors` dictates through the extension into ten rich-text editors in nineteen set-ups: most of
them once as a document and once as a chat box where Enter sends. It asks the editor itself what text it holds,
checks that nothing was sent, and then goes on typing by hand. The editors come from npm at the versions in
`tests/editors/package-lock.json`; `tests/e2e/pages/editors.js` has a small stand-in for each way they follow
typing, so the everyday tests cover the same ground without them.

They cannot cover a real microphone, the real speech services, or a real iPhone. Before a release, check by hand:

- Google Chrome on a computer: dictate a few sentences in Bengali and in English
- The extension, loaded from `dist/extension/`: dictate into the sites you care about
- Safari on an iPhone: in the browser, and from a Home Screen icon
- Chrome on Android
- The Windows helper and the Android app, if their sources changed

### Releasing

1. Set the version: `version` in `package.json` and `VERSION` in `app.js` for the web app (a test keeps them the
   same), `version` in `extension/manifest.json` for the extension.
2. `npm run build:extension`, then `npm test`.
3. Merge to `main`. GitHub Pages serves the repository as it is, and may need up to ten minutes until it does.
   People get the new version the next time they open the app with a connection, or the time after that if the
   connection takes more than four seconds to bring all of it. The copy kept for offline use is then replaced as a
   whole (`sw.js`), so that a page never runs with scripts from another release. The one exception is a release that
   goes out in the very seconds in which somebody opens the app: the server may then deliver files of both. The next
   visit puts that right.
4. For the extension, upload the new `AmirusDictatorExtension.zip` to the Chrome Web Store.

The Windows helper and the Android app are built on a Windows machine with the scripts in their folders. The
built `AmirusDictatorHelper.exe` and `AmirusDictator.apk` are committed so that the web app can offer them.

## Credits

The typeface is [Anek Bangla](https://github.com/EkType/Anek) by Ek Type, used under the SIL Open Font License
(`fonts/OFL.txt`).
