import { useFonts } from 'expo-font';
import { Slot, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { PaperProvider } from 'react-native-paper';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider } from '../src/auth/AuthContext';
import { ScanReadyProvider } from '../src/context/ScanReadyContext';
import { installClientLog, setLogContext } from '../src/diagnostics/clientLog';
import { HospitalWorkspaceProvider } from '../src/hospital/HospitalWorkspaceContext';
import { paperTheme } from '../src/theme/theme';
import { AppUpdateProvider } from '../src/update/AppUpdateContext';
import { googleFontsToLoad } from '../src/theme/typography';

SplashScreen.preventAutoHideAsync();
// log ปัญหาบนเครื่อง (src/diagnostics/clientLog.js) — ติดตั้งก่อน render เพื่อจับ error ตั้งแต่บูต
installClientLog();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(googleFontsToLoad);
  const pathname = usePathname();

  // หน้าที่ผู้ใช้อยู่ ณ ตอนเกิดปัญหา — แนบไปกับทุกรายการใน log ปัญหา
  useEffect(() => {
    setLogContext({ screen: pathname });
  }, [pathname]);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <PaperProvider theme={paperTheme}>
        <AuthProvider>
          <HospitalWorkspaceProvider>
            <ScanReadyProvider>
              <AppUpdateProvider>
                <StatusBar style="dark" />
                <Slot />
              </AppUpdateProvider>
            </ScanReadyProvider>
          </HospitalWorkspaceProvider>
        </AuthProvider>
      </PaperProvider>
    </SafeAreaProvider>
  );
}
