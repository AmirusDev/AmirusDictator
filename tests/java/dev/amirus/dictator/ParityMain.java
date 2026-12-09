package dev.amirus.dictator;

import android.content.SharedPreferences;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

/**
 * Runs phrases through the Android app's TextFix so tests/unit/text.test.js can compare it with core/text.js.
 * Each input line is tab-separated: raw, before, "bn" or "en", then key=value settings; every field is Base64.
 * Each output line is "=" followed by the Base64 of what TextFix returned.
 */
public final class ParityMain {
    private static String decode(String field) {
        return new String(Base64.getDecoder().decode(field), StandardCharsets.UTF_8);
    }

    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        PrintStream out = new PrintStream(System.out, true, "UTF-8");
        String line;
        while ((line = in.readLine()) != null) {
            if (line.isEmpty()) continue;
            String[] fields = line.split("\t", -1);
            final Map<String, String> settings = new HashMap<>();
            for (int i = 3; i < fields.length; i++) {
                String pair = decode(fields[i]);
                int eq = pair.indexOf('=');
                settings.put(pair.substring(0, eq), pair.substring(eq + 1));
            }
            SharedPreferences prefs = new SharedPreferences() {
                @Override
                public boolean getBoolean(String key, boolean defValue) {
                    return settings.containsKey(key) ? "true".equals(settings.get(key)) : defValue;
                }

                @Override
                public String getString(String key, String defValue) {
                    return settings.containsKey(key) ? settings.get(key) : defValue;
                }
            };
            String result = TextFix.process(decode(fields[0]), decode(fields[1]), "bn".equals(decode(fields[2])), prefs);
            out.println("=" + Base64.getEncoder().encodeToString(result.getBytes(StandardCharsets.UTF_8)));
        }
    }
}
