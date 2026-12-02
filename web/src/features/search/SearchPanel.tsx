"use client";

import { usePathname } from "next/navigation";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { setMapPlaces } from "@/features/map/mapStore";
import PlaceDetailPanel from "@/features/place/PlaceDetailPanel";
import { goBack, navigate } from "@/features/shell/navigation";
import MySubmissionsPanel from "@/features/submission/MySubmissionsPanel";
import SubmissionPanel from "@/features/submission/SubmissionPanel";
import { fetchCategories, searchPlaces, type CategoryRow, type PlaceResult } from "./searchPlaces";
import SearchResults from "./SearchResults";
import { MAX_SLOT, formatSlot, isNextDay, todayInSeoul } from "./time";
import styles from "./SearchPanel.module.css";

type TimeMode = "point" | "range";

// 주소 → 왼쪽 패널에 보일 화면 (SITEMAP.md §3)
type View =
  | { kind: "search" }
  | { kind: "place"; placeId: string }
  | { kind: "correction"; placeId: string }
  | { kind: "submit" }
  | { kind: "mySubmissions" };

function viewFromPath(pathname: string): View {
  const correction = pathname.match(/^\/place\/([^/]+)\/correct\/?$/);
  if (correction) return { kind: "correction", placeId: decodeURIComponent(correction[1]) };
  const place = pathname.match(/^\/place\/([^/]+)\/?$/);
  if (place) return { kind: "place", placeId: decodeURIComponent(place[1]) };
  if (pathname.startsWith("/submit")) return { kind: "submit" };
  if (pathname.startsWith("/my/submissions")) return { kind: "mySubmissions" };
  return { kind: "search" };
}
type ResultState = { state: "loading" } | { state: "error" } | { state: "done"; places: PlaceResult[] };

const noSubscribe = () => () => {};
const DEFAULT_START = 0;
const DEFAULT_END = 8;
// 슬라이더를 끄는 동안 요청이 몰리지 않도록, 마지막 조작 후 잠시 기다렸다가 검색한다 (DESIGN.md §6.1)
const SEARCH_DELAY_MS = 250;

function SlotLabel({ slot }: { slot: number }) {
  return (
    <span className={styles.slotLabel}>
      {formatSlot(slot)}
      {isNextDay(slot) && <span className={styles.nextDay}>익일</span>}
    </span>
  );
}

