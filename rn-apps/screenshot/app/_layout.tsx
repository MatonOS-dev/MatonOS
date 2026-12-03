import {Stack} from 'expo-router';
import {StatusBar} from 'expo-status-bar';
import {Host} from '@expo/ui/jetpack-compose';
import {useColorScheme} from 'react-native';

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return <Host style={{flex: 1, width: '100%', height: '100%'}} colorScheme={colorScheme} useViewportSizeMeasurement>
    <StatusBar style="auto" />
    <Stack screenOptions={{headerShown: false}} />
  </Host>;
}
