import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.morningstar.hexstream',
  appName: 'HexStream',
  webDir: 'dist',
  bundledWebRuntime: false,
  server: { androidScheme: 'https' },
}

export default config
