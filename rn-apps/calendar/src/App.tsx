import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Calendar from "expo-calendar/legacy";
import {
  DateTimePicker,
  Host,
  useMaterialColors,
} from "@expo/ui/jetpack-compose";
type Cal = {
  id: string;
  title: string;
  color?: string;
  allowsModifications: boolean;
  source: { id?: string; type?: string; name?: string };
  sourceId?: string;
  accessLevel?: Calendar.CalendarAccessLevel;
  ownerAccount?: string;
  timeZone?: string;
};
type Event = {
  id: string;
  calendarId: string;
  title: string;
  allDay: boolean;
  startDate: string | Date;
  endDate: string | Date;
  location: string | null;
  notes: string | null;
  alarms?: { relativeOffset?: number }[];
};
type Draft = {
  id?: string;
  title: string;
  allDay: boolean;
  start: string;
  end: string;
  calendarId: string;
  location: string;
  notes: string;
  reminder: string;
};
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dateKey = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const freshDraft = (): Draft => {
  const start = new Date();
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 3600000);
  return {
    title: "",
    allDay: false,
    start: iso(start),
    end: iso(end),
    calendarId: "",
    location: "",
    notes: "",
    reminder: "none",
  };
};
const fail = (where: string, error: unknown) => {
  console.error(`[Calendar] ${where} failed`, error);
  Alert.alert(
    "Calendar error",
    `${where} failed. Check the calendar provider and try again.`,
  );
};

