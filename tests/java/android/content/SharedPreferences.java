package android.content;

/** Just enough of Android's SharedPreferences for TextFix to compile and run on a desktop JDK (tests only). */
public interface SharedPreferences {
    boolean getBoolean(String key, boolean defValue);

    String getString(String key, String defValue);
}
