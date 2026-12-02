import KakaoMap from "@/features/map/KakaoMap";
import SearchPanel from "@/features/search/SearchPanel";
import TopMenu from "./TopMenu";
import styles from "./AppShell.module.css";

// `/`와 `/place/:placeId`가 같은 화면을 쓴다. 어떤 패널을 보일지는 SearchPanel이 주소를 보고 정한다.
// 데스크톱은 왼쪽 패널 + 지도, 1024px 미만(모바일)은 지도 + 아래 바텀시트 (DESIGN.md §4).
export default function AppShell() {
  return (
    <main className={styles.shell}>
      <KakaoMap />
      <SearchPanel />
      <TopMenu />
    </main>
  );
}
