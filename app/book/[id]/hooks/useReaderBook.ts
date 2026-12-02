import { useState, useEffect, useRef, useCallback } from "react";
import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { db, auth } from "@/lib/firebase";
import {
  doc, onSnapshot, updateDoc,
  increment, arrayUnion, serverTimestamp,
} from "firebase/firestore";
import * as Speech from "expo-speech";
import {
  classifyParagraphs, stripLeadingBlanks,
  buildPages, extractContent, buildChapterMap,
  ChapterEntry,
} from "../parser";
import { Paragraph, estimateReadingTime, offlineBookKey } from "../types";

export interface BookData {
  id:            string;
  title:         string;
  displayAuthor: string;
  displayCover:  string | null;
  content:       string;
  genre:         string;
  price:         number;
  description:   string;
  tags:          string[];
  [key: string]: any;
}

export interface UseReaderBookReturn {
  book:             BookData | null;
  paragraphs:       Paragraph[];
  pages:            Paragraph[][];
  chapterMap:       ChapterEntry[];
  loading:          boolean;
  error:            string | null;
  estimatedMinutes: number;
  recordView:       () => void;
}

export function useReaderBook(
  bookId:        string,
  isOfflineMode: boolean,
  fontSize:      number = 18,
  margins:       number = 26,
): UseReaderBookReturn {
  const user   = auth.currentUser;

  const [book,       setBook]       = useState<BookData | null>(null);
  const [paragraphs, setParagraphs] = useState<Paragraph[]>([]);
  const [pages,      setPages]      = useState<Paragraph[][]>([]);
  const [chapterMap, setChapterMap] = useState<ChapterEntry[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [estimatedMinutes, setEstimatedMinutes] = useState(0);

  const hasRecordedView = useRef(false);

  // ── PROCESS RAW BOOK DATA ─────────────────────────────────────────
  const processBookData = useCallback((data: any) => {
    try {
      const content    = extractContent(data);

      if (!content.trim()) {
        setError("This book has no readable content yet.");
        setLoading(false);
        return;
      }

      const joinWrappedLines = Boolean(data.fileName) || data.manuscriptProcessingStatus === "ready";
      const classified = classifyParagraphs(content, joinWrappedLines);
      const stripped   = stripLeadingBlanks(classified);
      const builtPages = buildPages(stripped, fontSize, margins);
      const chapters   = buildChapterMap(builtPages);
      const minutes    = estimateReadingTime(stripped);

      setParagraphs(stripped);
      setPages(builtPages);
      setChapterMap(chapters);
      setEstimatedMinutes(minutes);
      setError(null);

      setBook({
        id:            data.id || bookId,
        title:         data.title         || "Untitled",
        displayAuthor: data.authorName    || data.author    || "Unknown Author",
        displayCover:  data.coverUrl      || data.cover     || null,
        content,
        genre:         data.genre         || "",
        price:         data.price         || 0,
        description:   data.description   || "",
        tags:          data.tags          || [],
        ...data,
      });

      setLoading(false);
    } catch (e: any) {
      setError("Failed to process book content.");
      setLoading(false);
    }
  }, [bookId, fontSize, margins]);

  // ── LOAD BOOK ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!bookId) return;
    setLoading(true);
    setError(null);
    let unsub: () => void = () => {};

    if (isOfflineMode) {
      (async () => {
        try {
          const base = (FileSystem as any).documentDirectory
            || (FileSystem as any).cacheDirectory;
          let raw: string | null = null;
          if (base) {
            const uri = `${base}manuscripts/${bookId}.json`;
            const info = await FileSystem.getInfoAsync(uri).catch(() => ({ exists: false } as any));
            if (info.exists) raw = await FileSystem.readAsStringAsync(uri);
          }
          raw ||= await AsyncStorage.getItem(offlineBookKey(bookId));
          if (!raw) {
            setError("This book is not saved on this device for offline reading.");
            setLoading(false);
            return;
          }
          processBookData({ ...JSON.parse(raw), id: bookId });
        } catch (e) {
          setError("Could not load the saved offline manuscript.");
          setLoading(false);
        }
      })();
    } else {
      unsub = onSnapshot(
        doc(db, "books", bookId),
        (snap) => {
          if (snap.exists()) {
            processBookData({ id: snap.id, ...snap.data() });
          } else {
            setError("This book could not be found.");
            setLoading(false);
          }
        },
        (err) => {
          setError("Failed to load book. Check your connection.");
          setLoading(false);
        }
      );
    }

    return () => { unsub(); Speech.stop(); };
  }, [bookId, isOfflineMode, processBookData]);

  // ── RECORD VIEW (once per session) ───────────────────────────────
  const recordView = useCallback(async () => {
    if (hasRecordedView.current || !user || !bookId || isOfflineMode) return;
    hasRecordedView.current = true;
    try {
      await updateDoc(doc(db, "books", bookId), {
        viewsCount:   increment(1),
        recentReaders: arrayUnion(user.uid),
        lastViewedAt:  serverTimestamp(),
      });
    } catch {}
  }, [user, bookId, isOfflineMode]);

  // ── REBUILD PAGES IF FONT SIZE CHANGES ───────────────────────────
  useEffect(() => {
    if (paragraphs.length === 0) return;
    const rebuilt   = buildPages(paragraphs, fontSize, margins);
    const chapters  = buildChapterMap(rebuilt);
    setPages(rebuilt);
    setChapterMap(chapters);
  }, [fontSize, margins]);

  return {
    book, paragraphs, pages, chapterMap,
    loading, error, estimatedMinutes, recordView,
  };
}
