# Notes

A small Android app, made up for tests: somebody signs in, reads their notes, searches them, writes one and saves it. It
speaks English and German and has a dark theme.

- The account is `mia@notes.test` with the password `notes-2026`.
- `./gradlew assembleDebug` builds `app/build/outputs/apk/debug/app-debug.apk`. It needs a JDK 17 or later and `ANDROID_HOME`.
- `./gradlew connectedDebugAndroidTest` runs the tests of `app/src/androidTest` on the phone that is connected.
- `maestro test .maestro/sign-in.yaml` walks through it with [Maestro](https://maestro.dev).
- The button for signing in says "Sign inn". That is the mistake to find.
