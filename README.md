# PikUme Mobile

PikUme Mobile은 PikUme 모바일 앱을 개발하기 위한 프로젝트입니다. 캘린더 기반 홈, 일기 작성, 피드, 댓글, 친구, 프로필, 알림 기능을 모바일 UX에 맞게 구현하는 것을 목표로 합니다.

## 기술 스택

### 앱 플랫폼

- React Native
- Expo
- TypeScript

### 라우팅

- Expo Router

### 상태/데이터

- `@tanstack/react-query`
- `zustand`

### 테스트

- Jest
- Maestro

## 실행 방법

### 요구 사항

- Node.js `20.19.6`
- npm `10.8.2`

### 설치

```bash
nvm use
cp .env.example .env
npm install
```

### 환경 분리

- 로컬 개발은 `.env` 또는 `.env.local`의 값을 사용합니다.
- 기본 로컬 값은 `http://localhost:8080/api` 입니다.
- APK 빌드는 `eas.json`의 프로필 값을 사용하며, `https://api.pikume.com/api` 로 고정됩니다.
- 따라서 로컬 개발과 배포용 APK 빌드 사이에서 `.env`를 매번 수정할 필요가 없습니다.

```env
# local development
EXPO_PUBLIC_API_BASE_URL=http://localhost:8080/api
EXPO_PUBLIC_APP_ENV=local
```

```bash
# production server APK
npx eas-cli build -p android --profile preview
```

### 개발 서버 실행

```bash
npm start
```

### 플랫폼별 실행

```bash
npm run ios
npm run android
npm run web
```

### 테스트 실행

```bash
npm test -- --runInBand
npm run test:e2e:smoke
npm run verify:feature
```

- 로컬 백엔드가 내려가 있거나 `EXPO_PUBLIC_API_BASE_URL`이 `localhost/example`를 가리키는 경우, `local` 환경의 로그인 smoke는 `test@gmail.com / 1` 계정으로 mock adapter를 사용합니다.
