import { Host } from "@expo/ui/jetpack-compose";
import { useColorScheme } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Slot } from "expo-router";

export default function RootLayout() {
  const colorScheme = useColorScheme() ?? "light";
  return (
    <>
      <StatusBar style="auto" />
      <Host
        style={{ flex: 1, width: "100%", height: "100%" }}
        colorScheme={colorScheme}
        useViewportSizeMeasurement
      >
        <Slot />
      </Host>
    </>
  );
}
