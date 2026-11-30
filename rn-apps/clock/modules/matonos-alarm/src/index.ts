import { requireNativeModule } from "expo-modules-core";

export type AlarmRecord = { id: string; hour: number; minute: number; days: number[]; label: string; enabled: boolean };
export type NativeClock = {
  saveAlarms(alarms: AlarmRecord[]): Promise<void>;
  getAlarms(): Promise<AlarmRecord[]>;
  scheduleTimer(id: string, durationMs: number, label: string): Promise<void>;
  cancelTimer(id: string): Promise<void>;
};
export default requireNativeModule<NativeClock>("MatonAlarm");
