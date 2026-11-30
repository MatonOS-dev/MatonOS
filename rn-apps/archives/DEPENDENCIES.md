# Dependencies

- `org.apache.commons:commons-compress:1.28.0` — Apache-2.0. Archive readers/writers, including ZIP, TAR, 7z, gzip and bzip2 support.
- `org.tukaani:xz:1.12` — 0BSD. XZ stream support; 1.12 includes the upstream fix for a significant bug reported in 1.10/1.11.
- `commons-codec:commons-codec:1.19.0`, `commons-io:commons-io:2.20.0`, `org.apache.commons:commons-lang3:3.18.0` — Apache-2.0; exact transitive versions declared by Commons Compress 1.28.0.
- `org.brotli:dec:0.1.2` — MIT; permissively licensed optional decompressor dependency declared by Commons Compress 1.28.0.
- `androidx.documentfile:documentfile:1.0.1` — Apache-2.0. SAF tree access.

Commons Compress declares `com.github.luben:zstd-jni:1.5.7-4` (BSD-2-Clause), but it is excluded: that artifact contains desktop Linux JNI binaries and no Android x86_64 binary, so TAR.ZST cannot run on this target. RAR is unsupported. Commons Compress 1.28.0 is the latest stable release listed by Apache's release notes as of this app's implementation.