export default function App() {
  const colors = useMaterialColors();
  const [permission, setPermission] = useState(false);
  const [calendars, setCalendars] = useState<Cal[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const [selected, setSelected] = useState(dateKey(new Date()));
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [firstDay, setFirstDay] = useState(0);
  const [settings, setSettings] = useState(false);
  const [editor, setEditor] = useState(false);
  const [draft, setDraft] = useState<Draft>(freshDraft());
  const [picker, setPicker] = useState<{
    field: "start" | "end";
    component: "date" | "hourAndMinute";
  } | null>(null);
  const [pickerDate, setPickerDate] = useState<Date>(new Date());
  const load = useCallback(async () => {
    try {
      const result = await Calendar.getCalendarPermissionsAsync();
      if (result.status !== "granted") {
        setPermission(false);
        return;
      }
      setPermission(true);
      let found = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
      let writable = found.filter((c) => c.allowsModifications);
      if (writable.length === 0) {
        const id = await Calendar.createCalendarAsync({
          title: "MatonOS",
          name: "MatonOS",
          color: "#6750A4",
          entityType: Calendar.EntityTypes.EVENT,
          source: { name: "MatonOS", type: "LOCAL", isLocalAccount: true },
          accessLevel: Calendar.CalendarAccessLevel.OWNER,
          ownerAccount: "MatonOS",
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          allowedReminders: [Calendar.AlarmMethod.ALERT],
          allowedAvailabilities: [
            Calendar.Availability.FREE,
            Calendar.Availability.BUSY,
          ],
        });
        found = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
        writable = found.filter((c) => c.allowsModifications);
        if (!writable.some((c) => c.id === id))
          throw new Error(
            "Created local calendar was not returned by provider",
          );
      }
      setCalendars(found);
      setVisible((old) =>
        found.every((c) => old[c.id] !== undefined)
          ? old
          : Object.fromEntries(found.map((c) => [c.id, old[c.id] ?? true])),
      );
      const from = new Date(month.getFullYear(), month.getMonth(), 1);
      const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
      const ids = found.filter((c) => visible[c.id] !== false).map((c) => c.id);
      setEvents(ids.length ? await Calendar.getEventsAsync(ids, from, to) : []);
    } catch (error) {
      fail("Loading calendars and events", error);
    }
  }, [month, visible]);
  useEffect(() => {
    const timer = setTimeout(() => void load(), 0);
    return () => clearTimeout(timer);
  }, [load]);
  const writable = calendars.filter((c) => c.allowsModifications);
  const monthDays = useMemo(() => {
    const offset = (month.getDay() - firstDay + 7) % 7;
    const count = new Date(
      month.getFullYear(),
      month.getMonth() + 1,
      0,
    ).getDate();
    return [
      ...Array(offset).fill(null),
      ...Array.from({ length: count }, (_, i) => i + 1),
    ];
  }, [month, firstDay]);
  const dayEvents = useMemo(
    () =>
      events
        .filter((e) => dateKey(new Date(e.startDate)) === selected)
        .sort((a, b) => +new Date(a.startDate) - +new Date(b.startDate)),
    [events, selected],
  );
  const changeDraft = (key: keyof Draft, value: string | boolean) =>
    setDraft((d) => ({ ...d, [key]: value }));
  const openPicker = (
    field: "start" | "end",
    component: "date" | "hourAndMinute",
  ) => {
    setPickerDate(new Date(draft[field]));
    setPicker({ field, component });
  };
  const confirmPicker = () => {
    if (!picker) return;
    const previousStart = new Date(draft.start);
    const previousEnd = new Date(draft.end);
    const nextValue = iso(pickerDate);
    if (picker.field === "start") {
      const nextEnd = new Date(draft.end);
      if (nextEnd < pickerDate)
        nextEnd.setTime(
          pickerDate.getTime() + previousEnd.getTime() - previousStart.getTime(),
        );
      setDraft((d) => ({ ...d, start: nextValue, end: iso(nextEnd) }));
    } else {
      setDraft((d) => ({ ...d, end: nextValue }));
    }
    setPicker(null);
  };
  const moveMonth = (offset: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + offset, 1);
    setMonth(next);
    setSelected(dateKey(next));
  };
  const openNew = () => {
    const d = freshDraft();
    d.start = `${selected}T09:00`;
    d.end = `${selected}T10:00`;
    d.calendarId = writable[0]?.id ?? "";
    setDraft(d);
    setEditor(true);
  };
  const openEdit = (event: Event) => {
    setDraft({
      id: event.id,
      title: event.title,
      allDay: event.allDay,
      start: iso(new Date(event.startDate)),
      end: iso(new Date(event.endDate)),
      calendarId: event.calendarId,
      location: event.location ?? "",
      notes: event.notes ?? "",
      reminder:
        event.alarms?.[0]?.relativeOffset === 0
          ? "at"
          : event.alarms?.[0]?.relativeOffset === -10
            ? "10"
            : event.alarms?.[0]?.relativeOffset === -60
              ? "60"
              : event.alarms?.[0]?.relativeOffset === -1440
                ? "1440"
                : "none",
    });
    setEditor(true);
  };
  const saveEvent = async () => {
    try {
      const startDate = new Date(draft.start);
      const endDate = new Date(draft.end);
      if (
        !draft.title.trim() ||
        !draft.calendarId ||
        isNaN(+startDate) ||
        isNaN(+endDate) ||
        endDate <= startDate
      )
        throw new Error(
          "Enter a title and a valid end time after the start time",
        );
      const alarms =
        draft.reminder === "none"
          ? []
          : [
              {
                relativeOffset:
                  draft.reminder === "at" ? 0 : -Number(draft.reminder),
              },
            ];
      const data = {
        title: draft.title.trim(),
        allDay: draft.allDay,
        startDate,
        endDate,
        location: draft.location,
        notes: draft.notes,
        alarms,
      };
      if (draft.id) await Calendar.updateEventAsync(draft.id, data);
      else await Calendar.createEventAsync(draft.calendarId, data);
      setEditor(false);
      await load();
    } catch (error) {
      fail("Saving event", error);
    }
  };
  const removeEvent = () => {
    if (!draft.id) return;
    Alert.alert("Delete event?", draft.title, [
      { text: "Cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void Calendar.deleteEventAsync(draft.id!)
            .then(() => {
              setEditor(false);
              return load();
            })
            .catch((e) => fail("Deleting event", e));
        },
      },
    ]);
  };
  const askPermission = async () => {
    try {
      const result = await Calendar.requestCalendarPermissionsAsync();
      setPermission(result.status === "granted");
      if (result.status === "granted") await load();
    } catch (error) {
      fail("Requesting calendar access", error);
    }
  };
  const monthLabel = month.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  const weekdayNames = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 7 + ((i + firstDay) % 7)).toLocaleDateString(undefined, {
      weekday: "short",
    }),
  );
  const eventDots = (day: number) =>
    events.filter(
      (e) =>
        dateKey(new Date(e.startDate)) ===
        dateKey(new Date(month.getFullYear(), month.getMonth(), day)),
    );
  const weekdayCells = weekdayNames.map((x, i) => (
    <Text key={`w${i}`} style={s.weekday}>
      {x}
    </Text>
  ));
  const dayCells = monthDays.map((day, i) => {
    const key = day
      ? dateKey(new Date(month.getFullYear(), month.getMonth(), day))
      : String(i);
    const selectedDay = key === selected;
    const today = !!day && key === dateKey(new Date());
    const dots = day
      ? eventDots(day)
          .slice(0, 3)
          .map((ev) => (
            <View
              key={ev.id}
              style={[
                s.dot,
                {
                  backgroundColor:
                    calendars.find((c) => c.id === ev.calendarId)?.color ??
                    "#6750A4",
                },
              ]}
            />
          ))
      : [];
    const content = day ? (
      <>
        <View
          style={[
            s.dayCircle,
            selectedDay && s.selectedDay,
            today && !selectedDay && s.today,
          ]}
        >
          <Text style={[s.dayText, selectedDay && s.selectedText]}>{day}</Text>
        </View>
        <View style={s.dots}>{dots}</View>
      </>
    ) : null;
    return (
      <Pressable
        key={key}
        onPress={() => day && setSelected(key)}
        style={s.dayCell}
      >
        {content}
      </Pressable>
    );
  });
  const eventRows = dayEvents.map((event) => (
    <Pressable
      key={event.id}
      style={s.eventRow}
      onPress={() => openEdit(event)}
    >
      <View
        style={[
          s.eventStripe,
          {
            backgroundColor:
              calendars.find((c) => c.id === event.calendarId)?.color ??
              "#6750A4",
          },
        ]}
      />
      <View>
        <Text style={s.eventTitle}>{event.title}</Text>
        <Text style={s.muted}>
          {event.allDay
            ? "All day"
            : new Date(event.startDate).toLocaleTimeString(undefined, {
                hour: "numeric",
                minute: "2-digit",
              })}
          {event.location ? ` · ${event.location}` : ""}
        </Text>
      </View>
    </Pressable>
  ));
  const calendarSettings = calendars.map((c) => (
    <View key={c.id} style={s.settingRow}>
      <View style={[s.dot, { backgroundColor: c.color ?? "#6750A4" }]} />
      <Text style={s.settingLabel}>{c.title}</Text>
      <Switch
        value={visible[c.id] !== false}
        onValueChange={(v) => setVisible((old) => ({ ...old, [c.id]: v }))}
      />
    </View>
  ));
  const weekChoices = ["Sunday", "Monday", "Saturday"].map((label, i) => (
    <Pressable
      key={label}
      onPress={() => setFirstDay([0, 1, 6][i])}
      style={[s.choice, firstDay === [0, 1, 6][i] && s.choiceSelected]}
    >
      <Text style={firstDay === [0, 1, 6][i] ? s.primaryText : s.eventTitle}>
        {label}
      </Text>
    </Pressable>
  ));
  const calendarChoices = writable.map((c) => (
    <Pressable
      key={c.id}
      onPress={() => changeDraft("calendarId", c.id)}
      style={s.settingRow}
    >
      <View style={[s.dot, { backgroundColor: c.color ?? "#6750A4" }]} />
      <Text style={s.settingLabel}>{c.title}</Text>
      <Text>{draft.calendarId === c.id ? "✓" : ""}</Text>
    </Pressable>
  ));
  const reminders = [
    { label: "None", v: "none" },
    { label: "At time", v: "at" },
    { label: "10 min", v: "10" },
    { label: "1 hour", v: "60" },
    { label: "1 day", v: "1440" },
  ].map((o) => (
    <Pressable
      key={o.v}
      onPress={() => changeDraft("reminder", o.v)}
      style={[s.choice, draft.reminder === o.v && s.choiceSelected]}
    >
      <Text style={draft.reminder === o.v ? s.primaryText : s.eventTitle}>
        {o.label}
      </Text>
    </Pressable>
  ));
  const emptyAgenda =
    dayEvents.length === 0 ? (
      <Text style={s.muted}>No events for this day</Text>
    ) : null;
  const deleteButton = draft.id ? (
    <Pressable onPress={removeEvent} style={s.delete}>
      <Text style={s.deleteText}>Delete event</Text>
    </Pressable>
  ) : null;
  if (!permission)
    return (
      <View style={[s.center, { backgroundColor: colors.surface }]}>
        <Text style={[s.title, { color: colors.onSurface }]}>
          Your calendar, in one place
        </Text>
        <Text style={s.muted}>
          Allow access to view and manage events from your synced calendars.
          Your events stay in the calendar accounts you already use.
        </Text>
        <Pressable
          style={[s.primary, { backgroundColor: colors.primary }]}
          onPress={() => void askPermission()}
        >
          <Text style={s.primaryText}>Allow access</Text>
        </Pressable>
      </View>
    );
  return (
    <View style={[s.root, { backgroundColor: colors.surface }]}>
      <View style={s.header}>
        <Text style={[s.title, { color: colors.onSurface }]}>Calendar</Text>
        <Pressable onPress={() => setSettings(true)}>
          <Text style={[s.action, { color: colors.primary }]}>Settings</Text>
        </Pressable>
      </View>
      <View style={s.monthBar}>
        <Pressable onPress={() => moveMonth(-1)}>
          <Text style={s.arrow}>‹</Text>
        </Pressable>
        <Text style={s.month}>{monthLabel}</Text>
        <Pressable onPress={() => moveMonth(1)}>
          <Text style={s.arrow}>›</Text>
        </Pressable>
        <Pressable
          onPress={() => {
            const now = new Date();
            setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
            setSelected(dateKey(now));
          }}
        >
          <Text style={s.action}>Today</Text>
        </Pressable>
      </View>
      <View style={s.grid}>
        {weekdayCells}
        {dayCells}
      </View>
      <View style={s.agendaHeader}>
        <Text style={s.agendaTitle}>
          {new Date(`${selected}T12:00:00`).toLocaleDateString(undefined, {
            weekday: "long",
            month: "long",
            day: "numeric",
          })}
        </Text>
        <Pressable onPress={openNew}>
          <Text style={s.action}>＋ Event</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={s.agenda}>
        {emptyAgenda}
        {eventRows}
      </ScrollView>
      <Modal
        visible={settings}
        animationType="slide"
        onRequestClose={() => setSettings(false)}
      >
        <View style={[s.modal, { backgroundColor: colors.surface }]}>
          <View style={s.modalHead}>
            <Text style={[s.title, { color: colors.onSurface }]}>
              Calendar settings
            </Text>
            <Pressable onPress={() => setSettings(false)}>
              <Text style={[s.action, { color: colors.primary }]}>Done</Text>
            </Pressable>
          </View>
          <Text style={s.section}>Calendars shown</Text>
          {calendarSettings}
          <Text style={s.section}>First day of week</Text>
          <View style={s.settingRow}>{weekChoices}</View>
        </View>
      </Modal>
      <Modal
        visible={editor}
        animationType="slide"
        onRequestClose={() => setEditor(false)}
      >
        <ScrollView contentContainerStyle={s.modal}>
          <View style={s.modalHead}>
            <Pressable onPress={() => setEditor(false)}>
              <Text style={s.action}>Cancel</Text>
            </Pressable>
            <Text style={s.eventTitle}>
              {draft.id ? "Edit event" : "New event"}
            </Text>
            <Pressable onPress={() => void saveEvent()}>
              <Text style={s.action}>Save</Text>
            </Pressable>
          </View>
          <TextInput
            placeholder="Add a title"
            value={draft.title}
            onChangeText={(v) => changeDraft("title", v)}
            style={s.input}
          />
          <View style={s.settingRow}>
            <Text style={s.eventTitle}>All day</Text>
            <Switch
              value={draft.allDay}
              onValueChange={(v) => changeDraft("allDay", v)}
            />
          </View>
          <Text style={s.section}>Start</Text>
          <View style={s.settingRow}>
            <Pressable
              style={s.input}
              onPress={() => openPicker("start", "date")}
            >
              <Text>{new Date(draft.start).toLocaleDateString()}</Text>
            </Pressable>
            {!draft.allDay && (
              <Pressable
                style={s.input}
                onPress={() => openPicker("start", "hourAndMinute")}
              >
                <Text>
                  {new Date(draft.start).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={s.section}>End</Text>
          <View style={s.settingRow}>
            <Pressable
              style={s.input}
              onPress={() => openPicker("end", "date")}
            >
              <Text>{new Date(draft.end).toLocaleDateString()}</Text>
            </Pressable>
            {!draft.allDay && (
              <Pressable
                style={s.input}
                onPress={() => openPicker("end", "hourAndMinute")}
              >
                <Text>
                  {new Date(draft.end).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </Text>
              </Pressable>
            )}
          </View>
          <Text style={s.section}>Calendar</Text>
          {calendarChoices}
          <TextInput
            placeholder="Location"
            value={draft.location}
            onChangeText={(v) => changeDraft("location", v)}
            style={s.input}
          />
          <TextInput
            placeholder="Notes"
            value={draft.notes}
            onChangeText={(v) => changeDraft("notes", v)}
            style={[s.input, s.notes]}
          />
          <Text style={s.section}>Reminder</Text>
          <View style={s.settingRow}>{reminders}</View>
          {deleteButton}
        </ScrollView>
      </Modal>
      <Modal
        transparent
        visible={picker !== null}
        animationType="fade"
        onRequestClose={() => setPicker(null)}
      >
        <View style={[s.pickerBackdrop, { backgroundColor: colors.scrim }]}>
          <View style={[s.pickerDialog, { backgroundColor: colors.surface }]}>
            {picker && (
              <Host style={s.pickerHost}>
                <DateTimePicker
                  initialDate={pickerDate.toISOString()}
                  displayedComponents={picker.component}
                  variant="picker"
                  onDateSelected={setPickerDate}
                  color={colors.primary}
                />
              </Host>
            )}
            <View style={s.settingRow}>
              <Pressable onPress={() => setPicker(null)}><Text style={[s.action, { color: colors.primary }]}>Cancel</Text></Pressable>
              <Pressable onPress={confirmPicker}><Text style={[s.action, { color: colors.primary }]}>Confirm</Text></Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  pickerBackdrop: { flex: 1, justifyContent: "center", padding: 20 },
  pickerDialog: { borderRadius: 28, padding: 16 },
  pickerHost: { minHeight: 360 },
  root: { flex: 1, backgroundColor: "#f7f5fb", paddingTop: 24 },
  header: {
    paddingHorizontal: 22,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: { fontSize: 27, fontWeight: "700", color: "#1b1b21" },
  action: { fontSize: 15, fontWeight: "600", color: "#6750a4", padding: 8 },
  monthBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingVertical: 8,
  },
  month: {
    fontSize: 18,
    fontWeight: "600",
    color: "#1b1b21",
    minWidth: 160,
    textAlign: "center",
  },
  arrow: { fontSize: 32, color: "#49454f", paddingHorizontal: 12 },
  grid: { paddingHorizontal: 12, flexDirection: "row", flexWrap: "wrap" },
  weekday: {
    width: "14.2857%",
    textAlign: "center",
    color: "#625f68",
    fontSize: 12,
    paddingVertical: 8,
  },
  dayCell: {
    width: "14.2857%",
    height: 49,
    alignItems: "center",
    paddingTop: 3,
  },
  dayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  selectedDay: { backgroundColor: "#6750a4" },
  today: { borderWidth: 1, borderColor: "#6750a4" },
  dayText: { fontSize: 14, color: "#24232a" },
  selectedText: { color: "white" },
  dots: { height: 6, flexDirection: "row", gap: 3, marginTop: 2 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  agendaHeader: {
    marginTop: 12,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderColor: "#e5e1ea",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  agendaTitle: { fontSize: 18, fontWeight: "600", color: "#22212a" },
  agenda: { paddingHorizontal: 18, paddingBottom: 36 },
  muted: { fontSize: 14, color: "#686670", lineHeight: 21 },
  eventRow: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: "white",
    borderRadius: 16,
    padding: 14,
    marginBottom: 8,
    alignItems: "center",
  },
  eventStripe: { width: 4, height: 38, borderRadius: 3 },
  eventTitle: { fontSize: 15, fontWeight: "600", color: "#22212a" },
  center: {
    flex: 1,
    justifyContent: "center",
    padding: 32,
    backgroundColor: "#f7f5fb",
    gap: 18,
  },
  primary: {
    alignSelf: "flex-start",
    backgroundColor: "#6750a4",
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 24,
  },
  primaryText: { color: "white", fontWeight: "600" },
  modal: {
    flexGrow: 1,
    backgroundColor: "#f7f5fb",
    padding: 22,
    paddingTop: 36,
  },
  modalHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 20,
  },
  section: {
    fontSize: 13,
    fontWeight: "600",
    color: "#625f68",
    marginTop: 16,
    marginBottom: 8,
  },
  settingRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
  },
  settingLabel: { flex: 1, color: "#22212a", fontSize: 15 },
  choice: {
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingVertical: 9,
    backgroundColor: "#eae7ef",
  },
  choiceSelected: { backgroundColor: "#6750a4" },
  input: {
    backgroundColor: "white",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: "#22212a",
    marginVertical: 5,
  },
  notes: { minHeight: 90, textAlignVertical: "top" },
  delete: { marginTop: 24, alignSelf: "center", padding: 14 },
  deleteText: { color: "#b3261e", fontWeight: "600" },
});
