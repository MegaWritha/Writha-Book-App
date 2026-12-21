import { useState, useEffect, useRef, useCallback } from "react";
import * as FileSystem from "expo-file-system/legacy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { db, auth } from "@/lib/firebase";
import {
  doc, onSnapshot, updateDoc, collection, getDocs, orderBy, query,
  increment, arrayUnion, serverTimestamp,
} from "firebase/firestore";
import * as Speech from "expo-speech";
import {
  classifyParagraphs, stripLeadingBlanks,
  extractContent,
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
  loading:          boolean;
  error:            string | null;
  estimatedMinutes: number;
  recordView:       () => void;
}

export function useReaderBook(
  bookId:        string,
  isOfflineMode: boolean,
): UseReaderBookReturn {
  const user   = auth.currentUser;

  const [book,       setBook]       = useState<BookData | null>(null);
  const [paragraphs, setParagraphs] = useState<Paragraph[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState<string | null>(null);
  const [estimatedMinutes, setEstimatedMinutes] = useState(0);

  const hasRecordedView = useRef(false);
  const hasReadableBookRef = useRef(false);
  const lastProcessedContentRef = useRef("");
  const lastProcessingOptionsRef = useRef("");

  // ── PROCESS RAW BOOK DATA ─────────────────────────────────────────
  const processBookData = useCallback((data: any) => {
    try {
      const content    = extractContent(data);

      if (!content.trim()) {
        setError("This book has no readable content yet.");
        setLoading(false);
        return;
      }

      const joinWrappedLines = Boolean(data.fileName)
        || data.manuscriptProcessingStatus === "ready"
        || data.joinWrappedLines === true
        || data.contentStorage === "chapterSubcollectionV1";
      const processingOptions = `${data.workType || ""}:${joinWrappedLines ? "joined" : "paragraphs"}`;
      if (lastProcessedContentRef.current !== content || lastProcessingOptionsRef.current !== processingOptions) {
        const classified = classifyParagraphs(content, joinWrappedLines, data.workType);
        const stripped   = stripLeadingBlanks(classified);
        lastProcessedContentRef.current = content;
        lastProcessingOptionsRef.current = processingOptions;
        setParagraphs(stripped);
        setEstimatedMinutes(estimateReadingTime(stripped));
      }
      setError(null);

      const nextBook: BookData = {
        id:            data.id || bookId,
        title:         data.title         || "Untitled",
        displayAuthor: data.authorName    || data.author    || "Unknown Author",
        displayCover:  data.coverUrl      || data.cover     || null,
        genre:         data.genre         || "",
        price:         data.price         || 0,
        description:   data.description   || "",
        tags:          data.tags          || [],
        ...Object.fromEntries(Object.entries(data).filter(([key]) => key !== "chapters")),
        content,
      };
      hasReadableBookRef.current = true;
      setBook((current) => {
        if (current && current.id === nextBook.id && current.title === nextBook.title &&
            current.displayAuthor === nextBook.displayAuthor && current.displayCover === nextBook.displayCover &&
            current.genre === nextBook.genre && current.description === nextBook.description && current.content === nextBook.content &&
            current.workType === nextBook.workType) return current;
        return nextBook;
      });

      setLoading(false);
    } catch (e: any) {
      setError("Failed to process book content.");
      setLoading(false);
    }
  }, [bookId]);

  // ── LOAD BOOK ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!bookId) return;
    hasReadableBookRef.current = false;
    lastProcessedContentRef.current = "";
    lastProcessingOptionsRef.current = "";
    setLoading(true);
    setError(null);
    let unsub: () => void = () => {};
    let active = true;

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
      let latestBookData: any = null;
      let loadedChapters: { title: string; content: string }[] | null = null;
      let chapterLoad: Promise<{ title: string; content: string }[]> | null = null;
      unsub = onSnapshot(
        doc(db, "books", bookId),
        (snap) => {
          if (snap.exists()) {
            latestBookData = { id: snap.id, ...snap.data() };
            if (latestBookData.contentStorage !== "chapterSubcollectionV1") {
              processBookData(latestBookData);
              return;
            }
            const applyChapters = (chapters: { title: string; content: string }[]) => {
              if (active && latestBookData) {
                processBookData({ ...latestBookData, chapters, manuscriptMode: "chapters" });
              }
            };
            if (loadedChapters) {
              applyChapters(loadedChapters);
              return;
            }
            if (!chapterLoad) {
              chapterLoad = getDocs(query(
                collection(db, "books", bookId, "chapters"),
                orderBy("order", "asc"),
              )).then((snapshot) => {
                const byChapter = new Map<number, { title: string; content: string }>();
                snapshot.docs.forEach((chapterDoc) => {
                  const chapter = chapterDoc.data();
                  const index = Number(chapter.chapterIndex) || 0;
                  const existing = byChapter.get(index) || {
                    title: typeof chapter.title === "string" ? chapter.title : "Chapter " + (index + 1),
                    content: "",
                  };
                  existing.content += typeof chapter.content === "string" ? chapter.content : "";
                  byChapter.set(index, existing);
                });
                return [...byChapter.entries()].sort(([a], [b]) => a - b).map(([, chapter]) => chapter);
              });
              chapterLoad.then((chapters) => {
                loadedChapters = chapters;
                applyChapters(chapters);
              }).catch(() => {
                if (active) {
                  setError("Could not load this book's chapters. Check your connection.");
                  setLoading(false);
                }
              });
            }
          } else {
            setError("This book could not be found.");
            setLoading(false);
          }
        },
        (err) => {
          // Keep an already loaded manuscript on screen. Firestore can reconnect
          // after transient network loss, and a listener error should not eject a reader.
          if (!hasReadableBookRef.current) {
            setError("Failed to load book. Check your connection.");
            setLoading(false);
          }
        }
      );
    }

    return () => { active = false; unsub(); Speech.stop(); };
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

  return {
    book, paragraphs,
    loading, error, estimatedMinutes, recordView,
  };
}
