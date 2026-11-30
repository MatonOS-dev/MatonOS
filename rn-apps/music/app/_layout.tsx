import { Stack } from "expo-router";
import { MusicProvider } from "../src/MusicContext";

export default function RootLayout() {
  return (
    <MusicProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </MusicProvider>
  );
}