export default function SearchPanel() {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  // 오늘 날짜는 브라우저에서만 읽는다. 빌드(사전 렌더링) 시점의 날짜가 굳어지지 않게 하기 위함.
  const today = useSyncExternalStore(noSubscribe, todayInSeoul, () => "");
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const date = pickedDate ?? today;
  const [mode, setMode] = useState<TimeMode>("point");
  // '현재 시각'을 기본값으로 쓰는 규칙은 30분 격자 처리 방식이 미확정이라(DESIGN.md §6.1) 우선 18:00에서 시작한다.
  const [start, setStart] = useState(DEFAULT_START);
  const [end, setEnd] = useState(DEFAULT_END);
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [result, setResult] = useState<ResultState>({ state: "loading" });
  const [retryCount, setRetryCount] = useState(0);
  const latestRequest = useRef(0);
  const startSliderRef = useRef<HTMLInputElement>(null);
  const endSliderRef = useRef<HTMLInputElement>(null);
  const [activeThumb, setActiveThumb] = useState<"start" | "end">("start");
  // 상세·제보 화면은 별도 페이지 이동 없이 같은 패널에서 전환하고 주소만 바꾼다 (SITEMAP.md §1).
  // 주소에서 화면을 읽으므로 브라우저 뒤로/앞으로 가기와 새로고침이 그대로 동작한다.
  const view = viewFromPath(usePathname());
  // 모바일 바텀시트의 펼침 여부. 데스크톱에서는 손잡이가 없어 항상 펼쳐진 것과 같다.
  const [sheetOpen, setSheetOpen] = useState(true);
  const dragStartY = useRef<number | null>(null);
  const viewKey = view.kind === "search" ? "search" : `${view.kind}:${"placeId" in view ? view.placeId : ""}`;

  // 핀을 눌러 상세 등 다른 화면으로 바뀌면 시트를 펼쳐 내용을 보여 준다
  const [prevViewKey, setPrevViewKey] = useState(viewKey);
  if (prevViewKey !== viewKey) {
    setPrevViewKey(viewKey);
    setSheetOpen(true);
  }

  useEffect(() => {
    fetchCategories()
      .then(setCategories)
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    if (!date) return;
    const timer = setTimeout(async () => {
      // 늦게 도착한 이전 응답이 최신 결과를 덮어쓰지 않게 요청 번호로 구분한다
      const requestId = ++latestRequest.current;
      setResult({ state: "loading" });
      try {
        const places = await searchPlaces({
          date,
          mode,
          start,
          end,
          categoryIds: selectedIds,
          query: submittedQuery,
        });
        if (requestId === latestRequest.current) {
          setResult({ state: "done", places });
          setMapPlaces(places); // 지도 핀도 같은 결과로 갱신
        }
      } catch {
        if (requestId === latestRequest.current) setResult({ state: "error" });
      }
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [date, mode, start, end, selectedIds, submittedQuery, retryCount]);

  function toggleCategory(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  }

  function changeStart(value: number) {
    if (mode === "range") {
      setStart(Math.min(value, end - 1));
    } else {
      setStart(value);
    }
  }

  function changeEnd(value: number) {
    setEnd(Math.max(value, start + 1));
  }

  function switchToRangeMode() {
    setMode("range");
    // 시간 구간은 최소 30분(1칸) 이상이어야 하므로, 07:00(끝)에 있으면 시작을 1칸 앞으로 당긴다.
    if (start >= MAX_SLOT) {
      setStart(MAX_SLOT - 1);
      setEnd(MAX_SLOT);
    } else if (end <= start) {
      setEnd(start + 1);
    }
  }

  function handleTrackPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.target instanceof HTMLInputElement) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const thumbRadius = 8;
    const usableWidth = Math.max(rect.width - thumbRadius * 2, 1);
    const ratio = Math.min(Math.max((e.clientX - rect.left - thumbRadius) / usableWidth, 0), 1);
    const clickedSlot = Math.round(ratio * MAX_SLOT);

    if (clickedSlot <= start || (clickedSlot < end && clickedSlot - start <= end - clickedSlot)) {
      setActiveThumb("start");
      changeStart(clickedSlot);
      startSliderRef.current?.focus();
    } else {
      setActiveThumb("end");
      changeEnd(clickedSlot);
      endSliderRef.current?.focus();
    }
  }

  function resetFilters() {
    setQuery("");
    setSubmittedQuery("");
    setPickedDate(null);
    setMode("point");
    setStart(DEFAULT_START);
    setEnd(DEFAULT_END);
    setSelectedIds([]);
  }

  return (
    <aside className={`${styles.panel} ${sheetOpen ? "" : styles.collapsed}`} aria-label="장소 검색">
      {/* 모바일 전용 손잡이: 탭하거나 위·아래로 끌어 시트를 펼치고 접는다 */}
      <button
        type="button"
        className={styles.handle}
        aria-expanded={sheetOpen}
        onPointerDown={(e) => {
          dragStartY.current = e.clientY;
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerUp={(e) => {
          if (dragStartY.current === null) return;
          const dy = e.clientY - dragStartY.current;
          dragStartY.current = null;
          if (dy < -24) setSheetOpen(true);
          else if (dy > 24) setSheetOpen(false);
          else setSheetOpen((open) => !open);
        }}
        onPointerCancel={() => {
          dragStartY.current = null;
        }}
        onClick={(e) => {
          // 마우스·터치는 위 포인터 처리에서 끝났고, 키보드(Enter/Space)만 여기서 전환한다
          if (e.detail === 0) setSheetOpen((open) => !open);
        }}
      >
        <span className={styles.handleBar} aria-hidden="true" />
        <span>{sheetOpen ? "지도 보기" : "검색·목록 보기"}</span>
      </button>
      {view.kind === "place" && (
        <PlaceDetailPanel
          key={view.placeId}
          placeId={view.placeId}
          timeWindow={{ date, mode, start, end }}
          today={today}
          onBack={() => goBack()}
          onCorrect={() => navigate(`/place/${view.placeId}/correct`)}
        />
      )}
      {view.kind === "correction" && (
        <SubmissionPanel
          key={view.placeId}
          mode="correction"
          placeId={view.placeId}
          onBack={() => goBack(`/place/${view.placeId}`)}
        />
      )}
      {view.kind === "submit" && (
        <SubmissionPanel mode="new" onBack={() => goBack()} onOpenCorrection={(id) => navigate(`/place/${id}/correct`)} />
      )}
      {view.kind === "mySubmissions" && <MySubmissionsPanel onBack={() => goBack()} />}
      {/* 다른 화면을 보는 동안에도 검색 화면을 지우지 않고 숨겨 둔다 → 돌아오면 조건·스크롤이 그대로 */}
      <div className={styles.searchView} hidden={view.kind !== "search"}>
      <div className={styles.fixed}>
        <h1 className={styles.logo}>
          <span aria-hidden="true">🌙</span> ALLNIGHT
        </h1>

        <form
          className={styles.search}
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setSubmittedQuery(query);
          }}
        >
          <label htmlFor="q" className="visually-hidden">
            장소명이나 주소로 검색
          </label>
          <input
            id="q"
            className="input"
            type="search"
            placeholder="장소명, 주소로 검색 (Enter)"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              // 검색어를 모두 지우면 바로 전체 결과로 돌아간다
              if (e.target.value === "") setSubmittedQuery("");
            }}
          />
        </form>

        <section className={styles.section} aria-labelledby="time-title">
          <div className={styles.sectionHead}>
            <h2 id="time-title" className={styles.sectionTitle}>
              시간
            </h2>
            <div className={styles.modeToggle} role="group" aria-label="시간 선택 방식">
              <button
                type="button"
                aria-pressed={mode === "point"}
                onClick={() => setMode("point")}
              >
                특정 시각
              </button>
              <button
                type="button"
                aria-pressed={mode === "range"}
                onClick={switchToRangeMode}
              >
                시간 구간
              </button>
            </div>
          </div>

          <label className={styles.dateRow}>
            <span>날짜</span>
            <input
              className="input"
              type="date"
              value={date}
              onChange={(e) => setPickedDate(e.target.value)}
            />
          </label>

          <p className={styles.timeSummary} aria-live="polite">
            <SlotLabel slot={start} />
            {mode === "range" && (
              <>
                {" ~ "}
                <SlotLabel slot={end} />
              </>
            )}
          </p>

          {mode === "point" ? (
            <div className={styles.sliderWrap}>
              <div className={styles.rangeTrack} aria-hidden="true" />
              <input
                className={`${styles.rangeInput} ${styles.pointInput}`}
                type="range"
                aria-label="시각"
                min={0}
                max={MAX_SLOT}
                step={1}
                value={start}
                aria-valuetext={`${isNextDay(start) ? "익일 " : ""}${formatSlot(start)}`}
                onChange={(e) => changeStart(Number(e.target.value))}
              />
            </div>
          ) : (
            <div
              className={`${styles.sliderWrap} ${styles.dualSlider}`}
              style={{ "--start": start / MAX_SLOT, "--end": end / MAX_SLOT } as CSSProperties}
              onPointerDown={handleTrackPointerDown}
            >
              <div className={styles.rangeTrack} aria-hidden="true">
                <div className={styles.rangeFill} />
              </div>
              <input
                ref={startSliderRef}
                className={`${styles.rangeInput} ${activeThumb === "start" ? styles.rangeInputActive : ""}`}
                type="range"
                aria-label="시작 시각"
                min={0}
                max={MAX_SLOT}
                step={1}
                value={start}
                aria-valuetext={`${isNextDay(start) ? "익일 " : ""}${formatSlot(start)}`}
                onPointerDown={() => setActiveThumb("start")}
                onFocus={() => setActiveThumb("start")}
                onChange={(e) => {
                  setActiveThumb("start");
                  changeStart(Number(e.target.value));
                }}
              />
              <input
                ref={endSliderRef}
                className={`${styles.rangeInput} ${activeThumb === "end" ? styles.rangeInputActive : ""}`}
                type="range"
                aria-label="종료 시각"
                min={0}
                max={MAX_SLOT}
                step={1}
                value={end}
                aria-valuetext={`${isNextDay(end) ? "익일 " : ""}${formatSlot(end)}`}
                onPointerDown={() => setActiveThumb("end")}
                onFocus={() => setActiveThumb("end")}
                onChange={(e) => {
                  setActiveThumb("end");
                  changeEnd(Number(e.target.value));
                }}
              />
            </div>
          )}
          <div className={styles.ticks} aria-hidden="true">
            <span>18:00</span>
            <span>00:00</span>
            <span>07:00</span>
          </div>
        </section>

        <section className={styles.section} aria-labelledby="cat-title">
          <h2 id="cat-title" className={styles.sectionTitle}>
            카테고리
          </h2>
          <div className={styles.chips}>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                className="chip"
                aria-pressed={selectedIds.includes(category.id)}
                onClick={() => toggleCategory(category.id)}
              >
                {category.name}
              </button>
            ))}
          </div>
        </section>
      </div>

      <div className={styles.results}>
        {result.state === "done" ? (
          <SearchResults state="done" places={result.places} onReset={resetFilters} onSelect={(id) => navigate(`/place/${id}`)} />
        ) : result.state === "error" ? (
          <SearchResults state="error" onRetry={() => setRetryCount((n) => n + 1)} />
        ) : (
          <SearchResults state="loading" />
        )}
      </div>
      </div>
    </aside>
  );
}
