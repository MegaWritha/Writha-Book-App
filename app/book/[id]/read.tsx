import { safeBack } from "@/lib/navigation";
import React, { useRef, useMemo, useCallback, useState, useEffect } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Dimensions, StatusBar, ActivityIndicator, Animated, useWindowDimensions, TextInput,
  Platform, Easing, FlatList, Pressable, Modal, Linking,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ErrorBoundaryProps } from "expo-router";
import {
  Ionicons, MaterialCommunityIcons,
  FontAwesome5,
} from "@expo/vector-icons";

import { Paragraph, formatReadingTime } from "./types";
import { buildMeasuredPages, buildChapterMap, searchInPages, type SearchResult } from "./parser";
import { useReaderSettings }  from "./hooks/useReaderSettings";
import { useReaderBook }      from "./hooks/useReaderBook";
import { useReaderProgress }  from "./hooks/useReaderProgress";
import { useReaderSpeech }    from "./hooks/useReaderSpeech";
import { useBookmarks }       from "./hooks/useBookmarks";
import ParagraphRenderer      from "./components/ParagraphRenderer";
import FontPanel              from "./components/FontPanel";
import VoicePanel             from "./components/VoicePanel";
import BookmarksPanel         from "./components/BookmarksPanel";
import { collection, getDocs, limit, query, where } from "firebase/firestore";
import { db } from "@/lib/firebase";

const { height } = Dimensions.get("window");
const PARAGRAPH_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 20 };
type SwipeItem =
  | { kind: "page"; pageIndex: number }
  | { kind: "ad"; ad: any; id: string };
type ScrollItem =
  | { kind: "paragraph"; paragraph: Paragraph }
  | { kind: "ad"; ad: any; id: string };

