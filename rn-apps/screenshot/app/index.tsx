import {BackHandler, Image, Keyboard, Linking, PanResponder, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Capture, type CaptureWindow} from '../modules/matonos-capture/src';

type Mode = 'full' | 'window' | 'region';
type Box = {x: number; y: number; width: number; height: number};
type ImageSize = {width: number; height: number};

const delays = [0, 3000, 5000, 10000];
const modeNames: Record<Mode, string> = {full: 'Full screen', window: 'Window', region: 'Region'};

export default function ScreenshotScreen() {
  const [mode, setMode] = useState<Mode>('full');
  const [delay, setDelay] = useState(0);
  const [image, setImage] = useState<string | null>(null);
  const [imageSize, setImageSize] = useState<ImageSize>({width: 1, height: 1});
  const [windowList, setWindowList] = useState<CaptureWindow[]>([]);
  const [choosingWindow, setChoosingWindow] = useState(false);
  const [selection, setSelection] = useState<Box | null>(null);
  const [viewport, setViewport] = useState({width: 0, height: 0});
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const selectionRef = useRef<Box | null>(null);
  const dragOriginRef = useRef<{x: number; y: number} | null>(null);
  const resizeStartRef = useRef<Box | null>(null);
  const viewInput = useRef<TextInput>(null);

  useEffect(() => { selectionRef.current = selection; }, [selection]);

  const showImage = useCallback(async (uri: string) => {
    const size = await Capture.imageSize(uri);
    setImage(uri);
    setImageSize(size);
    setSelection(null);
    setChoosingWindow(false);
    setMessage('');
  }, []);

  const capture = useCallback(async (selectedMode: Mode, selectedWindow?: CaptureWindow) => {
    setBusy(true);
    setMessage('');
    try {
      const displayId = selectedWindow?.displayId ?? Capture.getDisplayId();
      const uri = await Capture.capture(delay, displayId);
      if (selectedMode === 'window' && selectedWindow) {
        const cropped = await Capture.crop(uri, selectedWindow.left, selectedWindow.top, selectedWindow.right, selectedWindow.bottom);
        await showImage(cropped);
      } else {
        await showImage(uri);
        if (selectedMode === 'region') setMessage('Drag across the image to select a region.');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Screenshot capture failed.');
    } finally {
      setBusy(false);
    }
  }, [delay, showImage]);

  const chooseMode = useCallback(async (selectedMode: Mode) => {
    setMode(selectedMode);
    setImage(null);
    setMessage('');
    if (selectedMode === 'window') {
      setBusy(true);
      try {
        const rows = await Capture.visibleWindows(Capture.getDisplayId());
        setWindowList(rows);
        setChoosingWindow(true);
        if (rows.length === 0) setMessage('No visible windows are available on this display.');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Could not list visible windows.');
      } finally {
        setBusy(false);
      }
    } else {
      setChoosingWindow(false);
      await capture(selectedMode);
    }
  }, [capture]);

  useEffect(() => {
    const startFromUrl = (url: string | null) => {
      const path = url?.split('/').pop();
      if (path === 'full' || path === 'window' || path === 'region') void chooseMode(path);
    };
    void Linking.getInitialURL().then(startFromUrl);
    const subscription = Linking.addEventListener('url', event => startFromUrl(event.url));
    return () => subscription.remove();
  }, [chooseMode]);

  const confirmRegion = useCallback(async () => {
    const box = selectionRef.current;
    if (!image || !box || box.width < 2 || box.height < 2) {
      setMessage('Drag to select the region to keep.');
      return;
    }
    const fitted = fitImage(imageSize, viewport);
    const scale = imageSize.width / fitted.width;
    const left = Math.max(0, Math.round((box.x - fitted.left) * scale));
    const top = Math.max(0, Math.round((box.y - fitted.top) * scale));
    const right = Math.min(imageSize.width, Math.round((box.x + box.width - fitted.left) * scale));
    const bottom = Math.min(imageSize.height, Math.round((box.y + box.height - fitted.top) * scale));
    if (right <= left || bottom <= top) { setMessage('Select an area inside the image.'); return; }
    setBusy(true);
    try { await showImage(await Capture.crop(image, left, top, right, bottom)); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not crop screenshot.'); }
    finally { setBusy(false); }
  }, [image, imageSize, showImage, viewport]);

  const confirmRegionRef = useRef(confirmRegion);
  useEffect(() => { confirmRegionRef.current = confirmRegion; }, [confirmRegion]);

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => mode === 'region' && image !== null,
    onMoveShouldSetPanResponder: () => mode === 'region' && image !== null,
    onPanResponderGrant: event => {
      const origin = {x: event.nativeEvent.locationX, y: event.nativeEvent.locationY};
      dragOriginRef.current = origin;
      setSelection({x: origin.x, y: origin.y, width: 1, height: 1});
    },
    onPanResponderMove: event => {
      const dragOrigin = dragOriginRef.current;
      if (!dragOrigin) return;
      const current = {x: event.nativeEvent.locationX, y: event.nativeEvent.locationY};
      setSelection({x: Math.min(dragOrigin.x, current.x), y: Math.min(dragOrigin.y, current.y), width: Math.abs(current.x - dragOrigin.x), height: Math.abs(current.y - dragOrigin.y)});
    },
    onPanResponderRelease: () => { dragOriginRef.current = null; },
  }), [image, mode]);

  const handleResponders = useMemo(() => (['nw', 'ne', 'sw', 'se'] as const).map(corner => ({
    corner,
    responder: PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => { resizeStartRef.current = selectionRef.current; },
      onPanResponderMove: (_event, gesture) => {
        const start = resizeStartRef.current;
        if (!start) return;
        let left = start.x; let right = start.x + start.width;
        let top = start.y; let bottom = start.y + start.height;
        if (corner.includes('w')) left = Math.min(right - 2, Math.max(0, start.x + gesture.dx));
        else right = Math.max(left + 2, Math.min(viewport.width, start.x + start.width + gesture.dx));
        if (corner.includes('n')) top = Math.min(bottom - 2, Math.max(0, start.y + gesture.dy));
        else bottom = Math.max(top + 2, Math.min(viewport.height, start.y + start.height + gesture.dy));
        setSelection({x: left, y: top, width: right - left, height: bottom - top});
      },
      onPanResponderRelease: () => { resizeStartRef.current = null; },
    }),
  })), [viewport.height, viewport.width]);

  const save = useCallback(async () => {
    if (!image) return;
    setBusy(true);
    try { const uri = await Capture.save(image); setMessage(`Saved to Pictures/Screenshots (${uri.split('/').pop() ?? 'PNG'}).`); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not save screenshot.'); }
    finally { setBusy(false); }
  }, [image]);
  const copy = useCallback(async () => {
    if (!image) return;
    try { await Capture.copy(image); setMessage('Screenshot copied to the clipboard.'); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not copy screenshot.'); }
  }, [image]);
  const share = useCallback(async () => {
    if (!image) return;
    try { await Capture.share(image); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Could not share screenshot.'); }
  }, [image]);

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (image || choosingWindow) {
        setImage(null); setSelection(null); setChoosingWindow(false); setMessage(''); return true;
      }
      return false;
    });
    return () => back.remove();
  }, [choosingWindow, image]);

  const handleKey = useCallback((key: string) => {
    if (key.toLowerCase() === 'f') void chooseMode('full');
    else if (key.toLowerCase() === 'w') void chooseMode('window');
    else if (key.toLowerCase() === 'r') void chooseMode('region');
    else if (key.toLowerCase() === 's' && image) void save();
    else if (key.toLowerCase() === 'c' && image) void copy();
    else if (key.toLowerCase() === 'h' && image) void share();
    else if ((key === 'Escape' || key === 'Backspace') && (image || choosingWindow)) {
      Keyboard.dismiss(); setImage(null); setSelection(null); setChoosingWindow(false); setMessage('');
    }
  }, [chooseMode, choosingWindow, copy, image, save, share]);

  const fitted = fitImage(imageSize, viewport);
  const busyLabel = busy ? 'Working…' : '';

  return <SafeAreaView style={styles.safe}>
    <TextInput ref={viewInput} style={styles.keySink} autoFocus showSoftInputOnFocus={false} onKeyPress={event => handleKey(event.nativeEvent.key)} onSubmitEditing={() => void confirmRegionRef.current()} />
    <View style={styles.header}>
      <View><Text style={styles.eyebrow}>MATONOS</Text><Text style={styles.title}>Screenshot</Text></View>
      {image && <Pressable accessibilityRole="button" onPress={() => { setImage(null); setSelection(null); setMessage(''); }} style={styles.closeButton}><Text style={styles.closeText}>×</Text></Pressable>}
    </View>

    {image ? <View style={styles.result}>
      <View style={styles.preview} onLayout={event => setViewport(event.nativeEvent.layout)}>
        <Image source={{uri: image}} resizeMode="contain" style={StyleSheet.absoluteFill} />
        {mode === 'region' && <View style={styles.selectionLayer} {...responder.panHandlers}>
          {selection && <View pointerEvents="none" style={[styles.selectionBox, {left: selection.x, top: selection.y, width: selection.width, height: selection.height}]} />}
          {selection && handleResponders.map(({corner, responder: handle}) => <View key={corner} style={[styles.selectionHandle, corner.includes('n') ? {top: selection.y - 7} : {top: selection.y + selection.height - 7}, corner.includes('w') ? {left: selection.x - 7} : {left: selection.x + selection.width - 7}]} {...handle.panHandlers} />)}
        </View>}
      </View>
      <Text style={styles.caption}>{mode === 'region' ? 'Region selection' : `${modeNames[mode]} captured`}</Text>
      <View style={styles.actionRow}>
        {mode === 'region' && selection ? <Action label="Use region" icon="✓" onPress={() => void confirmRegion()} primary /> : <Action label="Save" icon="↓" onPress={() => void save()} primary />}
        <Action label="Copy" icon="▢" onPress={() => void copy()} />
        <Action label="Share" icon="↗" onPress={() => void share()} />
      </View>
      <View style={styles.actionRow}>
        <Action label="Crop again" icon="⌗" onPress={() => { setMode('region'); setSelection(null); setMessage('Drag across the image to select a region.'); }} />
        {mode === 'region' && <Action label="Confirm" icon="↵" onPress={() => void confirmRegion()} />}
      </View>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View> : choosingWindow ? <View style={styles.content}>
      <Text style={styles.sectionTitle}>Choose a window</Text>
      <Text style={styles.subhead}>Visible windows on this display</Text>
      <ScrollView style={styles.windowList}>
        {windowList.map(item => <Pressable key={`${item.taskId}-${item.packageName}`} onPress={() => void capture('window', item)} style={({pressed}) => [styles.windowItem, pressed && styles.pressed]}>
          <View style={styles.windowGlyph}><Text style={styles.windowGlyphText}>▣</Text></View>
          <View style={styles.windowText}><Text style={styles.windowTitle} numberOfLines={1}>{item.title}</Text><Text style={styles.windowPackage} numberOfLines={1}>{item.packageName}</Text></View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>)}
      </ScrollView>
      {message ? <Text style={styles.message}>{message}</Text> : null}
      <Action label="Back" icon="‹" onPress={() => setChoosingWindow(false)} />
    </View> : <View style={styles.content}>
      <Text style={styles.sectionTitle}>Capture a screen</Text>
      <Text style={styles.subhead}>Choose what to capture on this display.</Text>
      <View style={styles.modeList}>
        <ModeButton icon="▧" title="Full screen" detail="Capture the entire display" onPress={() => void chooseMode('full')} />
        <ModeButton icon="▣" title="Window" detail="Choose a visible window" onPress={() => void chooseMode('window')} />
        <ModeButton icon="⌗" title="Region" detail="Drag to select an area" onPress={() => void chooseMode('region')} />
      </View>
      <Text style={styles.delayLabel}>Capture delay</Text>
      <View style={styles.delayRow}>
        {delays.map(value => <Pressable key={value} onPress={() => setDelay(value)} style={[styles.delayButton, delay === value && styles.delaySelected]}><Text style={[styles.delayText, delay === value && styles.delayTextSelected]}>{value === 0 ? 'Off' : `${value / 1000} s`}</Text></Pressable>)}
      </View>
      <Text style={styles.shortcut}>Keyboard: F full screen · W window · R region</Text>
      {message ? <Text style={styles.message}>{message}</Text> : null}
    </View>}
    {busyLabel ? <View style={styles.busy}><Text style={styles.busyText}>{busyLabel}</Text></View> : null}
    <View style={styles.footer}><Text style={styles.footerText}>Screenshots are saved as PNG files.</Text></View>
  </SafeAreaView>;
}

