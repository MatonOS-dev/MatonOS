import { useEffect } from "react";
import { StatusBar } from "expo-status-bar";
import { setBackgroundColorAsync } from "expo-system-ui";
import { Host } from "@expo/ui/jetpack-compose";
import { Slot } from "expo-router";
import { useColorScheme } from "react-native";

export default function RootLayout() {
  const scheme = useColorScheme() ?? "light";
  const background = scheme === "dark" ? "#111318" : "#F8F7FA";
  useEffect(() => { void setBackgroundColorAsync(background); }, [background]);
  return <><StatusBar style="auto" /><Host style={{ flex: 1, width: "100%", height: "100%" }} colorScheme={scheme} useViewportSizeMeasurement><Slot /></Host></>;
}
