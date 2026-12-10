# Publishing the extension in the Chrome Web Store

What to upload, and text for the forms. Everything here describes the extension as it is in `extension/`; if you
change what it asks for or does, change this page too.

## Before you start

- A Chrome Web Store developer account (a one-time registration fee, and two-step verification on the Google
  account).
- Load `dist/extension/` in Google Chrome with **Load unpacked** and dictate with a real microphone, in Bengali
  and in English. The automated tests use a stand-in for the speech service, so this is the one check they
  cannot do.
- Screenshots, taken in Chrome with the extension loaded, 1280×800 or 640×400. At least one is required. Good
  ones: the mic bar over a text box while you dictate, and the settings page.

## Upload

`AmirusDictatorExtension.zip` from the repository root. `npm run build:extension` makes it; a unit test fails if
it does not match the sources. The store icon is the 128×128 icon inside the zip.

## Store listing

**Name:** Amirus Dictator: Bengali & English voice typing

**Summary** (from the manifest): Speak Bengali or English into any text box on any website. Free, no account,
nothing collected.

**Category:** Tools (or Accessibility)

**Language:** English

**Description:**

> Speak instead of typing, in Bengali or in English, on any website.
>
> Click into a text box, press Alt+Shift+D (or the extension’s button) and talk. A small bar shows what is being
> heard, and your words go in where the cursor is. Press the shortcut again to stop.
>
> • Bengali (Bangladesh or India) and English (US, UK or India); Alt+Shift+L switches language
> • Spoken punctuation: say দাঁড়ি, কমা, প্রশ্নবোধক চিহ্ন, নতুন লাইন, “comma”, “full stop”, “new line”
> • Automatic punctuation, spacing and English capitals; Bengali or Latin digits
> • Your own list of corrections for words the recognizer keeps getting wrong
> • Works in text boxes, text areas and rich-text editors: mail, chat, forms, comments
> • Never presses Enter: in a chat box “new line” makes a line break and does not send your message
> • Right-click a text box and choose “Dictate here with Amirus Dictator”
>
> Free. No account, no ads, no tracking. The extension has no server and sends nothing anywhere. Speech is
> turned into text by the speech service built into your browser (Google’s, in Chrome), which is the only thing
> that receives the audio, and only while dictation is on.
>
> It does nothing on a page until you start dictation there. It cannot type on Chrome’s own pages, in PDFs, or
> in editors that draw their own text, such as Google Docs.
>
> Made for Google Chrome. Other Chromium browsers can install it, but dictation depends on their own speech
> service: Brave, Opera and Vivaldi have none, and the one in Microsoft Edge fails in some versions.

**Homepage:** <https://amirusdev.github.io/AmirusDictator/>

## Privacy practices

**Single purpose:** Voice typing: turns what the user says into text and puts it into the text box they are
typing in.

**Permission justifications**

| Permission | Justification |
|---|---|
| `activeTab` | When the user presses the extension’s button or shortcut, the extension shows its mic bar in the current tab and inserts the dictated words into the text box that has the cursor. It needs access to that tab only, and only after that press. |
| `scripting` | Used together with `activeTab` to inject the script that shows the mic bar and inserts the text, at the moment the user starts dictation. Nothing is injected before that. |
| `offscreen` | Speech recognition needs a document, which a service worker does not have. An offscreen document runs the browser’s speech recognizer while dictation is on and is closed when it stops. |
| `storage` | Saves the user’s settings (language, accent, punctuation options, their list of corrections) in the browser. |
| `contextMenus` | Adds “Dictate here with Amirus Dictator” to the right-click menu of text boxes. |
| Host permission `<all_urls>` (optional) | Not granted at install. The user can turn on “Allow on all websites” in the settings; dictation then goes with them to other tabs, windows and sites, and can reach text boxes that a page shows in a frame from another site. Without it the extension works with `activeTab` alone. Even with it, nothing is injected into a page unless dictation is on. |

**Remote code:** No. All code is in the package; nothing is loaded or evaluated from the network.

**Data usage:** The extension collects no user data. Tick none of the data types. The three certifications
(no selling of data, no use unrelated to the single purpose, no use for creditworthiness or lending) all apply.

What to say if asked about the audio: the extension does not record, store or transmit audio. It calls the
browser’s built-in Web Speech API; the browser sends the audio to its own speech service under the browser
vendor’s privacy policy.

What to say if asked about page content: while dictation is on, the extension reads the few words before and
after the cursor in the text box being typed into, to decide spacing and capital letters. That text is used on
the spot and is neither stored nor sent anywhere.

**Privacy policy URL:** <https://amirusdev.github.io/AmirusDictator/privacy.html>

## After it is published

1. Put the store address into `EXTENSION_STORE_URL` in `app.js`. Settings in the web app then shows an **Add to
   Chrome** button instead of the steps for loading the zip by hand.
2. In `README.md`, replace the “Install it” steps with the store link.
3. For every later release: raise `version` in `extension/manifest.json`, run `npm run build:extension`, run
   `npm test`, upload the new zip.