function fitImage(image: ImageSize, viewport: {width: number; height: number}) {
  if (viewport.width <= 0 || viewport.height <= 0) return {left: 0, top: 0, width: 0, height: 0};
  const scale = Math.min(viewport.width / image.width, viewport.height / image.height);
  const width = image.width * scale; const height = image.height * scale;
  return {left: (viewport.width - width) / 2, top: (viewport.height - height) / 2, width, height};
}

function Action({label, icon, onPress, primary = false}: {label: string; icon: string; onPress: () => void; primary?: boolean}) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => [styles.action, primary && styles.primaryAction, pressed && styles.pressed]}>
    <Text style={[styles.actionIcon, primary && styles.primaryActionText]}>{icon}</Text><Text style={[styles.actionText, primary && styles.primaryActionText]}>{label}</Text>
  </Pressable>;
}

function ModeButton({icon, title, detail, onPress}: {icon: string; title: string; detail: string; onPress: () => void}) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({pressed}) => [styles.modeButton, pressed && styles.pressed]}>
    <View style={styles.modeIcon}><Text style={styles.modeIconText}>{icon}</Text></View>
    <View style={styles.modeCopy}><Text style={styles.modeTitle}>{title}</Text><Text style={styles.modeDetail}>{detail}</Text></View>
    <Text style={styles.chevron}>›</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  safe: {flex: 1, backgroundColor: '#f7f7fb'},
  keySink: {position: 'absolute', width: 1, height: 1, opacity: 0, top: 0, left: 0},
  header: {paddingHorizontal: 26, paddingTop: 15, paddingBottom: 19, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  eyebrow: {fontSize: 11, letterSpacing: 2, fontWeight: '700', color: '#625b71'},
  title: {fontSize: 29, lineHeight: 36, fontWeight: '700', color: '#1c1b1f'},
  closeButton: {width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e9e6ef'},
  closeText: {fontSize: 29, lineHeight: 32, color: '#49454f'},
  content: {flex: 1, paddingHorizontal: 26, paddingTop: 15},
  sectionTitle: {fontSize: 21, fontWeight: '700', color: '#1c1b1f'},
  subhead: {fontSize: 14, color: '#625b71', marginTop: 5, marginBottom: 22},
  modeList: {gap: 10},
  modeButton: {minHeight: 78, backgroundColor: '#eeedf3', borderRadius: 18, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center'},
  modeIcon: {width: 46, height: 46, borderRadius: 15, backgroundColor: '#ded8e8', alignItems: 'center', justifyContent: 'center'},
  modeIconText: {fontSize: 25, color: '#4e4268'},
  modeCopy: {flex: 1, marginLeft: 15},
  modeTitle: {fontSize: 16, fontWeight: '600', color: '#1c1b1f'},
  modeDetail: {fontSize: 13, color: '#625b71', marginTop: 3},
  chevron: {fontSize: 28, color: '#797582', paddingLeft: 8},
  delayLabel: {fontSize: 14, fontWeight: '600', color: '#49454f', marginTop: 27, marginBottom: 10},
  delayRow: {flexDirection: 'row', gap: 9},
  delayButton: {minWidth: 61, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: '#c9c5d0', alignItems: 'center'},
  delaySelected: {backgroundColor: '#4e4268', borderColor: '#4e4268'},
  delayText: {fontSize: 13, color: '#49454f', fontWeight: '500'},
  delayTextSelected: {color: '#fff'},
  shortcut: {fontSize: 12, color: '#797582', marginTop: 24},
  windowList: {flexGrow: 0, maxHeight: 520, marginBottom: 18},
  windowItem: {minHeight: 68, paddingHorizontal: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#d4d0da', flexDirection: 'row', alignItems: 'center'},
  windowGlyph: {width: 40, height: 40, borderRadius: 13, backgroundColor: '#e4e0eb', alignItems: 'center', justifyContent: 'center'},
  windowGlyphText: {fontSize: 21, color: '#514567'},
  windowText: {flex: 1, marginLeft: 12},
  windowTitle: {fontSize: 15, fontWeight: '600', color: '#1c1b1f'},
  windowPackage: {fontSize: 12, color: '#797582', marginTop: 3},
  result: {flex: 1, paddingHorizontal: 22, paddingBottom: 10},
  preview: {flex: 1, minHeight: 160, borderRadius: 18, overflow: 'hidden', backgroundColor: '#242329'},
  selectionLayer: {...StyleSheet.absoluteFill},
  selectionBox: {position: 'absolute', borderWidth: 2, borderColor: '#ffffff', backgroundColor: 'rgba(255,255,255,0.12)'},
  selectionHandle: {position: 'absolute', width: 14, height: 14, borderRadius: 7, backgroundColor: '#fff', borderWidth: 2, borderColor: '#4e4268'},
  caption: {fontSize: 14, color: '#625b71', marginTop: 11, marginBottom: 9},
  actionRow: {flexDirection: 'row', gap: 9, marginBottom: 8},
  action: {flex: 1, minHeight: 49, borderRadius: 16, backgroundColor: '#e9e6ef', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7},
  primaryAction: {backgroundColor: '#4e4268'},
  actionIcon: {fontSize: 18, color: '#49454f'},
  actionText: {fontSize: 13, fontWeight: '600', color: '#49454f'},
  primaryActionText: {color: '#fff'},
  pressed: {opacity: 0.72},
  message: {fontSize: 13, color: '#514567', paddingVertical: 8},
  busy: {position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(20,18,24,0.2)', alignItems: 'center', justifyContent: 'center'},
  busyText: {backgroundColor: '#fff', color: '#1c1b1f', borderRadius: 14, overflow: 'hidden', paddingHorizontal: 18, paddingVertical: 12, fontWeight: '600'},
  footer: {paddingHorizontal: 26, paddingVertical: 11, alignItems: 'center'},
  footerText: {fontSize: 11, color: '#797582'},
});
