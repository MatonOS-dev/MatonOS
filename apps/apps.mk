#
# MatonOS preinstalled apps (apps/Android.bp). APKs come from
# tools/fetch-apps.sh; tools/build.sh runs it before building.
#

MATON_APPS := $(shell sed -n 's/^\(Maton[A-Za-z]*\) .*/\1/p' device/maton/pc_x86_64/apps/apps.lock)
MATON_APPS_MISSING := $(filter-out $(notdir $(basename $(wildcard device/maton/pc_x86_64/apps/apks/*.apk))),$(MATON_APPS))
ifneq ($(MATON_APPS_MISSING),)
$(error Preinstalled app APKs missing ($(MATON_APPS_MISSING)): run device/maton/pc_x86_64/tools/fetch-apps.sh)
endif

PRODUCT_PACKAGES += $(MATON_APPS)

# Stock camera/gallery remain bundled. Calendar, Clock, Contacts, Music,
# Messaging and Dialer are excluded by MatonSystemBridge's module overrides,
# including copies inherited from the generic AOSP product (own apps planned).
# This checkout has no stock Calculator or Notes module.
PRODUCT_PACKAGES += Camera2 Gallery2

# Native libraries that an APK stores compressed (e.g. Fennec): preinstalled
# apps get no extraction at install time, so tools/fetch-apps.sh extracts them
# to apks/<module>.lib/ and they go next to the APK, where the package
# manager looks (<app dir>/lib/x86_64). F-Droid updates install to /data and
# extract as usual.
MATON_APPS_DIR := device/maton/pc_x86_64/apps/apks
PRODUCT_COPY_FILES += \
    $(foreach m,$(MATON_APPS),\
        $(foreach f,$(notdir $(wildcard $(MATON_APPS_DIR)/$(m).lib/x86_64/*.so)),\
            $(MATON_APPS_DIR)/$(m).lib/x86_64/$(f):$(TARGET_COPY_OUT_PRODUCT)/app/$(m)/lib/x86_64/$(f)))

# fdroid-source: system source plugins start enabled in the Software Center.
PRODUCT_PACKAGES += MatonFdroidSource
PRODUCT_PACKAGES += MatonScreenshot
PRODUCT_PACKAGES += MatonTerminal
PRODUCT_PACKAGES += MatonClock
PRODUCT_PACKAGES += MatonCalculator
PRODUCT_PACKAGES += MatonAirPlay
# PackageManager does not extract JNI libs of non-updated system apps, and the receiver
# execs libshairport.so from nativeLibraryDir, so install them where that points.
PRODUCT_COPY_FILES += \
    $(foreach lib,libshairport.so libconfig.so,\
      device/maton/pc_x86_64/audio/airplay-receiver/app/src/main/jniLibs/x86_64/$(lib):$(TARGET_COPY_OUT_PRODUCT)/app/MatonAirPlay/lib/x86_64/$(lib))
PRODUCT_PACKAGES += MatonMusic
PRODUCT_PACKAGES += MatonCalendar
PRODUCT_PACKAGES += MatonContacts

PRODUCT_COPY_FILES += \
    device/maton/pc_x86_64/apps/preferred-apps/matonos.xml:$(TARGET_COPY_OUT_PRODUCT)/etc/preferred-apps/matonos.xml
PRODUCT_PACKAGES += MatonNotes