function wrapTextAtRenderedWidth(text: string, width: number, fontSize: number, fontFamily?: string): string[] {
  if (!text || width <= 0 || typeof document === "undefined") return text ? [text] : [];
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return [text];
  const safeFamily = (fontFamily || "Arial").replace(/["\\]/g, "");
  context.font = `${fontSize}px "${safeFamily}"`;
  const tokens = text.match(/\S+\s*|\s+/g) || [text];
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    if (line && context.measureText(line + token).width > width) {
      lines.push(line);
      line = token;
    } else {
      line += token;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [text];
}

// Used only if the platform fails to report a hidden paragraph's native layout.
// Preserve every source character while estimating line breaks from the live
// font size and width so the Pages view can still open instead of hanging.
function wrapTextForFallback(text: string, width: number, fontSize: number): string[] {
  const maxChars = Math.max(12, Math.floor(width / Math.max(5, fontSize * 0.52)));
  const tokens = text.match(/\S+\s*|\s+/g) || [text];
  const lines: string[] = [];
  let line = "";
  for (const token of tokens) {
    if (line && line.length + token.length > maxChars) {
      lines.push(line);
      line = token;
    } else {
      line += token;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [text];
}

export default function ReaderScreen() {
  const { width: windowWidth } = useWindowDimensions();
  const { id, mode, sectionIndex, sectionTitle } = useLocalSearchParams();
  const router        = useRouter();
  const flatListRef   = useRef<FlatList>(null);
  const scrollRef     = useRef<FlatList<ScrollItem> | null>(null);
  const previousReadingMode = useRef<"scroll" | "swipe">("scroll");
  const currentParagraphAnchorRef = useRef<number | null>(null);
  const previousLayoutKeyRef = useRef<string>("");
  const previousReadingAdsRef = useRef<string>("");

  const bookId        = useMemo(() => (Array.isArray(id) ? id[0] : id) as string, [id]);
  const isOfflineMode = mode === "offline";

  // ── HOOKS ─────────────────────────────────────────────────────────
  const settings = useReaderSettings();

  const { book, paragraphs, loading, error, estimatedMinutes, recordView } =
    useReaderBook(bookId, isOfflineMode);

  const [swipeViewportHeight, setSwipeViewportHeight] = useState(0);
  const [measuredParagraphs, setMeasuredParagraphs] = useState<{
    layoutKey: string;
    heights: Record<number, number>;
    lines: Record<number, string[]>;
  }>({ layoutKey: "", heights: {}, lines: {} });
  const [measurementBatch, setMeasurementBatch] = useState({ layoutKey: "", nextIndex: 0 });
  const measurementStageRef = useRef({ layoutKey: "", heights: {} as Record<number, number>, lines: {} as Record<number, string[]> });
  const measurementTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeMeasurementKeyRef = useRef("");
  const [bottomH, setBottomH] = useState(180);
  const textWidth = Math.max(160, Math.min(windowWidth - settings.margins * 2, 680));
  const paragraphSignature = useMemo(
    () => {
      let hash = 2166136261;
      let length = 0;
      for (const paragraph of paragraphs) {
        const value = `${paragraph.index}:${paragraph.type}:${paragraph.text}`;
        length += value.length;
        for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
      }
      return `${hash >>> 0}:${length}`;
    },
    [paragraphs],
  );
  const measurementKey = [
    bookId, paragraphSignature, Math.round(textWidth),
    settings.fontSize, settings.lineSpacing, settings.alignment,
    settings.currentFont.family || "system", settings.paragraphGap,
  ].join("_");
  const layoutKey = `${measurementKey}_${Math.round(swipeViewportHeight)}`;
  const measurementIsCurrent = measuredParagraphs.layoutKey === measurementKey;
  const isRenderableText = useCallback((paragraph: Paragraph) =>
    (paragraph.type === "body" || paragraph.type === "dialogue") &&
    !/^!\[[^\]]*\]\(https:\/\/[^\s)]+\)$/i.test(paragraph.text), []);
  const isMeasured = useCallback((paragraph: Paragraph, heights: Record<number, number>, lines: Record<number, string[]>) =>
    paragraph.type === "blank" || (heights[paragraph.index] != null && (!isRenderableText(paragraph) || !!lines[paragraph.index]?.length)), [isRenderableText]);
  const completeMeasurements = measurementIsCurrent && paragraphs.length > 0 &&
    paragraphs.every((paragraph) => isMeasured(paragraph, measuredParagraphs.heights, measuredParagraphs.lines));
  const batchStart = measurementBatch.layoutKey === measurementKey ? measurementBatch.nextIndex : 0;
  const batchEnd = Math.min(paragraphs.length, batchStart + 48);
  const measurementBatchParagraphs = paragraphs.slice(batchStart, batchEnd);

  useEffect(() => {
    activeMeasurementKeyRef.current = measurementKey;
    if (measurementStageRef.current.layoutKey !== measurementKey) {
      measurementStageRef.current = { layoutKey: measurementKey, heights: {}, lines: {} };
    }
    return () => {
      if (measurementTimerRef.current) clearTimeout(measurementTimerRef.current);
      measurementTimerRef.current = null;
    };
  }, [measurementKey]);

  const stageMeasurement = useCallback((update: (stage: { heights: Record<number, number>; lines: Record<number, string[]> }) => void) => {
    const key = measurementKey;
    if (activeMeasurementKeyRef.current !== key) return;
    let stage = measurementStageRef.current;
    if (stage.layoutKey !== key) {
      stage = { layoutKey: key, heights: {}, lines: {} };
      measurementStageRef.current = stage;
    }
    update(stage);
    const currentBatch = paragraphs.slice(batchStart, batchEnd);
    if (!currentBatch.length || !currentBatch.every((paragraph) => isMeasured(paragraph, stage.heights, stage.lines))) return;
    if (measurementTimerRef.current) clearTimeout(measurementTimerRef.current);
    measurementTimerRef.current = setTimeout(() => {
      if (activeMeasurementKeyRef.current !== key || measurementStageRef.current.layoutKey !== key) return;
      const latest = measurementStageRef.current;
      setMeasuredParagraphs({ layoutKey: key, heights: { ...latest.heights }, lines: { ...latest.lines } });
      setMeasurementBatch({ layoutKey: key, nextIndex: batchEnd });
      measurementTimerRef.current = null;
    }, 24);
  }, [measurementKey, paragraphs, batchStart, batchEnd, isMeasured]);

  const onParagraphMeasured = useCallback((index: number, measuredHeight: number) => {
    if (!Number.isFinite(measuredHeight) || measuredHeight <= 0) return;
    stageMeasurement((stage) => {
      stage.heights[index] = measuredHeight;
      if (Platform.OS === "web" && !stage.lines[index]?.length) {
        const paragraph = paragraphs.find((item) => item.index === index);
        if (paragraph && isRenderableText(paragraph)) {
          stage.lines[index] = wrapTextAtRenderedWidth(paragraph.text, textWidth, settings.fontSize, settings.currentFont.family);
        }
      }
    });
  }, [stageMeasurement, paragraphs, isRenderableText, textWidth, settings.fontSize, settings.currentFont.family]);
  const onParagraphTextLayout = useCallback((index: number, event: any) => {
    const lines = (event?.nativeEvent?.lines || []).map((line: any) => String(line.text ?? ""));
    if (!lines.length) return;
    stageMeasurement((stage) => {
      const existing = stage.lines[index];
      if (!existing || existing.join("") !== lines.join("")) stage.lines[index] = lines;
    });
  }, [stageMeasurement]);
  const measuredPages = useMemo(() => {
    if (!completeMeasurements || swipeViewportHeight <= 0) return [];
    const pageFooterSpace = 48;
    const availableHeight = Math.max(
      120,
      swipeViewportHeight - 65 - bottomH - 24 - pageFooterSpace,
    );
    try {
      return buildMeasuredPages(
        paragraphs,
        measuredParagraphs.heights,
        availableHeight,
        measuredParagraphs.lines,
        settings.fontSize * settings.lineSpacing,
        settings.paragraphGap,
      );
    } catch (paginationError) {
      console.error("Measured reader pagination failed; using the fallback layout:", paginationError);
      return [];
    }
  }, [completeMeasurements, swipeViewportHeight, bottomH, paragraphs, measuredParagraphs.heights, measuredParagraphs.lines, settings.fontSize, settings.lineSpacing, settings.paragraphGap]);
  const estimatedPages = useMemo(() => {
    if (swipeViewportHeight <= 0 || !paragraphs.length) return [];
    const lineHeight = settings.fontSize * settings.lineSpacing;
    const heights: Record<number, number> = {};
    const lines: Record<number, string[]> = {};
    for (const paragraph of paragraphs) {
      const wrapped = wrapTextForFallback(paragraph.text, textWidth, settings.fontSize);
      if (paragraph.type === "body" || paragraph.type === "dialogue") lines[paragraph.index] = wrapped;
      const lineCount = Math.max(1, wrapped.length);
      const typeExtra = paragraph.type === "chapter" || paragraph.type === "section_heading" ? 58
        : paragraph.type === "sub_heading" ? 24
          : paragraph.type === "section_break" ? 32 : 0;
      heights[paragraph.index] = lineCount * lineHeight + settings.paragraphGap + typeExtra;
    }
    const availableHeight = Math.max(120, swipeViewportHeight - 65 - bottomH - 24 - 48);
    try {
      return buildMeasuredPages(paragraphs, heights, availableHeight, lines, lineHeight, settings.paragraphGap);
    } catch (paginationError) {
      console.error("Fallback reader pagination failed:", paginationError);
      return [];
    }
  }, [swipeViewportHeight, paragraphs, settings.fontSize, settings.lineSpacing, settings.paragraphGap, textWidth, bottomH]);

  // Use a usable page map immediately. Native measurement upgrades the layout
  // once it finishes, but it must never gate the reader's Pages control.
  const pages = useMemo(() => measuredPages.length ? measuredPages : estimatedPages,
    [measuredPages, estimatedPages]);
  const chapterMap = useMemo(() => buildChapterMap(pages), [pages]);
  const [findQuery, setFindQuery] = useState("");
  const [showFind, setShowFind] = useState(false);
  const [activeMatch, setActiveMatch] = useState<SearchResult | null>(null);
  const searchResults = useMemo(() => searchInPages(pages, findQuery).slice(0, 60), [pages, findQuery]);
  const [readingAds, setReadingAds] = useState<any[]>([]);
  useEffect(() => {
    if (isOfflineMode) return;
    let active = true;
    getDocs(query(
      collection(db, "ads"),
      where("isActive", "==", true),
      where("adType", "==", "feed"),
      limit(30),
    )).then((snapshot) => {
      if (active) setReadingAds(snapshot.docs.map((item) => ({ id: item.id, ...item.data() })));
    }).catch(() => {
      // Ads are optional: a missing network or denied read must never block reading.
      if (active) setReadingAds([]);
    });
    return () => { active = false; };
  }, [bookId, isOfflineMode]);

  const prog  = useReaderProgress(bookId, pages, paragraphs.length);
  const jumpToPage = prog.jumpToPage;
  const speech = useReaderSpeech(pages, prog.currentPage);
  const bm    = useBookmarks(bookId, prog.currentPage, pages);
  const initialSectionApplied = useRef(false);
  const requestedSectionTitle = Array.isArray(sectionTitle) ? sectionTitle[0] : sectionTitle;
  const requestedSectionIndex = Number(Array.isArray(sectionIndex) ? sectionIndex[0] : sectionIndex);
  const eligibleReadingAds = useMemo(
    () => readingAds.filter((ad) => ad.readingEnabled === true && ad.isActive === true),
    [readingAds],
  );
  const swipeItems = useMemo<SwipeItem[]>(() => {
    const items: SwipeItem[] = [];
    if (!eligibleReadingAds.length || chapterMap.length < 2) {
      return pages.map((_, pageIndex) => ({ kind: "page", pageIndex }));
    }
    const sectionEnds = new Map<number, number>();
    chapterMap.forEach((section, sectionIndex) => {
      const next = chapterMap[sectionIndex + 1];
      const endPage = next ? next.pageIndex - 1 : pages.length - 1;
      if (next) sectionEnds.set(endPage, sectionIndex + 1);
    });
    let adCounter = 0;
    for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
      items.push({ kind: "page", pageIndex });
      const completedSections = sectionEnds.get(pageIndex);
      if (completedSections == null) continue;
      const frequency = Math.max(1, Math.min(10, Number(eligibleReadingAds[adCounter % eligibleReadingAds.length]?.readingEverySections) || 3));
      if (completedSections % frequency === 0) {
        const ad = eligibleReadingAds[adCounter % eligibleReadingAds.length];
        items.push({ kind: "ad", ad, id: `${ad.id}-${completedSections}` });
        adCounter++;
      }
    }
    return items;
  }, [pages, chapterMap, eligibleReadingAds]);
  const swipeIndexForPage = useCallback((pageIndex: number) => {
    const index = swipeItems.findIndex((item) => item.kind === "page" && item.pageIndex === pageIndex);
    return Math.max(0, index);
  }, [swipeItems]);
  const scrollItems = useMemo<ScrollItem[]>(() => {
    const items: ScrollItem[] = [];
    const sectionHeadings = paragraphs.filter((paragraph) => paragraph.type === "chapter" || paragraph.type === "section_heading");
    if (eligibleReadingAds.length && sectionHeadings.length > 1) {
      let sectionsSeen = 0;
      let adCounter = 0;
      const headings = new Set(sectionHeadings.map((paragraph) => paragraph.index));
      for (const paragraph of paragraphs) {
        if (headings.has(paragraph.index)) {
          const frequency = Math.max(1, Math.min(10, Number(eligibleReadingAds[adCounter % eligibleReadingAds.length]?.readingEverySections) || 3));
          if (sectionsSeen > 0 && sectionsSeen % frequency === 0) {
            const ad = eligibleReadingAds[adCounter % eligibleReadingAds.length];
            items.push({ kind: "ad", ad, id: `${ad.id}-scroll-${sectionsSeen}` });
            adCounter++;
          }
          sectionsSeen++;
        }
        items.push({ kind: "paragraph", paragraph });
      }
      return items;
    }
    return paragraphs.map((paragraph) => ({ kind: "paragraph", paragraph }));
  }, [paragraphs, eligibleReadingAds]);
  const scrollIndexForParagraph = useCallback((paragraphIndex: number) => {
    const index = scrollItems.findIndex((item) => item.kind === "paragraph" && item.paragraph.index >= paragraphIndex);
    return index;
  }, [scrollItems]);
  const readingAdsSignature = eligibleReadingAds.map((ad) => `${ad.id}:${ad.readingEverySections || 3}`).join("|");

  // ── LOCAL STATE ───────────────────────────────────────────────────
  const [readingMode,    setReadingMode]    = useState<"scroll" | "swipe">("scroll");
  const [currentSwipeItemIndex, setCurrentSwipeItemIndex] = useState(0);
  useEffect(() => {
    if (!readingAdsSignature || previousReadingAdsRef.current === readingAdsSignature || !pages.length) {
      previousReadingAdsRef.current = readingAdsSignature;
      return;
    }
    previousReadingAdsRef.current = readingAdsSignature;
    if (readingMode === "swipe") {
      const index = swipeIndexForPage(prog.currentPage);
      requestAnimationFrame(() => {
        setCurrentSwipeItemIndex(index);
        flatListRef.current?.scrollToIndex({ index, animated: false });
      });
    } else {
      const anchor = currentParagraphAnchorRef.current;
      if (anchor != null) {
        const index = scrollIndexForParagraph(anchor);
        if (index >= 0) requestAnimationFrame(() => scrollRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false }));
      }
    }
  }, [readingAdsSignature, readingMode, pages.length, prog.currentPage, swipeIndexForPage, scrollIndexForParagraph]);
  const [showControls,   setShowControls]   = useState(true);
  const [showFontPanel,  setShowFontPanel]  = useState(false);
  const [showVoicePanel, setShowVoicePanel] = useState(false);
  const [showBookmarks,  setShowBookmarks]  = useState(false);
  const [showChapters,   setShowChapters]   = useState(false);
  const [dismissedResumeKey, setDismissedResumeKey] = useState<string | null>(null);
  const savedPositionKey = `${prog.savedPage ?? "none"}:${prog.savedParagraphIndex ?? "none"}`;
  const firstParagraphIndex = pages[0]?.[0]?.index ?? 0;
  const hasSavedPosition = (prog.savedPage !== null && prog.savedPage > 0) ||
    (prog.savedParagraphIndex !== null && prog.savedParagraphIndex > firstParagraphIndex);
  const showResumeBar = hasSavedPosition && dismissedResumeKey !== savedPositionKey;

  const [fadeAnim] = useState(() => new Animated.Value(1));
  const controlsVisible = useRef(true);
  const scrollMovedRef  = useRef(false);
  const lastTapRef      = useRef(0);
  const hasRecordedView = useRef(false);

  const onParagraphViewableItemsChanged = useCallback(({ viewableItems }: any) => {
    const firstVisible = viewableItems.find((item: any) => item.isViewable && item.item?.kind === "paragraph");
    if (firstVisible?.item?.paragraph?.index != null) currentParagraphAnchorRef.current = firstVisible.item.paragraph.index;
  }, []);

  const T = settings.theme;
  const accentText = T.isDark ? "#11091A" : "#FFFFFF";
  const sectionNavLabel = "CONTENTS";
  // ── RECORD VIEW ONCE LOADED ───────────────────────────────────────
  useEffect(() => {
    if (book && !hasRecordedView.current) {
      hasRecordedView.current = true;
      recordView();
    }
  }, [book, recordView]);

  // Hide the resume prompt after a short time; visibility is derived from saved position.
  useEffect(() => {
    if (!showResumeBar) return;
    const timer = setTimeout(() => setDismissedResumeKey(savedPositionKey), 6000);
    return () => clearTimeout(timer);
  }, [showResumeBar, savedPositionKey]);

  // ── KEEP THE SAME READING POSITION WHEN CHANGING MODES ────────────
  useEffect(() => {
    const previous = previousReadingMode.current;
    previousReadingMode.current = readingMode;
    if (previous === readingMode || pages.length === 0) return;
    const page = Math.max(0, Math.min(prog.currentPage, pages.length - 1));
    const timer = setTimeout(() => {
      if (readingMode === "swipe") {
        const index = swipeIndexForPage(page);
        setCurrentSwipeItemIndex(index);
        flatListRef.current?.scrollToIndex({ index, animated: false });
      } else {
        const anchor = pages[page]?.[0]?.index;
        const index = anchor == null ? -1 : scrollIndexForParagraph(anchor);
        if (index >= 0) scrollRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false });
      }
      jumpToPage(page);
    }, 150);
    return () => clearTimeout(timer);
  }, [readingMode, pages, paragraphs, prog.currentPage, jumpToPage, swipeIndexForPage, scrollIndexForParagraph]);

  // ── TOGGLE CONTROLS ───────────────────────────────────────────────
  const toggleControls = useCallback(() => {
    const next = !controlsVisible.current;
    controlsVisible.current = next;
    Animated.timing(fadeAnim, {
      toValue:  next ? 1 : 0,
      duration: 220,
      easing:   Easing.ease,
      useNativeDriver: true,
    }).start();
    setShowControls(next);
  }, [fadeAnim]);

  // ── NAVIGATE TO BOOKMARK ──────────────────────────────────────────
  const navigateToPage = useCallback((page: number) => {
    if (!pages.length) return;
    const target = Math.max(0, Math.min(page, pages.length - 1));
    if (readingMode === "swipe") {
      const index = swipeIndexForPage(target);
      setCurrentSwipeItemIndex(index);
      flatListRef.current?.scrollToIndex({ index, animated: true });
    } else {
      const anchor = pages[target]?.[0]?.index;
      const index = anchor == null ? -1 : scrollIndexForParagraph(anchor);
      if (index >= 0) scrollRef.current?.scrollToIndex({ index, viewPosition: 0, animated: true });
    }
    jumpToPage(target);
  }, [readingMode, pages, jumpToPage, swipeIndexForPage, scrollIndexForParagraph, setCurrentSwipeItemIndex]);

  const navigateToParagraph = useCallback((paragraphIndex: number) => {
    const foundPage = pages.findIndex((page) =>
      page.some((paragraph) => paragraph.index >= paragraphIndex),
    );
    const targetPage = Math.max(0, foundPage);
    if (readingMode === "scroll") {
      const index = scrollIndexForParagraph(paragraphIndex);
      if (index >= 0) scrollRef.current?.scrollToIndex({ index, viewPosition: 0, animated: true });
      jumpToPage(targetPage);
    } else {
      navigateToPage(targetPage);
    }
  }, [pages, readingMode, jumpToPage, navigateToPage, scrollIndexForParagraph]);

  const openSearchResult = useCallback((result: SearchResult) => {
    setActiveMatch(result);
    if (readingMode === "scroll") navigateToParagraph(result.paragraph.index);
    else navigateToPage(result.pageIndex);
    setShowFind(false);
    controlsVisible.current = true;
    fadeAnim.setValue(1);
    setShowControls(true);
  }, [readingMode, navigateToParagraph, navigateToPage, fadeAnim, setShowFind, setShowControls]);

  const handleScrollProgress = prog.handleScrollProgress;
  const handleReaderScroll = useCallback((event: any) => {
    const paragraphIndex = currentParagraphAnchorRef.current ?? undefined;
    if (paragraphIndex != null) currentParagraphAnchorRef.current = paragraphIndex;
    handleScrollProgress(event, paragraphIndex);
  }, [handleScrollProgress]);

  useEffect(() => {
    const previousKey = previousLayoutKeyRef.current;
    previousLayoutKeyRef.current = layoutKey;
    if (!previousKey || previousKey === layoutKey || readingMode !== "scroll") return;
    const anchor = currentParagraphAnchorRef.current;
    if (anchor == null) return;
    const timer = setTimeout(() => {
      const index = scrollIndexForParagraph(anchor);
      if (index >= 0) scrollRef.current?.scrollToIndex({ index, viewPosition: 0, animated: false });
    }, 180);
    return () => clearTimeout(timer);
  }, [layoutKey, readingMode, paragraphs, scrollIndexForParagraph]);

  const previousPagesRef = useRef<Paragraph[][]>([]);
  useEffect(() => {
    // Keep the last complete page map while new measurements are being taken.
    // This lets a font or screen-size change recover the same paragraph anchor.
    if (!pages.length) return;
    const previousPages = previousPagesRef.current;
    if (previousPages.length && pages.length) {
      const anchor = previousPages[Math.min(prog.currentPage, previousPages.length - 1)]?.[0]?.index;
      if (anchor != null) {
        const target = pages.findIndex((page) => page.some((paragraph) => paragraph.index >= anchor));
        if (target >= 0 && target !== prog.currentPage) {
          if (readingMode === "swipe") {
            const itemIndex = swipeIndexForPage(target);
            requestAnimationFrame(() => flatListRef.current?.scrollToIndex({ index: itemIndex, animated: false }));
          }
          jumpToPage(target);
        }
      }
    }
    previousPagesRef.current = pages;
  }, [pages, prog.currentPage, jumpToPage, readingMode, swipeIndexForPage]);

  // ── NAVIGATE TO CHAPTER ───────────────────────────────────────────
  const navigateToChapter = useCallback((pageIndex: number) => {
    navigateToPage(pageIndex);
    setShowChapters(false);
  }, [navigateToPage, setShowChapters]);

  useEffect(() => {
    if (!requestedSectionTitle || loading || !chapterMap.length || initialSectionApplied.current) return;
    const normalizedTitle = requestedSectionTitle.trim().toLocaleLowerCase();
    const target = chapterMap.find((chapter) => chapter.title.trim().toLocaleLowerCase() === normalizedTitle)
      || chapterMap[requestedSectionIndex];
    if (!target) return;
    initialSectionApplied.current = true;
    const timer = setTimeout(() => navigateToChapter(target.pageIndex), 0);
    return () => clearTimeout(timer);
  }, [requestedSectionTitle, requestedSectionIndex, loading, chapterMap, navigateToChapter]);

  // ── RENDER PARAGRAPH ──────────────────────────────────────────────
  const renderParagraph = useCallback((p: Paragraph, key: string, pageIndex?: number, onTextLayout?: (event: any) => void) => {
    const isSpeakingThis =
      speech.isSpeaking &&
      speech.speakingPage === (pageIndex ?? prog.currentPage);
    const isActiveMatch = !!activeMatch && activeMatch.paragraph.index === p.index &&
      (readingMode === "scroll" || activeMatch.pageIndex === pageIndex);

    return (
      <ParagraphRenderer
        key={key}
        paragraph={p}
        uniqueKey={key}
        theme={T}
        fontSize={settings.fontSize}
        lineSpacing={settings.lineSpacing}
        alignment={settings.alignment}
        fontFamily={settings.currentFont.family}
        paragraphGap={settings.paragraphGap}
        onTextLayout={onTextLayout}
        isHighlighted={isActiveMatch}
        matchRange={isActiveMatch
          ? { start: readingMode === "scroll" ? activeMatch!.sourceStart : activeMatch!.matchStart, end: readingMode === "scroll" ? activeMatch!.sourceStart + (activeMatch!.matchEnd - activeMatch!.matchStart) : activeMatch!.matchEnd }
          : null}
        isSpeaking={isSpeakingThis}
      />
    );
  }, [
    T, settings.fontSize, settings.lineSpacing,
    settings.alignment, settings.currentFont,
    settings.paragraphGap, speech.isSpeaking,
    speech.speakingPage, prog.currentPage, activeMatch, readingMode,
  ]);

  // ── RENDER SWIPE PAGE ─────────────────────────────────────────────
  const renderSwipePage = useCallback(({ item, index }: { item: SwipeItem; index: number }) => {
    if (item.kind === "ad") {
      const openAd = async () => {
        const url = String(item.ad.linkUrl || "").trim();
        if (!/^https?:\/\//i.test(url)) return;
        try { await Linking.openURL(url); } catch { /* External links are optional. */ }
      };
      return (
        <View style={[s.swipePage, { backgroundColor: T.bg, paddingHorizontal: settings.margins, paddingBottom: bottomH + 24, width: windowWidth, justifyContent: "center" }]}>
          <View style={{ width: "100%", maxWidth: 560, alignSelf: "center", backgroundColor: T.ui, borderColor: T.accent + "30", borderWidth: 1, borderRadius: 18, padding: 22 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 14 }}>
              <Ionicons name="megaphone-outline" size={14} color={T.accent} />
              <Text style={{ color: T.accent, fontSize: 11, fontWeight: "800", letterSpacing: 1.3 }}>SPONSORED</Text>
            </View>
            <Text style={{ color: T.text, fontSize: 22, fontWeight: "800", marginBottom: 9 }}>{String(item.ad.title || "Recommended")}</Text>
            {!!item.ad.body && <Text style={{ color: T.uiText, fontSize: 15, lineHeight: 23, marginBottom: 18 }}>{String(item.ad.body)}</Text>}
            {!!item.ad.linkUrl && (
              <TouchableOpacity onPress={openAd} style={{ alignSelf: "flex-start", borderRadius: 10, paddingHorizontal: 16, paddingVertical: 11, backgroundColor: T.accent }}>
                <Text style={{ color: accentText, fontWeight: "800" }}>Explore</Text>
              </TouchableOpacity>
            )}
          </View>
          <Text style={{ color: T.uiText, fontSize: 11, textAlign: "center", marginTop: 15 }}>This sponsored recommendation is separate from the book.</Text>
        </View>
      );
    }
    const pageIndex = item.pageIndex;
    const page = pages[pageIndex] || [];
    const isBookmarked   = bm.getBookmarkForPage(pageIndex);
    const bmColor        = isBookmarked?.color;

    return (
      <Pressable
        style={[s.swipePage, {
          backgroundColor: T.bg,
          paddingHorizontal: settings.margins,
          paddingBottom: bottomH + 24,
          width: windowWidth,
        }]}
        onPress={toggleControls}
      >
        {/* Chapter tag */}
        {(page[0]?.type === "chapter" || page[0]?.type === "section_heading") && (
          <View style={[s.pageChapterTag, { borderColor: T.accent + "40" }]}>
            <Text style={[s.pageChapterTagTxt, { color: T.accent }]}>
              NEW SECTION
            </Text>
          </View>
        )}

        {/* Bookmark indicator strip */}
        {isBookmarked && (
          <View style={[s.bookmarkStrip, { backgroundColor: bmColor || T.accent }]} />
        )}

        {/* Content */}
        <View style={{ flex: 1, width: "100%", maxWidth: 680, alignSelf: "center" }}>
          {page.map((p, i) => renderParagraph(p, `pg${pageIndex}-p${i}`, pageIndex))}
        </View>

        {/* Page number row */}
        <View style={[s.pageNumRow, { borderTopColor: T.accent + "15" }]}>
          <View style={[s.pageNumLine, { backgroundColor: T.accent + "20" }]} />
          <TouchableOpacity onPress={() => bm.toggleBookmark()}>
            <Ionicons
              name={isBookmarked ? "bookmark" : "bookmark-outline"}
              size={14}
              color={isBookmarked ? (bmColor || T.accent) : T.accent + "60"}
            />
          </TouchableOpacity>
          <Text style={[s.pageNumTxt, { color: T.accent + "90" }]}>
            {pageIndex + 1} / {pages.length}
          </Text>
          <View style={[s.pageNumLine, { backgroundColor: T.accent + "20" }]} />
        </View>
      </Pressable>
    );
  }, [
    T, settings.margins, pages, bottomH, windowWidth, accentText,
    renderParagraph, toggleControls, bm,
  ]);

  // ── LOADING STATE ─────────────────────────────────────────────────
  if (loading) {
    return (
      <View style={[s.loadingScreen, { backgroundColor: T.bg }]}>
        <ActivityIndicator size="large" color={T.accent} />
        <Text style={[s.loadingText, { color: T.accent }]}>
          LOADING MANUSCRIPT...
        </Text>
      </View>
    );
  }

  // ── ERROR STATE ───────────────────────────────────────────────────
  if (error || !book) {
    return (
      <View style={[s.loadingScreen, { backgroundColor: T.bg }]}>
        <MaterialCommunityIcons
          name="book-remove-outline"
          size={48}
          color={T.uiText}
        />
        <Text style={[s.errorText, { color: T.text }]}>
          {error || "Book not found"}
        </Text>
        <TouchableOpacity
          style={[s.errorBtn, { backgroundColor: T.accent }]}
          onPress={() => safeBack(router)}
        >
          <Text style={[s.errorBtnTxt, { color: accentText }]}>GO BACK</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── MAIN RENDER ───────────────────────────────────────────────────
  return (
    <View style={[s.container, { backgroundColor: T.bg }]}>
      <StatusBar
        hidden={!showControls}
        barStyle={T.statusBar}
      />

      {/* ── TOP BAR ── */}
      <Animated.View
        style={[s.topBar, { backgroundColor: T.ui, opacity: fadeAnim }]}
        pointerEvents={showControls ? "auto" : "none"}
      >
        <TouchableOpacity onPress={() => safeBack(router, "/(tabs)/library")} style={s.iconBtn} accessibilityLabel="Back to library">
          <Ionicons name="chevron-back" size={26} color={T.accent} />
        </TouchableOpacity>

        <View style={s.topCenter}>
          <Text style={[s.bookTitle, { color: T.text }]} numberOfLines={1}>
            {book.title}
          </Text>
          {estimatedMinutes > 0 && (
            <Text style={[s.bookSubtitle, { color: T.uiText }]}>
              ~{estimatedMinutes} min read
            </Text>
          )}
        </View>

        <View style={s.topRight}>
          <TouchableOpacity
            style={s.iconBtn}
            onPress={() => bm.toggleBookmark()}
          >
            <Ionicons
              name={bm.isCurrentPageBookmarked ? "bookmark" : "bookmark-outline"}
              size={22}
              color={bm.isCurrentPageBookmarked
                ? (bm.currentBookmarkColor || T.accent)
                : T.uiText}
            />
          </TouchableOpacity>
          <TouchableOpacity
            style={s.iconBtn}
            accessibilityRole="button"
            accessibilityLabel="Find in book"
            onPress={() => setShowFind(true)}
          >
            <Ionicons name="search" size={22} color={T.accent} />
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* ── PROGRESS BAR ── */}
      <View style={[s.progressTrack, { top: showControls ? 95 : 0 }]}>
        <Animated.View style={[s.progressFill, {
          width: `${prog.progress}%`,
          backgroundColor: T.accent,
        }]} />
      </View>

      {/* ── RESUME BAR ── */}
      {showResumeBar && prog.savedPage !== null && (
        <Animated.View
          style={[s.resumeBar, {
            backgroundColor: T.ui2,
            top: showControls ? 100 : 6,
          }]}
        >
          <Ionicons name="time-outline" size={14} color={T.accent} />
          <Text style={[s.resumeBarTxt, { color: T.text }]}>
            Continue from page {prog.savedPage + 1}?
          </Text>
          <TouchableOpacity
            style={[s.resumeBtn, { backgroundColor: T.accent }]}
            onPress={() => {
              const savedAnchor = prog.savedParagraphIndex ?? pages[prog.savedPage!]?.[0]?.index;
              if (savedAnchor != null) navigateToParagraph(savedAnchor);
              else navigateToPage(prog.savedPage!);
              setDismissedResumeKey(savedPositionKey);
            }}
          >
            <Text style={[s.resumeBtnTxt, { color: accentText }]}>RESUME</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setDismissedResumeKey(savedPositionKey)}>
            <Ionicons name="close" size={16} color={T.uiText} />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* ── CONTENT ── */}
      {readingMode === "scroll" ? (
        <FlatList
          ref={scrollRef}
          data={scrollItems}
          keyExtractor={(item) => item.kind === "paragraph" ? `paragraph-${item.paragraph.index}` : `sponsored-${item.id}`}
          renderItem={({ item, index }) => item.kind === "paragraph" ? (
            <View>{renderParagraph(item.paragraph, `scroll-paragraph-${item.paragraph.index}-${index}`)}</View>
          ) : (
            <View style={{ marginHorizontal: 2, marginVertical: 20, padding: 18, borderRadius: 16, borderWidth: 1, borderColor: T.accent + "30", backgroundColor: T.ui }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7, marginBottom: 10 }}>
                <Ionicons name="megaphone-outline" size={13} color={T.accent} />
                <Text style={{ color: T.accent, fontSize: 10, fontWeight: "800", letterSpacing: 1.2 }}>SPONSORED</Text>
              </View>
              <Text style={{ color: T.text, fontSize: 18, fontWeight: "800", marginBottom: 7 }}>{String(item.ad.title || "Recommended")}</Text>
              {!!item.ad.body && <Text style={{ color: T.uiText, fontSize: 14, lineHeight: 21, marginBottom: 12 }}>{String(item.ad.body)}</Text>}
              {!!item.ad.linkUrl && /^https?:\/\//i.test(String(item.ad.linkUrl)) && (
                <TouchableOpacity onPress={() => Linking.openURL(String(item.ad.linkUrl)).catch(() => {})} style={{ alignSelf: "flex-start", backgroundColor: T.accent, borderRadius: 9, paddingHorizontal: 14, paddingVertical: 9 }}>
                  <Text style={{ color: accentText, fontWeight: "800" }}>Explore</Text>
                </TouchableOpacity>
              )}
              <Text style={{ color: T.uiText, fontSize: 10, marginTop: 12 }}>Separate from the book</Text>
            </View>
          )}
          style={{ flex: 1 }}
          onLayout={(event) => setSwipeViewportHeight(Math.max(0, event.nativeEvent.layout.height - 50))}
          contentContainerStyle={[s.scrollContent, {
            paddingTop:        110,
            paddingBottom:     bottomH + 80,
            paddingHorizontal: settings.margins,
          }]}
          onScroll={handleReaderScroll}
          onViewableItemsChanged={onParagraphViewableItemsChanged}
          viewabilityConfig={PARAGRAPH_VIEWABILITY_CONFIG}
          scrollEventThrottle={32}
          showsVerticalScrollIndicator={false}
          initialNumToRender={8}
          maxToRenderPerBatch={8}
          windowSize={7}
          removeClippedSubviews={Platform.OS === "android"}
          onScrollBeginDrag={() => { scrollMovedRef.current = true; }}
          onScrollEndDrag={() => {
            setTimeout(() => { scrollMovedRef.current = false; }, 150);
          }}
          onTouchEnd={() => {
            if (scrollMovedRef.current) return;
            const now = Date.now();
            if (now - lastTapRef.current < 300) return;
            lastTapRef.current = now;
            toggleControls();
          }}
          onScrollToIndexFailed={(info) => {
            const offset = Math.max(0, info.averageItemLength * info.index);
            scrollRef.current?.scrollToOffset({ offset, animated: false });
            setTimeout(() => scrollRef.current?.scrollToIndex({ index: Math.min(info.index, scrollItems.length - 1), viewPosition: 0, animated: false }), 150);
          }}
        />

      ) : (
        <FlatList
          ref={flatListRef}
          data={swipeItems}
          renderItem={renderSwipePage}
          keyExtractor={(item) => item.kind === "page" ? `page-${item.pageIndex}` : `sponsored-${item.id}`}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          // Keep this callback attached when the shared FlatList switches
          // between scroll and page layouts. VirtualizedList rejects changing
          // onViewableItemsChanged after it mounts.
          onViewableItemsChanged={onParagraphViewableItemsChanged}
          viewabilityConfig={PARAGRAPH_VIEWABILITY_CONFIG}
          onMomentumScrollEnd={(e) => {
            const index = Math.round(e.nativeEvent.contentOffset.x / windowWidth);
            setCurrentSwipeItemIndex(index);
            const item = swipeItems[index];
            if (item?.kind === "page") prog.handlePageChange(item.pageIndex);
          }}
          getItemLayout={(_, index) => ({
            length: windowWidth, offset: windowWidth * index, index,
          })}
          style={{ flex: 1, marginTop: 50 }}
          onLayout={(event) => setSwipeViewportHeight(event.nativeEvent.layout.height)}
          decelerationRate="fast"
          snapToInterval={windowWidth}
          snapToAlignment="start"
          onScrollToIndexFailed={(info) => {
            setTimeout(() => {
              flatListRef.current?.scrollToIndex({
                index:    Math.min(info.index, swipeItems.length - 1),
                animated: false,
              });
            }, 500);
          }}
          windowSize={5}
          maxToRenderPerBatch={3}
          initialNumToRender={2}
        />
      )}

      {/* Measure the same paragraph renderer at the live reading width. These
          measurements affect layout only; stored manuscript text is untouched. */}
      {paragraphs.length > 0 && textWidth > 0 && (
        <View
          pointerEvents="none"
          style={{ position: "absolute", top: 0, left: 0, width: textWidth, opacity: 0, zIndex: -1 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {/* Layout callbacks read refs after native layout; this render only maps the current batch. */}
          {/* eslint-disable-next-line react-hooks/refs */}
          {measurementBatchParagraphs.map((paragraph) => (
            <View
              key={`measure-${layoutKey}-${paragraph.index}`}
              collapsable={false}
              onLayout={(event) => onParagraphMeasured(paragraph.index, event.nativeEvent.layout.height)}
            >
              {renderParagraph(
                paragraph,
                `measure-p${paragraph.index}`,
                undefined,
                (event) => onParagraphTextLayout(paragraph.index, event),
              )}
            </View>
          ))}
        </View>
      )}

      {/* ── BOTTOM PANEL ── */}
      <Animated.View
        style={[s.bottomPanel, { backgroundColor: T.ui, opacity: fadeAnim }]}
        pointerEvents={showControls ? "auto" : "none"}
        onLayout={(e) => setBottomH(e.nativeEvent.layout.height)}
      >
        {/* Progress info row */}
        <View style={s.progressInfoRow}>
          <Text style={[s.progressTxt, { color: T.uiText }]}>
            {Math.round(prog.progress)}% complete
          </Text>
          {readingMode === "swipe" && (
            <Text style={[s.progressTxt, { color: T.uiText }]}>
              Page {prog.currentPage + 1} of {pages.length}
            </Text>
          )}
          {prog.readingStats && (
            <Text style={[s.progressTxt, { color: T.uiText }]}>
              {formatReadingTime(prog.readingStats.totalTimeRead)} read
            </Text>
          )}
        </View>

        <View style={s.pageNavRow}>
          <TouchableOpacity
            style={[s.pageNavButton, { backgroundColor: T.bg }]}
            disabled={readingMode === "swipe" ? currentSwipeItemIndex <= 0 : prog.currentPage <= 0}
            onPress={() => readingMode === "swipe"
              ? (() => { const index = Math.max(0, currentSwipeItemIndex - 1); setCurrentSwipeItemIndex(index); flatListRef.current?.scrollToIndex({ index, animated: true }); const item = swipeItems[index]; if (item?.kind === "page") prog.handlePageChange(item.pageIndex); })()
              : navigateToPage(prog.currentPage - 1)}
            accessibilityLabel="Previous page"
          >
            <Ionicons name="chevron-back" size={18} color={(readingMode === "swipe" ? currentSwipeItemIndex <= 0 : prog.currentPage <= 0) ? T.uiText + "70" : T.accent} />
            <Text style={[s.pageNavText, { color: (readingMode === "swipe" ? currentSwipeItemIndex <= 0 : prog.currentPage <= 0) ? T.uiText : T.text }]}>Previous</Text>
          </TouchableOpacity>
          <Text style={[s.pagePositionText, { color: T.uiText }]}>
            {pages.length ? `${prog.currentPage + 1} / ${pages.length}` : `${Math.round(prog.progress)}%`}
          </Text>
          <TouchableOpacity
            style={[s.pageNavButton, { backgroundColor: T.bg }]}
            disabled={!pages.length || (readingMode === "swipe" ? currentSwipeItemIndex >= swipeItems.length - 1 : prog.currentPage >= pages.length - 1)}
            onPress={() => readingMode === "swipe"
              ? (() => { const index = Math.min(swipeItems.length - 1, currentSwipeItemIndex + 1); setCurrentSwipeItemIndex(index); flatListRef.current?.scrollToIndex({ index, animated: true }); const item = swipeItems[index]; if (item?.kind === "page") prog.handlePageChange(item.pageIndex); })()
              : navigateToPage(prog.currentPage + 1)}
            accessibilityLabel="Next page"
          >
            <Text style={[s.pageNavText, { color: !pages.length || (readingMode === "swipe" ? currentSwipeItemIndex >= swipeItems.length - 1 : prog.currentPage >= pages.length - 1) ? T.uiText : T.text }]}>Next</Text>
            <Ionicons name="chevron-forward" size={18} color={!pages.length || (readingMode === "swipe" ? currentSwipeItemIndex >= swipeItems.length - 1 : prog.currentPage >= pages.length - 1) ? T.uiText + "70" : T.accent} />
          </TouchableOpacity>
        </View>

        <View style={s.readerActions}>
          <TouchableOpacity style={s.readerAction} onPress={() => setShowFind(true)} accessibilityLabel="Find in book">
            <Ionicons name="search" size={18} color={T.accent} /><Text style={[s.readerActionText, { color: T.uiText }]}>Find</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.readerAction} onPress={() => setShowChapters(true)} accessibilityLabel="Open contents">
            <MaterialCommunityIcons name="format-list-bulleted" size={18} color={T.accent} /><Text style={[s.readerActionText, { color: T.uiText }]}>Contents</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.readerAction} onPress={() => setShowFontPanel(true)} accessibilityLabel="Reading appearance">
            <MaterialCommunityIcons name="format-font" size={18} color={T.accent} /><Text style={[s.readerActionText, { color: T.uiText }]}>Aa</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.readerAction} onPress={() => setShowBookmarks(true)} accessibilityLabel="Saved places">
            <Ionicons name="bookmarks-outline" size={18} color={T.accent} /><Text style={[s.readerActionText, { color: T.uiText }]}>Saved</Text>
          </TouchableOpacity>
          <TouchableOpacity style={s.readerAction} onPress={() => { speech.setShowVoicePanel(true); setShowVoicePanel(true); }} accessibilityLabel="Listen to book">
            <FontAwesome5 name={speech.isSpeaking ? "stop-circle" : "headphones-alt"} size={16} color={speech.isSpeaking ? "#EF4444" : T.accent} /><Text style={[s.readerActionText, { color: speech.isSpeaking ? "#EF4444" : T.uiText }]}>{speech.isSpeaking ? "Stop" : "Listen"}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={s.readerAction}
            onPress={() => setReadingMode(readingMode === "scroll" ? "swipe" : "scroll")}
            accessibilityLabel={readingMode === "scroll" ? "Switch to page view" : "Switch to scroll view"}
          >
            <MaterialCommunityIcons name={readingMode === "scroll" ? "book-open-page-variant" : "format-align-left"} size={18} color={T.accent} /><Text style={[s.readerActionText, { color: T.uiText }]}>{readingMode === "scroll" ? "Pages" : "Scroll"}</Text>
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* ── CHAPTERS PANEL ── */}
      {showChapters && (
        <Pressable
          style={s.chaptersOverlay}
          onPress={() => setShowChapters(false)}
        >
          <Pressable style={[s.chaptersSheet, { backgroundColor: T.ui }]}>
            <View style={s.handle} />
            <View style={s.chaptersHeader}>
              <Text style={[s.chaptersTitle, { color: T.accent }]}>{sectionNavLabel}</Text>
              <Text style={[s.chaptersCount, { color: T.uiText }]}>
                {chapterMap.length} {chapterMap.length === 1 ? "section" : "sections"}
              </Text>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {chapterMap.length === 0 ? (
                <View style={s.chaptersEmpty}>
                  <Text style={[s.chaptersEmptyTxt, { color: T.uiText }]}>
                    No sections detected in this book.
                  </Text>
                </View>
              ) : (
                chapterMap.map((ch, i) => {
                  const isCurrent = prog.currentPage >= ch.pageIndex &&
                    (i === chapterMap.length - 1 || prog.currentPage < chapterMap[i + 1].pageIndex);
                  return (
                    <TouchableOpacity
                      key={i}
                      style={[s.chapterRow, {
                        backgroundColor: isCurrent ? T.accent + "15" : "transparent",
                        borderColor:     isCurrent ? T.accent + "40" : T.accent + "10",
                      }]}
                      onPress={() => navigateToChapter(ch.pageIndex)}
                    >
                      <View style={[s.chapterNum, {
                        backgroundColor: isCurrent ? T.accent : T.bg,
                      }]}>
                        <Text style={[s.chapterNumTxt, {
                          color: isCurrent ? accentText : T.uiText,
                        }]}>
                          {i + 1}
                        </Text>
                      </View>
                      <Text
                        style={[s.chapterRowTxt, {
                          color:      isCurrent ? T.accent : T.text,
                          fontWeight: isCurrent ? "900" : "600",
                        }]}
                        numberOfLines={2}
                      >
                        {ch.title}
                      </Text>
                      <Text style={[s.chapterPage, { color: T.uiText }]}>
                        p.{ch.pageIndex + 1}
                      </Text>
                    </TouchableOpacity>
                  );
                })
              )}
              <View style={{ height: 40 }} />
            </ScrollView>
          </Pressable>
        </Pressable>
      )}

      <Modal visible={showFind} animationType="slide" onRequestClose={() => setShowFind(false)} statusBarTranslucent>
        <View style={[s.findOverlay, { backgroundColor: T.bg }]}>
          <View style={[s.findHeader, { backgroundColor: T.ui, borderBottomColor: T.accent + "20" }]}>
            <TouchableOpacity onPress={() => setShowFind(false)} style={s.findClose} accessibilityLabel="Close book search">
              <Ionicons name="chevron-back" size={23} color={T.accent} />
            </TouchableOpacity>
            <View style={[s.findInputWrap, { backgroundColor: T.bg, borderColor: T.accent + "35" }]}>
              <Ionicons name="search" size={18} color={T.uiText} />
              <TextInput
                value={findQuery}
                onChangeText={setFindQuery}
                placeholder="Find in this book"
                placeholderTextColor={T.uiText}
                style={[s.findInput, { color: T.text }]}
                autoFocus
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                accessibilityLabel="Search words or phrases in this book"
              />
              {findQuery.length > 0 && <TouchableOpacity onPress={() => setFindQuery("")} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={T.uiText} /></TouchableOpacity>}
            </View>
          </View>
          <Text style={[s.findCount, { color: T.uiText }]}>
            {findQuery.trim() ? `${searchResults.length}${searchResults.length === 60 ? "+" : ""} ${searchResults.length === 1 ? "match" : "matches"}` : "Search for a word, phrase or sentence"}
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.findResults}>
            {findQuery.trim() && searchResults.length === 0 ? (
              <View style={s.findEmpty}>
                <Ionicons name="search-outline" size={30} color={T.uiText} />
                <Text style={[s.findEmptyTitle, { color: T.text }]}>No matches found</Text>
                <Text style={[s.findEmptyBody, { color: T.uiText }]}>Try another word or phrase from this book.</Text>
              </View>
            ) : searchResults.map((result, index) => {
              const section = [...chapterMap].reverse().find((entry) => entry.pageIndex <= result.pageIndex)?.title;
              return (
                <TouchableOpacity
                  key={`${result.pageIndex}-${result.paraIndex}-${result.matchStart}-${index}`}
                  onPress={() => openSearchResult(result)}
                  style={[s.findResult, { backgroundColor: T.ui, borderBottomColor: T.accent + "15" }]}
                  accessibilityRole="button"
                >
                  <View style={s.findResultMeta}>
                    <Text style={[s.findResultLocation, { color: T.accent }]} numberOfLines={1}>{section || "Beginning"}</Text>
                    <Text style={[s.findResultPage, { color: T.uiText }]}>Page {result.pageIndex + 1}</Text>
                  </View>
                  <Text style={[s.findSnippet, { color: T.text }]} numberOfLines={3}>{result.snippet}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </Modal>

      {/* ── MODALS ── */}
      <FontPanel
        visible={showFontPanel}
        onClose={() => setShowFontPanel(false)}
        theme={T}
        setTheme={settings.setTheme}
        fontSize={settings.fontSize}
        lineSpacing={settings.lineSpacing}
        alignment={settings.alignment}
        fontKey={settings.fontKey}
        currentFont={settings.currentFont}
        margins={settings.margins}
        paragraphGap={settings.paragraphGap}
        setFontSize={settings.setFontSize}
        setLineSpacing={settings.setLineSpacing}
        setAlignment={settings.setAlignment}
        setFontKey={settings.setFontKey}
        setMargins={settings.setMargins}
        setParagraphGap={settings.setParagraphGap}
        resetToDefaults={settings.resetToDefaults}
        increaseFontSize={settings.increaseFontSize}
        decreaseFontSize={settings.decreaseFontSize}
      />

      <VoicePanel
        visible={showVoicePanel}
        onClose={() => setShowVoicePanel(false)}
        theme={T}
        isSpeaking={speech.isSpeaking}
        speakingPage={speech.speakingPage}
        speechRate={speech.speechRate}
        speechPitch={speech.speechPitch}
        selectedVoice={speech.selectedVoice}
        availableVoices={speech.availableVoices}
        totalPages={pages.length}
        currentPage={prog.currentPage}
        toggleSpeech={speech.toggleSpeech}
        stopSpeech={speech.stopSpeech}
        setSpeechRate={speech.setSpeechRate}
        setSpeechPitch={speech.setSpeechPitch}
        setSelectedVoice={speech.setSelectedVoice}
        previewVoice={speech.previewVoice}
      />

      <BookmarksPanel
        visible={showBookmarks}
        onClose={() => setShowBookmarks(false)}
        theme={T}
        bookmarks={bm.bookmarks}
        currentPage={prog.currentPage}
        totalPages={pages.length}
        onNavigate={navigateToPage}
        onDelete={bm.deleteBookmark}
        onClearAll={bm.clearAllBookmarks}
        onColorChange={bm.updateBookmarkColor}
      />
    </View>
  );
}

// Keep a reader-only boundary so a page-layout failure does not collapse into
// the app-wide generic error screen. The message is needed to diagnose native
// phone failures that do not appear in the browser console.
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={[s.loadingScreen, { backgroundColor: "#0B0812", padding: 24 }]}>
      <MaterialCommunityIcons name="book-alert-outline" size={42} color="#F4C400" />
      <Text style={[s.errorText, { color: "#FFFFFF", textAlign: "center", marginTop: 18 }]}>
        Pages could not open
      </Text>
      <Text style={{ color: "#C6BDD2", textAlign: "center", marginTop: 10, lineHeight: 21 }}>
        {error.message || "The reader hit an unexpected error."}
      </Text>
      <TouchableOpacity
        style={[s.errorBtn, { backgroundColor: "#F4C400", marginTop: 22 }]}
        onPress={() => { void retry(); }}
      >
        <Text style={[s.errorBtnTxt, { color: "#1A1324" }]}>TRY AGAIN</Text>
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  container:        { flex: 1 },
  formattingOverlay:{ position: "absolute", top: 95, right: 0, bottom: 180, left: 0, alignItems: "center", justifyContent: "center", zIndex: 2 },
  loadingScreen:    { flex: 1, justifyContent: "center", alignItems: "center", gap: 16 },
  loadingText:      { fontWeight: "900", letterSpacing: 3, fontSize: 10 },
  errorText:        { fontSize: 16, fontWeight: "700", textAlign: "center", marginTop: 16, paddingHorizontal: 32 },
  errorBtn:         { marginTop: 20, paddingHorizontal: 28, paddingVertical: 12, borderRadius: 14 },
  errorBtnTxt:      { color: "#000", fontWeight: "900", fontSize: 13, letterSpacing: 2 },

  // Top bar
  topBar:           { position: "absolute", top: 0, left: 0, right: 0, height: 95, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, zIndex: 100 },
  iconBtn:          { width: 38, height: 38, justifyContent: "center", alignItems: "center" },
  topCenter:        { flex: 1, alignItems: "center" },
  topRight:         { flexDirection: "row", alignItems: "center" },
  bookTitle:        { fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 2, textAlign: "center" },
  bookSubtitle:     { fontSize: 9, marginTop: 2, letterSpacing: 1 },

  // Progress
  progressTrack:    { position: "absolute", left: 0, right: 0, height: 2, backgroundColor: "rgba(255,255,255,0.04)", zIndex: 99 },
  progressFill:     { height: "100%" },

  // Resume bar
  resumeBar:        { position: "absolute", left: 16, right: 16, flexDirection: "row", alignItems: "center", gap: 8, padding: 12, borderRadius: 14, zIndex: 200 },
  resumeBarTxt:     { flex: 1, fontSize: 12, fontWeight: "600" },
  resumeBtn:        { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  resumeBtnTxt:     { color: "#000", fontWeight: "900", fontSize: 10, letterSpacing: 1 },

  // Scroll content
  scrollContent:    { width: "100%", maxWidth: 680, alignSelf: "center" },
  bookHeader:       { alignItems: "center", paddingTop: 20, paddingBottom: 32 },
  heroCover:        { width: 150, height: 220, borderRadius: 16, marginBottom: 20, borderWidth: 1, borderColor: "rgba(79,70,229,0.20)" },
  placeholderCover: { width: 150, height: 220, borderRadius: 16, marginBottom: 20, justifyContent: "center", alignItems: "center" },
  heroTitle:        { fontSize: 24, fontWeight: "900", textAlign: "center", marginBottom: 6 },
  heroAuthor:       { fontSize: 12, letterSpacing: 3, textAlign: "center", marginBottom: 10 },
  genreTag:         { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20, borderWidth: 1, marginBottom: 8 },
  genreTagTxt:      { fontSize: 9, fontWeight: "900", letterSpacing: 2 },
  estimateText:     { fontSize: 11, marginTop: 4, marginBottom: 16 },
  openingLine:      { width: 50, height: 1, marginTop: 8, borderRadius: 1 },

  // Swipe page
  swipePage:        { flexDirection: "column", paddingTop: 65 },
  pageChapterTag:   { alignSelf: "center", marginBottom: 16, paddingHorizontal: 14, paddingVertical: 5, borderWidth: 1, borderRadius: 20 },
  pageChapterTagTxt:{ fontSize: 9, fontWeight: "900", letterSpacing: 3 },
  bookmarkStrip:    { position: "absolute", top: 0, right: 30, width: 4, height: 36, borderBottomLeftRadius: 4, borderBottomRightRadius: 4 },
  pageNumRow:       { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12, borderTopWidth: 1, marginTop: 8 },
  pageNumLine:      { flex: 1, height: 1 },
  pageNumTxt:       { fontSize: 10, fontWeight: "700", letterSpacing: 1 },

  // Bottom panel
  bottomPanel:      { position: "absolute", bottom: 0, left: 0, right: 0, paddingBottom: Platform.OS === "ios" ? 25 : 12, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 14, paddingTop: 9, zIndex: 100 },
  progressInfoRow:  { flexDirection: "row", justifyContent: "space-between", marginBottom: 7 },
  progressTxt:      { fontSize: 10, fontWeight: "600" },
  pageNavRow:       { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 8 },
  pageNavButton:    { minWidth: 100, height: 34, borderRadius: 12, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 4, paddingHorizontal: 8 },
  pageNavText:      { fontSize: 12, fontWeight: "600" },
  pagePositionText: { fontSize: 11, fontVariant: ["tabular-nums"], fontWeight: "700" },
  readerActions:    { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingTop: 4 },
  readerAction:     { minWidth: 42, flex: 1, alignItems: "center", justifyContent: "center", gap: 3, paddingVertical: 3 },
  readerActionText: { fontSize: 9, fontWeight: "600" },
  navTabs:          { flexDirection: "row", justifyContent: "space-between", marginBottom: 12 },
  tabItem:          { alignItems: "center", flex: 1, position: "relative" },
  tabLabel:         { fontSize: 7, fontWeight: "900", marginTop: 4, letterSpacing: 0.5 },
  tabBadge:         { position: "absolute", top: -4, right: 4, width: 14, height: 14, borderRadius: 7, justifyContent: "center", alignItems: "center" },
  tabBadgeTxt:      { color: "#000", fontSize: 7, fontWeight: "900" },
  controlRow:       { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 8 },
  sizeBtn:          { width: 40, height: 40, justifyContent: "center", alignItems: "center", borderRadius: 10 },
  alignRow:         { flexDirection: "row", gap: 4, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 14, flex: 1, justifyContent: "space-around" },
  alignBtn:         { padding: 4 },
  footerRow:        { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  themeDot:         { width: 26, height: 26, borderRadius: 13, marginRight: 8 },
  weaveBtn:         { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 16 },
  weaveBtnTxt:      { color: "#000", fontWeight: "900", fontSize: 10, letterSpacing: 1.5 },

  // Chapters panel
  chaptersOverlay:  { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.6)", zIndex: 200, justifyContent: "flex-end" },
  chaptersSheet:    { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: Platform.OS === "ios" ? 44 : 28, maxHeight: height * 0.75 },
  chaptersHeader:   { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginBottom: 16 },
  chaptersTitle:    { fontSize: 13, fontWeight: "900", letterSpacing: 3 },
  chaptersCount:    { fontSize: 11, fontWeight: "600" },
  chaptersEmpty:    { paddingVertical: 32, alignItems: "center" },
  chaptersEmptyTxt: { fontSize: 13 },
  chapterRow:       { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 14, marginBottom: 8, borderWidth: 1 },
  chapterNum:       { width: 32, height: 32, borderRadius: 10, justifyContent: "center", alignItems: "center", flexShrink: 0 },
  chapterNumTxt:    { fontSize: 12, fontWeight: "900" },
  chapterRowTxt:    { flex: 1, fontSize: 14, lineHeight: 20 },
  chapterPage:      { fontSize: 10 },
  findOverlay:      { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, paddingTop: Platform.OS === "ios" ? 50 : 16 },
  findHeader:       { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingBottom: 12, borderBottomWidth: 1 },
  findClose:        { width: 36, height: 42, alignItems: "center", justifyContent: "center" },
  findInputWrap:    { height: 42, flex: 1, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 8 },
  findInput:        { flex: 1, paddingVertical: 0, fontSize: 15 },
  findCount:        { paddingHorizontal: 18, paddingVertical: 12, fontSize: 12 },
  findResults:      { paddingHorizontal: 14, paddingBottom: 24 },
  findResult:       { padding: 14, borderBottomWidth: 1, gap: 7 },
  findResultMeta:   { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 10 },
  findResultLocation:{ flex: 1, fontSize: 12, fontWeight: "700" },
  findResultPage:   { fontSize: 11 },
  findSnippet:      { fontSize: 14, lineHeight: 21 },
  findEmpty:        { paddingTop: 80, alignItems: "center", gap: 10 },
  findEmptyTitle:   { fontSize: 16, fontWeight: "700" },
  findEmptyBody:    { fontSize: 13, textAlign: "center", paddingHorizontal: 30 },
  handle:           { width: 44, height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.2)", alignSelf: "center", marginBottom: 20 },
});
