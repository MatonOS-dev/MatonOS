import { useEffect, useMemo, useState } from "react";
import { Column, Row, Text, FilledTonalButton, TextButton, ListItem, Switch, TextField, useMaterialColors, useNativeState } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize, fillMaxWidth, paddingAll, verticalScroll, width } from "@expo/ui/jetpack-compose/modifiers";
import { PermissionsAndroid } from "react-native";
import Alarm, { type AlarmRecord } from "@matonos/clock-native";

type Tab = "Alarms" | "World clock" | "Timer" | "Stopwatch";
type City = { name: string; zone: string };
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function ClockScreen() {
  const colors = useMaterialColors();
  const [tab, setTab] = useState<Tab>("Alarms");
  const [alarms, setAlarms] = useState<AlarmRecord[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cities, setCities] = useState<City[]>([{ name: "London", zone: "Europe/London" }, { name: "Tokyo", zone: "Asia/Tokyo" }]);
  const [cityText, setCityText] = useState("");
  const [timeText, setTimeText] = useState("07:00");
  const [labelText, setLabelText] = useState("Alarm");
  const [daysText, setDaysText] = useState("");
  const [timerText, setTimerText] = useState("00:05:00");
  const [timerLabel, setTimerLabel] = useState("Timer");
  const [timerEnd, setTimerEnd] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [runningSince, setRunningSince] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [laps, setLaps] = useState<number[]>([]);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS).then((result) => { if (result !== PermissionsAndroid.RESULTS.GRANTED) console.error(`Notification permission not granted: ${result}`); }).catch((error) => console.error("Failed requesting notification permission", error)); }, []);
  useEffect(() => { void Alarm.getAlarms().then(setAlarms).catch((error) => console.error("Failed loading alarms", error)); }, []);
  useEffect(() => { if (runningSince !== null) { const t = setInterval(() => setElapsed(Date.now() - runningSince), 50); return () => clearInterval(t); } return undefined; }, [runningSince]);
  useEffect(() => {
    if (timerEnd === null) return undefined;
    const t = setInterval(() => { if (Date.now() >= timerEnd) { setTimerEnd(null); } }, 500);
    return () => clearInterval(t);
  }, [timerEnd]);
  const formattedElapsed = formatDuration(elapsed);
  const worldTimes = useMemo(() => cities.map((city) => ({ ...city, time: new Intl.DateTimeFormat(undefined, { timeZone: city.zone, hour: "numeric", minute: "2-digit", second: "2-digit" }).format(now), offset: new Intl.DateTimeFormat("en", { timeZone: city.zone, timeZoneName: "shortOffset" }).formatToParts(now).find((part) => part.type === "timeZoneName")?.value ?? "" })), [cities, now]);

  async function addAlarm() {
    const match = /^(\d{1,2}):(\d{2})$/.exec(timeText.trim());
    if (!match) { console.error(`Invalid alarm time: ${timeText}`); return; }
    const hour = Number(match[1]); const minute = Number(match[2]);
    if (hour > 23 || minute > 59) { console.error(`Out of range alarm time: ${timeText}`); return; }
    const dayNames = daysText.trim() ? daysText.split(",").map((day) => day.trim().toLowerCase()) : [];
    const invalidDays = dayNames.filter((day) => !WEEK.some((valid) => valid.toLowerCase() === day));
    if (invalidDays.length > 0) { console.error(`Invalid repeat days: ${invalidDays.join(", ")}`); return; }
    const days = dayNames.map((day) => WEEK.findIndex((valid) => valid.toLowerCase() === day));
    const record: AlarmRecord = { id: editingId ?? `${Date.now()}`, hour, minute, days, label: labelText.trim() || "Alarm", enabled: editingId ? (alarms.find((alarm) => alarm.id === editingId)?.enabled ?? true) : true };
    const updated = editingId ? alarms.map((alarm) => alarm.id === editingId ? record : alarm) : [...alarms, record]; setAlarms(updated); setEditingId(null);
    try { await Alarm.saveAlarms(updated); } catch (error) { console.error("Failed saving/scheduling alarm", error); }
  }
  async function updateAlarms(updated: AlarmRecord[]) { setAlarms(updated); try { await Alarm.saveAlarms(updated); } catch (error) { console.error("Failed updating alarms", error); } }
  async function startTimer() {
    const match = /^(\d+):(\d{2}):(\d{2})$/.exec(timerText.trim());
    if (!match) { console.error(`Invalid timer duration: ${timerText}`); return; }
    const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    if (Number(match[2]) > 59 || Number(match[3]) > 59 || seconds < 1) { console.error(`Invalid timer duration: ${timerText}`); return; }
    const end = Date.now() + seconds * 1000; setTimerEnd(end);
    try { await Alarm.scheduleTimer("main", seconds * 1000, timerLabel); } catch (error) { console.error("Failed scheduling timer", error); }
  }
  function addCity() {
    const zone = cityText.trim();
    if (!zone || !Intl.supportedValuesOf("timeZone").includes(zone)) { console.error(`Unknown IANA time zone: ${zone}`); return; }
    setCities([...cities, { name: zone.split("/").at(-1)?.replaceAll("_", " ") ?? zone, zone }]); setCityText("");
  }
  function textField(value: string, onChange: (value: string) => void, placeholder: string, fieldWidth = 180, fieldKey = placeholder) {
    return <ClockInput key={`${fieldKey}:${editingId ?? "new"}`} value={value} onChange={onChange} placeholder={placeholder} fieldWidth={fieldWidth} />;
  }
  const nav = (["Alarms", "World clock", "Timer", "Stopwatch"] as Tab[]).map((name) => <TextButton key={name} onClick={() => setTab(name)}><Text style={{ typography: "titleMedium" }} color={tab === name ? colors.primary : colors.onSurfaceVariant}>{name}</Text></TextButton>);
  const alarmRows = alarms.map((alarm) => <ListItem key={alarm.id} modifiers={[fillMaxWidth(), paddingAll(8), clickable(() => { setEditingId(alarm.id); setTimeText(`${String(alarm.hour).padStart(2, "0")}:${String(alarm.minute).padStart(2, "0")}`); setLabelText(alarm.label); setDaysText(alarm.days.map((day) => WEEK[day]).join(",")); })]}><ListItem.HeadlineContent><Text style={{ typography: "titleLarge" }}>{String(alarm.hour).padStart(2, "0")}:{String(alarm.minute).padStart(2, "0")}  {alarm.label}</Text></ListItem.HeadlineContent><ListItem.SupportingContent><Text style={{ typography: "bodyMedium" }}>{alarm.days.length ? alarm.days.map((day) => WEEK[day]).join(" · ") : "Once"} · click to edit</Text></ListItem.SupportingContent><ListItem.TrailingContent><Row verticalAlignment="center" horizontalArrangement="end"><Switch value={alarm.enabled} onCheckedChange={(enabled) => void updateAlarms(alarms.map((item) => item.id === alarm.id ? { ...item, enabled } : item))} /><TextButton onClick={() => void updateAlarms(alarms.filter((item) => item.id !== alarm.id))}><Text style={{ typography: "labelLarge" }}>Delete</Text></TextButton></Row></ListItem.TrailingContent></ListItem>);
  const cityRows = worldTimes.map((city) => <ListItem key={city.zone} modifiers={[fillMaxWidth(), paddingAll(8), clickable(() => setCities(cities.filter((item) => item.zone !== city.zone)))]}><ListItem.HeadlineContent><Text style={{ typography: "titleLarge" }}>{city.name}</Text></ListItem.HeadlineContent><ListItem.SupportingContent><Text style={{ typography: "bodyMedium" }}>{city.zone} · {city.offset} · click to remove</Text></ListItem.SupportingContent><ListItem.TrailingContent><Text style={{ typography: "titleLarge" }}>{city.time}</Text></ListItem.TrailingContent></ListItem>);
  let content: React.JSX.Element;
  if (tab === "Alarms") content = <><Text style={{ typography: "headlineMedium" }}>Alarms</Text><Row verticalAlignment="center" horizontalArrangement="start" modifiers={[paddingAll(8)]}>{textField(timeText, setTimeText, "HH:MM", 100)}{textField(labelText, setLabelText, "Label", 180)}{textField(daysText, setDaysText, "Days: Mon,Wed,Fri", 220)}<FilledTonalButton onClick={() => void addAlarm()}><Text style={{ typography: "labelLarge" }}>{editingId ? "Save alarm" : "Add alarm"}</Text></FilledTonalButton>{editingId ? <TextButton onClick={() => setEditingId(null)}><Text style={{ typography: "labelLarge" }}>Cancel edit</Text></TextButton> : null}</Row><Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Repeat days are optional: Sun,Mon,Tue,Wed,Thu,Fri,Sat. Click an alarm to edit it.</Text>{alarmRows}</>;
  else if (tab === "World clock") content = <><Text style={{ typography: "headlineMedium" }}>World clock</Text><Row verticalAlignment="center" horizontalArrangement="start">{textField(cityText, setCityText, "IANA zone, e.g. America/New_York", 330)}<FilledTonalButton onClick={addCity}><Text style={{ typography: "labelLarge" }}>Add city</Text></FilledTonalButton></Row>{cityRows}<Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Click a city to remove it. Enter any zone listed by Intl.supportedValuesOf.</Text></>;
  else if (tab === "Timer") content = <><Text style={{ typography: "headlineMedium" }}>Timer</Text><Text style={{ typography: "displayMedium" }}>{timerEnd === null ? timerText : formatDuration(Math.max(0, timerEnd - now))}</Text><Row verticalAlignment="center" horizontalArrangement="start">{textField(timerText, setTimerText, "HH:MM:SS", 130)}{textField(timerLabel, setTimerLabel, "Label", 180)}{timerEnd === null ? <FilledTonalButton onClick={() => void startTimer()}><Text style={{ typography: "labelLarge" }}>Start timer</Text></FilledTonalButton> : <TextButton onClick={() => { setTimerEnd(null); void Alarm.cancelTimer("main").catch((error) => console.error("Failed cancelling timer", error)); }}><Text style={{ typography: "labelLarge" }}>Cancel</Text></TextButton>}</Row></>;
  else content = <><Text style={{ typography: "headlineMedium" }}>Stopwatch</Text><Text style={{ typography: "displayLarge" }}>{formattedElapsed}</Text><Row verticalAlignment="center" horizontalArrangement="start"><FilledTonalButton onClick={() => { if (runningSince === null) setRunningSince(Date.now() - elapsed); else { setElapsed(Date.now() - runningSince); setRunningSince(null); } }}><Text style={{ typography: "labelLarge" }}>{runningSince === null ? "Start" : "Stop"}</Text></FilledTonalButton><TextButton onClick={() => setLaps([...laps, elapsed])}><Text style={{ typography: "labelLarge" }}>Lap</Text></TextButton><TextButton onClick={() => { setRunningSince(null); setElapsed(0); setLaps([]); }}><Text style={{ typography: "labelLarge" }}>Reset</Text></TextButton></Row><LapList laps={laps} /></>;
  return <Column modifiers={[fillMaxSize(), verticalScroll(), paddingAll(28)]} verticalArrangement={{ spacedBy: 18 }} horizontalAlignment="start"><Text style={{ typography: "headlineLarge" }}>Clock</Text><Row verticalAlignment="center" horizontalArrangement="start" modifiers={[paddingAll(4)]}>{nav}</Row><Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 12 }} horizontalAlignment="start">{content}</Column></Column>;
}

function formatDuration(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(total / 3600)).padStart(2, "0")}:${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function LapList({ laps }: { laps: number[] }) {
  const items = laps.map((lap, index) => <Text key={`${index}:${lap}`} style={{ typography: "titleMedium" }}>Lap {index + 1} — {formatDuration(lap)}</Text>);
  return <>{items}</>;
}

function ClockInput({ value, onChange, placeholder, fieldWidth }: { value: string; onChange: (value: string) => void; placeholder: string; fieldWidth: number }) {
  const nativeValue = useNativeState(value);
  return <TextField value={nativeValue} onValueChange={onChange} singleLine modifiers={[width(fieldWidth)]}><TextField.Placeholder><Text style={{ typography: "bodyMedium" }}>{placeholder}</Text></TextField.Placeholder></TextField>;
}
