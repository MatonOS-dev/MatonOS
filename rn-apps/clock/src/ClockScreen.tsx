import { useEffect, useMemo, useState } from "react";
import { AlertDialog, Column, Row, Text, FilledTonalButton, OutlinedButton, TextButton, ListItem, Switch, TextField, DateTimePicker, FilterChip, useMaterialColors, useNativeState } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize, fillMaxWidth, paddingAll, verticalScroll, width } from "@expo/ui/jetpack-compose/modifiers";
import { PermissionsAndroid, useWindowDimensions } from "react-native";
import Alarm, { type AlarmRecord } from "@matonos/clock-native";

type Tab = "Alarms" | "World clock" | "Timer" | "Stopwatch";
type City = { name: string; zone: string };
type PendingAction = { title: string; message: string; confirm: () => void };
const TABS: Tab[] = ["Alarms", "World clock", "Timer", "Stopwatch"];
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const REPEAT_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function ClockScreen() {
  const colors = useMaterialColors();
  const { width: windowWidth } = useWindowDimensions();
  const narrow = windowWidth < 640;
  const [tab, setTab] = useState<Tab>("Alarms");
  const [alarms, setAlarms] = useState<AlarmRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cities, setCities] = useState<City[]>([{ name: "London", zone: "Europe/London" }, { name: "Tokyo", zone: "Asia/Tokyo" }]);
  const [cityText, setCityText] = useState("");
  const [alarmTime, setAlarmTime] = useState(new Date(2000, 0, 1, 7, 0));
  const [labelText, setLabelText] = useState("Alarm");
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [timerText, setTimerText] = useState("00:05:00");
  const [timerLabel, setTimerLabel] = useState("Timer");
  const [timerEnd, setTimerEnd] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [runningSince, setRunningSince] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [laps, setLaps] = useState<number[]>([]);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).then((result) => { if (result !== PermissionsAndroid.RESULTS.GRANTED) console.error(`Notification permission not granted: ${result}`); }).catch((error) => console.error("Failed requesting notification permission", error)); }, []);
  useEffect(() => { void Alarm.getAlarms().then(setAlarms).catch((error) => console.error("Failed loading alarms", error)); }, []);
  useEffect(() => { if (runningSince === null) return undefined; const t = setInterval(() => setElapsed(Date.now() - runningSince), 50); return () => clearInterval(t); }, [runningSince]);
  useEffect(() => { if (timerEnd === null) return undefined; const t = setInterval(() => { if (Date.now() >= timerEnd) setTimerEnd(null); }, 500); return () => clearInterval(t); }, [timerEnd]);

  const formattedElapsed = formatDuration(elapsed);
  const repeatChips = REPEAT_DAYS.map((day) => <FilterChip key={day} selected={selectedDays.includes(day)} onClick={() => setSelectedDays(selectedDays.includes(day) ? selectedDays.filter((selected) => selected !== day) : [...selectedDays, day])}><FilterChip.Label><Text>{day}</Text></FilterChip.Label></FilterChip>);
  const timerParts = timerText.split(":").map(Number);
  const timerSeconds = timerParts.length === 3 && timerParts.every(Number.isFinite) ? timerParts[0] * 3600 + timerParts[1] * 60 + timerParts[2] : 300;
  const timerDurationControls = <Row verticalAlignment="center" horizontalArrangement="start"><OutlinedButton onClick={() => setTimerText(formatDuration(Math.max(1, timerSeconds - 60) * 1000))}><Text>− 1 min</Text></OutlinedButton><Text style={{ typography: "titleLarge", fontFamily: "monospace" }}>{formatDuration(timerSeconds * 1000)}</Text><OutlinedButton onClick={() => setTimerText(formatDuration((timerSeconds + 60) * 1000))}><Text>+ 1 min</Text></OutlinedButton></Row>;
  const worldTimes = useMemo(() => cities.map((city) => ({ ...city, time: new Intl.DateTimeFormat(undefined, { timeZone: city.zone, hour: "numeric", minute: "2-digit", second: "2-digit" }).format(now), offset: new Intl.DateTimeFormat("en", { timeZone: city.zone, timeZoneName: "shortOffset" }).formatToParts(now).find((part) => part.type === "timeZoneName")?.value ?? "" })), [cities, now]);

  async function addAlarm() {
    const hour = alarmTime.getHours(); const minute = alarmTime.getMinutes();
    const days = selectedDays.map((day) => WEEK.indexOf(day));
    const record: AlarmRecord = { id: editingId ?? `${Date.now()}`, hour, minute, days, label: labelText.trim() || "Alarm", enabled: editingId ? (alarms.find((alarm) => alarm.id === editingId)?.enabled ?? true) : true };
    const updated = editingId ? alarms.map((alarm) => alarm.id === editingId ? record : alarm) : [...alarms, record];
    setAlarms(updated); setEditingId(null); setAlarmTime(new Date(2000, 0, 1, 7, 0)); setLabelText("Alarm"); setSelectedDays([]);
    try { await Alarm.saveAlarms(updated); } catch (error) { console.error("Failed saving/scheduling alarm", error); }
  }
  async function updateAlarms(updated: AlarmRecord[]) { setAlarms(updated); try { await Alarm.saveAlarms(updated); } catch (error) { console.error("Failed updating alarms", error); } }
  async function startTimer() {
    const match = /^(\d+):(\d{2}):(\d{2})$/.exec(timerText.trim());
    if (!match) { console.error(`Invalid timer duration: ${timerText}`); return; }
    const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (Number(match[2]) > 59 || Number(match[3]) > 59 || seconds < 1) { console.error(`Invalid timer duration: ${timerText}`); return; }
    setTimerEnd(Date.now() + seconds * 1000);
    try { await Alarm.scheduleTimer("main", seconds * 1000, timerLabel); } catch (error) { console.error("Failed scheduling timer", error); }
  }
  function addCity() {
    const zone = cityText.trim();
    if (!zone || !Intl.supportedValuesOf("timeZone").includes(zone)) { console.error(`Unknown IANA time zone: ${zone}`); return; }
    if (cities.some((city) => city.zone === zone)) { console.error(`Time zone already listed: ${zone}`); return; }
    setCities([...cities, { name: zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone, zone }]); setCityText("");
  }
  function ask(title: string, message: string, confirm: () => void) { setPendingAction({ title, message, confirm }); }
  function editAlarm(alarm: AlarmRecord) {
    setEditingId(alarm.id); setAlarmTime(new Date(2000, 0, 1, alarm.hour, alarm.minute)); setLabelText(alarm.label); setSelectedDays(alarm.days.map((day) => WEEK[day]));
  }
  function textField(value: string, onChange: (value: string) => void, placeholder: string, fieldWidth: number, fieldKey = placeholder) {
    return <ClockInput key={`${fieldKey}:${editingId ?? "new"}`} value={value} onChange={onChange} placeholder={placeholder} fieldWidth={fieldWidth} />;
  }

  const navItems = TABS.map((name) => <TextButton key={name} onClick={() => setTab(name)}><Text style={{ typography: "labelLarge" }} color={tab === name ? colors.primary : colors.onSurfaceVariant}>{name}</Text></TextButton>);
  const navContent = narrow ? <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 4 }}>{navItems.slice(0, 2)}<Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="start">{navItems.slice(2)}</Row></Column> : <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="start">{navItems}</Row>;
  const alarmRows = alarms.map((alarm) => <ListItem key={alarm.id} modifiers={[fillMaxWidth(), paddingAll(8), clickable(() => editAlarm(alarm))]}>
    <ListItem.HeadlineContent><Text style={{ typography: "headlineSmall" }}>{String(alarm.hour).padStart(2, "0")}:{String(alarm.minute).padStart(2, "0")}</Text></ListItem.HeadlineContent>
    <ListItem.SupportingContent><Text style={{ typography: "bodyMedium" }}>{alarm.label} · {alarm.days.length ? alarm.days.map((day) => WEEK[day]).join(" · ") : "Once"}</Text></ListItem.SupportingContent>
    <ListItem.TrailingContent><Row verticalAlignment="center" horizontalArrangement="end"><Switch value={alarm.enabled} onCheckedChange={(enabled) => void updateAlarms(alarms.map((item) => item.id === alarm.id ? { ...item, enabled } : item))} /><TextButton onClick={() => ask("Delete alarm?", `${String(alarm.hour).padStart(2, "0")}:${String(alarm.minute).padStart(2, "0")} · ${alarm.label}`, () => void updateAlarms(alarms.filter((item) => item.id !== alarm.id)))}><Text style={{ typography: "labelLarge" }} color={colors.error}>Delete</Text></TextButton></Row></ListItem.TrailingContent>
  </ListItem>);
  const cityRows = worldTimes.map((city) => <ListItem key={city.zone} modifiers={[fillMaxWidth(), paddingAll(8)]}>
    <ListItem.HeadlineContent><Text style={{ typography: "titleLarge" }}>{city.name}</Text></ListItem.HeadlineContent>
    <ListItem.SupportingContent><Text style={{ typography: "bodyMedium" }}>{city.zone} · {city.offset}</Text></ListItem.SupportingContent>
    <ListItem.TrailingContent><Row verticalAlignment="center" horizontalArrangement="end"><Text style={{ typography: "titleLarge" }}>{city.time}</Text><TextButton onClick={() => ask("Remove city?", `Remove ${city.name} from your world clock?`, () => setCities(cities.filter((item) => item.zone !== city.zone)))}><Text style={{ typography: "labelLarge" }} color={colors.error}>Remove</Text></TextButton></Row></ListItem.TrailingContent>
  </ListItem>);

  let title: string;
  let content: React.JSX.Element;
  if (tab === "Alarms") {
    title = "Alarms";
    content = <>
      <Column modifiers={[fillMaxWidth(), paddingAll(20)]} verticalArrangement={{ spacedBy: 16 }}>
        <Text style={{ typography: "titleLarge" }}>{editingId ? "Edit alarm" : "New alarm"}</Text>
        {narrow ? <Column verticalArrangement={{ spacedBy: 12 }}><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>TIME</Text><DateTimePicker key={`alarm-time:${editingId ?? "new"}`} initialDate={alarmTime.toISOString()} displayedComponents="hourAndMinute" variant="picker" is24Hour onDateSelected={setAlarmTime} color={colors.primary} /></Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>LABEL</Text>{textField(labelText, setLabelText, "Alarm name", 220)}</Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>REPEAT</Text><Row verticalAlignment="center" horizontalArrangement="start">{repeatChips}</Row></Column></Column> : <Row verticalAlignment="center" horizontalArrangement="start"><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>TIME</Text><DateTimePicker key={`alarm-time:${editingId ?? "new"}`} initialDate={alarmTime.toISOString()} displayedComponents="hourAndMinute" variant="picker" is24Hour onDateSelected={setAlarmTime} color={colors.primary} /></Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>LABEL</Text>{textField(labelText, setLabelText, "Alarm name", 180)}</Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>REPEAT</Text><Row verticalAlignment="center" horizontalArrangement="start">{repeatChips}</Row></Column></Row>}
        <Row verticalAlignment="center" horizontalArrangement="start"><FilledTonalButton onClick={() => void addAlarm()}><Text style={{ typography: "labelLarge" }}>{editingId ? "Save changes" : "Add alarm"}</Text></FilledTonalButton>{editingId ? <TextButton onClick={() => { setEditingId(null); setAlarmTime(new Date(2000, 0, 1, 7, 0)); setLabelText("Alarm"); setSelectedDays([]); }}><Text style={{ typography: "labelLarge" }}>Cancel</Text></TextButton> : null}</Row>
        <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Repeat days are optional: Sun, Mon, Tue, Wed, Thu, Fri, Sat.</Text>
      </Column>
      <Text style={{ typography: "titleLarge" }}>Your alarms · {alarms.length}</Text>
      {alarms.length ? alarmRows : <EmptyState message="No alarms yet" detail="Set an alarm above to see it here." />}
    </>;
  } else if (tab === "World clock") {
    title = "World clock";
    content = <>
      <Column modifiers={[fillMaxWidth(), paddingAll(20)]} verticalArrangement={{ spacedBy: 12 }}>
        <Text style={{ typography: "titleLarge" }}>Add a time zone</Text>
        {narrow ? <Column verticalArrangement={{ spacedBy: 8 }}>{textField(cityText, setCityText, "IANA zone, e.g. America/New_York", 280)}<FilledTonalButton onClick={addCity}><Text style={{ typography: "labelLarge" }}>Add city</Text></FilledTonalButton></Column> : <Row verticalAlignment="center" horizontalArrangement="start">{textField(cityText, setCityText, "IANA zone, e.g. America/New_York", 310)}<FilledTonalButton onClick={addCity}><Text style={{ typography: "labelLarge" }}>Add city</Text></FilledTonalButton></Row>}
        <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Enter a time zone such as Europe/Paris or America/New_York.</Text>
      </Column>
      {cityRows}
    </>;
  } else if (tab === "Timer") {
    title = "Timer";
    const remaining = timerEnd === null ? timerText : formatDuration(Math.max(0, timerEnd - now));
    content = <Column modifiers={[fillMaxWidth(), paddingAll(24)]} verticalArrangement={{ spacedBy: 20 }} horizontalAlignment="start">
      <Text style={{ typography: "displayLarge", fontFamily: "monospace" }} color={colors.primary}>{remaining}</Text>
      <Text style={{ typography: "bodyMedium" }} color={colors.onSurfaceVariant}>{timerEnd === null ? "Choose a duration and label, then start the timer." : "Timer running"}</Text>
      {timerEnd === null ? narrow ? <Column verticalArrangement={{ spacedBy: 12 }}><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>DURATION</Text>{timerDurationControls}</Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>LABEL</Text>{textField(timerLabel, setTimerLabel, "Timer", 220)}</Column><FilledTonalButton onClick={() => void startTimer()}><Text style={{ typography: "labelLarge" }}>Start timer</Text></FilledTonalButton></Column> : <Row verticalAlignment="center" horizontalArrangement="start"><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>DURATION</Text>{timerDurationControls}</Column><Column verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "labelMedium" }} color={colors.onSurfaceVariant}>LABEL</Text>{textField(timerLabel, setTimerLabel, "Timer", 180)}</Column><FilledTonalButton onClick={() => void startTimer()}><Text style={{ typography: "labelLarge" }}>Start timer</Text></FilledTonalButton></Row> : <OutlinedButton onClick={() => ask("Cancel timer?", "The running timer will be cancelled.", () => { setTimerEnd(null); void Alarm.cancelTimer("main").catch((error) => console.error("Failed cancelling timer", error)); })}><Text style={{ typography: "labelLarge" }}>Cancel timer</Text></OutlinedButton>}
    </Column>;
  } else {
    title = "Stopwatch";
    content = <Column modifiers={[fillMaxWidth(), paddingAll(24)]} verticalArrangement={{ spacedBy: 20 }} horizontalAlignment="start">
      <Text style={{ typography: "displayLarge", fontFamily: "monospace" }} color={colors.primary}>{formattedElapsed}</Text>
      <Text style={{ typography: "bodyMedium" }} color={colors.onSurfaceVariant}>{runningSince === null ? "Ready when you are" : "Stopwatch running"}</Text>
      <Row verticalAlignment="center" horizontalArrangement="start"><FilledTonalButton onClick={() => { if (runningSince === null) setRunningSince(Date.now() - elapsed); else { setElapsed(Date.now() - runningSince); setRunningSince(null); } }}><Text style={{ typography: "labelLarge" }}>{runningSince === null ? "Start" : "Stop"}</Text></FilledTonalButton><OutlinedButton enabled={runningSince !== null} onClick={() => setLaps([...laps, elapsed])}><Text style={{ typography: "labelLarge" }}>Lap</Text></OutlinedButton><TextButton enabled={elapsed > 0 || laps.length > 0} onClick={() => ask("Reset stopwatch?", "This clears the elapsed time and all recorded laps.", () => { setRunningSince(null); setElapsed(0); setLaps([]); })}><Text style={{ typography: "labelLarge" }} color={colors.error}>Reset</Text></TextButton></Row>
      {laps.length ? <Column verticalArrangement={{ spacedBy: 8 }}><Text style={{ typography: "titleLarge" }}>Laps</Text><LapList laps={laps} /></Column> : null}
    </Column>;
  }

  return <Column modifiers={[fillMaxSize(), verticalScroll(), paddingAll(24)]} verticalArrangement={{ spacedBy: 20 }} horizontalAlignment="start">
    <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 4 }}><Text style={{ typography: "headlineLarge" }}>Clock</Text><Text style={{ typography: "bodyMedium" }} color={colors.onSurfaceVariant}>Keep your time in order</Text></Column>
    {navContent}
    <Column modifiers={[fillMaxWidth(), paddingAll(20)]} verticalArrangement={{ spacedBy: 16 }}>
      <Text style={{ typography: "headlineMedium" }}>{title}</Text>
      {content}
    </Column>
    {pendingAction ? <AlertDialog onDismissRequest={() => setPendingAction(null)}><AlertDialog.Title>{pendingAction.title}</AlertDialog.Title><AlertDialog.Text>{pendingAction.message}</AlertDialog.Text><AlertDialog.DismissButton><TextButton onClick={() => setPendingAction(null)}><Text>Keep</Text></TextButton></AlertDialog.DismissButton><AlertDialog.ConfirmButton><TextButton onClick={() => { const action = pendingAction.confirm; setPendingAction(null); action(); }}><Text color={colors.error}>Confirm</Text></TextButton></AlertDialog.ConfirmButton></AlertDialog> : null}
  </Column>;
}

