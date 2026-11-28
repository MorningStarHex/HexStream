# HexStream

Panel móvil para TikTok Live con lectura TTS, alertas sonoras y puente local WebSocket.

## Desarrollo web

```bash
npm install
npm run dev
```

## Puente TikTok

```bash
cd bridge
npm install
npm run start:demo
```

## APK Android

La app usa Capacitor para empaquetar el build web. Con Android Studio/SDK instalado:

```bash
npm install
npm run build
npx cap add android
npx cap sync android
npx cap open android
```
