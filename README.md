# 시선 — 네이버 뉴스 성향별 비교 서비스

어떤 주제를 입력하면 **네이버 뉴스(`n.news.naver.com`)에서 볼 수 있는 기사만** 모아 **진보 · 중도·통신 · 보수 · 경제·전문** 언론사별로 나란히 비교할 수 있는 웹 서비스입니다.

## 주요 기능

- **네이버 뉴스 기사 한정 수집**: 외부 링크를 제외하고 네이버 뉴스 페이지에서 바로 읽을 수 있는 기사만 표시합니다.
- **4개 성향 나란히 비교**: 진보 / 중도·통신 / 보수 / 경제·전문 4개 칼럼으로 같은 이슈의 시각 차이를 비교합니다.
- **성향별 기사 수·비율 시각화**: 상단 누적 막대 그래프와 요약 카드로 기사 비중을 확인하고, 클릭해 특정 성향만 모아볼 수 있습니다.
- **언론사 분류 직접 편집**: 기본 분류는 참고용 초기 설정이며, **언론사 분류 관리** 모달에서 분류 변경·새 언론사 추가·우선 조회 설정·기본값 복원이 가능합니다. (미분류 언론사는 결과 하단에서 바로 분류 지정 가능)
- **API 키 없이 바로 실행 + 네이버 Open API 지원**:
  - **기본 검색 모드**: 별도 키 없이 바로 동작하며, 각 칼럼의 `+ 다른 언론사` 버튼으로 추가 언론사를 불러옵니다.
  - **네이버 Open API 모드**: 상단 **API 설정** 모달(또는 `.env`)에 키를 등록하면 공식 Open API로 최대 200건의 네이버 뉴스를 안정적으로 수집합니다.

## 실행 방법

```bash
npm install
npm start
```

브라우저에서 `http://localhost:3000`에 접속하세요.

개발 시 자동 재시작:

```bash
npm run dev
```

## 선택 사항: 네이버 Open API 키 연동

1. [네이버 개발자센터 애플리케이션 등록](https://developers.naver.com/apps/#/register)에서 **검색** API를 선택합니다.
2. 비로그인 오픈 API 서비스 환경에 **WEB 설정**(`http://localhost:3000`)을 추가합니다.
3. 웹 화면의 **API 설정** 버튼에서 `Client ID` / `Client Secret`을 저장하거나, `.env.example`을 `.env`로 복사해 값을 입력합니다.

## Vercel 배포 방법

이 프로젝트는 Vercel Serverless Functions(`api/index.js`)와 정적 파일(`public/`) 구조로 바로 배포할 수 있도록 설정되어 있습니다(`vercel.json` 포함).

### 방법 1: GitHub 연동 배포 (추천)
1. 이 폴더를 GitHub 저장소에 푸시합니다.
2. [Vercel](https://vercel.com/new)에서 해당 저장소를 **Import**합니다. (Framework Preset: **Other** 그대로 두고 **Deploy**)
3. 배포 후 **Project Settings → Environment Variables**에 아래 값을 추가하고 재배포(Redeploy)합니다.
   - `NAVER_CLIENT_ID`: 네이버 개발자센터 Client ID
   - `NAVER_CLIENT_SECRET`: 네이버 개발자센터 Client Secret

### 방법 2: CLI로 바로 배포
```bash
npx vercel
npx vercel --prod
```

> **Vercel 배포 시 참고 사항**
> - **환경 변수 권장**: Vercel 같은 클라우드 공용 IP는 네이버 기본 검색(크롤링)에서 일시 제한(HTTP 403)을 자주 받을 수 있습니다. 배포 사이트에서는 **무료 네이버 Open API 키**를 Vercel Environment Variables에 등록해 사용하는 것을 강력 권장합니다.
> - **언론사 분류 저장 방식**: Vercel은 서버 파일 시스템이 읽기 전용이므로, 배포 환경에서 사용자가 바꾼 언론사 분류는 각 사용자의 브라우저(`localStorage`)에 저장됩니다.

## 참고

- 기본 언론사 분류(`data/defaultOutlets.json`)는 학습·비교를 위한 참고용 초기 설정입니다.
- 사용자가 변경한 언론사 분류 및 API 설정은 `data/userConfig.json`에 로컬 저장되며 `.gitignore`에 포함되어 있습니다.
- 기본 검색 모드에서 짧은 시간 내 많은 요청을 보내면 네이버에서 일시적으로 제한(HTTP 403)할 수 있으며, 이 경우 잠시 후 다시 시도하거나 무료 네이버 Open API 키 연동을 권장합니다.
