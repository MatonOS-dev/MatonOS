# Terminal dependency pins

| Component | Version | Upstream commit | License | Purpose |
| --- | --- | --- | --- | --- |
| LibADB Android | 3.1.1 | `c849886ebc6d48e7b46d967e78a6bb65c90c3b74` | Apache-2.0 option (dual licensed) | Wireless debugging pairing, TLS transport, shell streams |
| sun-security-android | 1.1 | `c933659431310bf19a6f5e3166bf7a271d280d3a` | GPL-2.0 with Classpath Exception | Self-signed X.509 host certificate generation |
| Conscrypt Android | 2.5.3 | Maven release | Apache-2.0 | ADB TLS and key agreement provider |
| Termux terminal-view / terminal-emulator | v0.118.0 | `6e2689f55295fa444be8ac8592c527c2c5ef3253` | Apache-2.0 for these modules | Terminal view and VT emulator |

The Gradle declarations resolve the immutable upstream release tags/versions;
the commit columns make the source revisions reviewable. The Termux app itself
is GPLv3-only and is not used. The terminal modules are separately Apache-2.0
licensed.

Sources: [LibADB Android](https://github.com/MuntashirAkon/libadb-android),
[sun-security-android](https://github.com/MuntashirAkon/sun-security-android),
[Conscrypt](https://github.com/google/conscrypt), and
[Termux app](https://github.com/termux/termux-app).