function formatDuration(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function LapList({ laps }: { laps: number[] }) {
  const items = laps.map((lap, index) => <Row key={`${index}:${lap}`} modifiers={[fillMaxWidth(), paddingAll(8)]} verticalAlignment="center" horizontalArrangement="start"><Text style={{ typography: "labelLarge" }} color="#777">{String(index + 1).padStart(2, "0")}</Text><Text style={{ typography: "titleMedium", fontFamily: "monospace" }}>{formatDuration(lap)}</Text></Row>);
  return <>{items}</>;
}

function EmptyState({ message, detail }: { message: string; detail: string }) {
  return <Column modifiers={[fillMaxWidth(), paddingAll(28)]} verticalArrangement={{ spacedBy: 6 }} horizontalAlignment="center"><Text style={{ typography: "titleMedium" }}>{message}</Text><Text style={{ typography: "bodyMedium" }} color="#777">{detail}</Text></Column>;
}

function ClockInput({ value, onChange, placeholder, fieldWidth }: { value: string; onChange: (value: string) => void; placeholder: string; fieldWidth: number }) {
  const nativeValue = useNativeState(value);
  return <TextField value={nativeValue} onValueChange={onChange} singleLine modifiers={[width(fieldWidth)]}><TextField.Placeholder><Text style={{ typography: "bodyMedium" }}>{placeholder}</Text></TextField.Placeholder></TextField>;
}
