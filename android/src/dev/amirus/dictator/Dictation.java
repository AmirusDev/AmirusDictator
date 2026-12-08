package dev.amirus.dictator;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;

import java.util.ArrayList;

/**
 * Runs the phone's speech recognizer and keeps it listening across pauses.
 * Shared by the keyboard (DictatorIME) and the floating mic (FloatingMic); each supplies a Sink for the text.
 */
final class Dictation implements RecognitionListener {
    interface Sink {
        /** Words heard so far in the current phrase; they may still change. */
        void partial(String text);

        /** A finished phrase, or "" when the current phrase ended with nothing to keep. */
        void result(String text);

        void state(boolean listening, String status);
    }

    private final Context context;
    private final SharedPreferences prefs;
    private final Sink sink;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable relisten = this::listen;
    private SpeechRecognizer recognizer;
    private boolean want, segmented, segmentSeen;
    private int emptyRounds, errorRounds;

    Dictation(Context context, SharedPreferences prefs, Sink sink) {
        this.context = context;
        this.prefs = prefs;
        this.sink = sink;
    }

    boolean listening() {
        return want;
    }

    boolean bengali() {
        return !"en".equals(prefs.getString("lang", "bn"));
    }

    String status() {
        return want ? "Listening · " + (bengali() ? "বাংলা" : "English") : "Tap the mic and speak";
    }

    void toggleLanguage() {
        prefs.edit().putString("lang", bengali() ? "en" : "bn").apply();
        restart();
        sink.state(want, status());
    }

    void start() {
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            sink.state(false, "Allow the microphone in the Amirus Dictator app");
            context.startActivity(new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(context)) {
            sink.state(false, "No speech service. Install or enable the Google app.");
            return;
        }
        want = true;
        emptyRounds = 0;
        errorRounds = 0;
        // One long session (Android 13+) loses no words between phrases, but some phones answer it with a weaker
        // on-device model, so it is opt-in.
        segmented = Build.VERSION.SDK_INT >= 33 && prefs.getBoolean("longSession", false);
        segmentSeen = false;
        listen();
    }

    /** Stops after delivering the phrase in progress. */
    void stop() {
        want = false;
        handler.removeCallbacks(relisten);
        if (recognizer != null) recognizer.stopListening();
        sink.state(false, status());
    }

    /** Stops at once and drops the phrase in progress. */
    void cancel() {
        want = false;
        handler.removeCallbacks(relisten);
        if (recognizer != null) recognizer.cancel();
        sink.state(false, status());
    }

    /** Drops the phrase in progress and keeps listening (after a manual key press or a language switch). */
    void restart() {
        if (!want || recognizer == null) return;
        recognizer.cancel();
        handler.removeCallbacks(relisten);
        handler.postDelayed(relisten, 150);
    }

    void destroy() {
        want = false;
        handler.removeCallbacksAndMessages(null);
        fresh();
    }

    private void halt(String message) {
        want = false;
        handler.removeCallbacks(relisten);
        if (recognizer != null) recognizer.cancel();
        sink.state(false, message);
    }

    private void fresh() {
        if (recognizer != null) recognizer.destroy();
        recognizer = null;
    }

    private void listen() {
        handler.removeCallbacks(relisten);
        if (!want) return;
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(context);
            recognizer.setRecognitionListener(this);
        }
        String locale = bengali() ? prefs.getString("bnLocale", "bn-BD") : prefs.getString("enLocale", "en-US");
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, locale);
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
        i.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.getPackageName());
        i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, false);
        if (segmented && prefs.getBoolean("keepListening", true)) {
            i.putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1500L);
        }
        try {
            recognizer.startListening(i);
        } catch (RuntimeException e) {
            halt("Could not start the speech service");
            return;
        }
        sink.state(true, status());
    }

    /** Decides what happens after a phrase or a silent round. */
    private void next() {
        if (!want) {
            sink.state(false, status());
        } else if (!prefs.getBoolean("keepListening", true)) {
            want = false;
            sink.state(false, status());
        } else if (emptyRounds >= 4) {
            halt("Paused after silence. Tap the mic to continue.");
        } else {
            handler.postDelayed(relisten, 40);
        }
    }

    private static String first(Bundle results) {
        ArrayList<String> list = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() || list.get(0) == null ? "" : list.get(0);
    }

    private void deliver(Bundle results) {
        String text = first(results).trim();
        if (text.isEmpty()) emptyRounds++;
        else emptyRounds = 0;
        errorRounds = 0;
        sink.result(text);
    }

    @Override
    public void onPartialResults(Bundle partialResults) {
        String text = first(partialResults);
        if (!text.isEmpty()) sink.partial(text);
    }

    @Override
    public void onResults(Bundle results) {
        deliver(results);
        next();
    }

    /** A finished phrase inside a long session; the session itself keeps listening. */
    @Override
    public void onSegmentResults(Bundle segmentResults) {
        segmentSeen = true;
        deliver(segmentResults);
    }

    @Override
    public void onEndOfSegmentedSession() {
        sink.result("");
        next();
    }

    @Override
    public void onError(int error) {
        sink.result("");
        if (!want) {
            sink.state(false, status());
            return;
        }
        boolean silence = error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT;
        if (segmented && !segmentSeen && !silence) {
            // This phone's speech service does not do long sessions: fall back to one phrase at a time.
            segmented = false;
            fresh();
            handler.postDelayed(relisten, 150);
            return;
        }
        switch (error) {
            case SpeechRecognizer.ERROR_NO_MATCH:
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                emptyRounds++;
                next();
                break;
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
            case SpeechRecognizer.ERROR_CLIENT:
                if (++errorRounds > 5) {
                    halt("The speech service is not responding. Tap the mic to retry.");
                } else {
                    fresh();   // a busy recognizer rarely recovers; a new one starts at once
                    handler.postDelayed(relisten, 150);
                }
                break;
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                halt("Microphone permission is missing. Open the Amirus Dictator app.");
                break;
            case SpeechRecognizer.ERROR_NETWORK:
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_SERVER:
                halt("Can't reach the speech service. Check your internet.");
                break;
            case SpeechRecognizer.ERROR_AUDIO:
                halt("The microphone is busy or unavailable.");
                break;
            default:
                halt("This language isn't available in your phone's speech service.");
        }
    }

    @Override
    public void onReadyForSpeech(Bundle params) {
        if (want) sink.state(true, status());
    }

    @Override
    public void onBeginningOfSpeech() {
    }

    @Override
    public void onRmsChanged(float rmsdB) {
    }

    @Override
    public void onBufferReceived(byte[] buffer) {
    }

    @Override
    public void onEndOfSpeech() {
    }

    @Override
    public void onEvent(int eventType, Bundle params) {
    }
}
