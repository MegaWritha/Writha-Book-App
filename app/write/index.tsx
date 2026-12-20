import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  View, Text, StyleSheet, TextInput, type ScrollViewInstance, TouchableOpacity,
  ScrollView, Switch, KeyboardAvoidingView, Platform,
  ActivityIndicator, StatusBar, Image, Alert,
} from "react-native";
import { useRouter, useLocalSearchParams } from "expo-router";
import { auth, db } from "@/lib/firebase";
import { doc, setDoc, getDoc, serverTimestamp, collection, onSnapshot } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BOOK_STATUS, resolveManuscriptMode, type BookStatus } from "@/lib/bookWorkflow";
import AsyncStorage from "@react-native-async-storage/async-storage";

const showAlert = (
  title: string,
  message: string,
  buttons: { text: string; style?: string; onPress?: () => void }[]
) => {
  if (Platform.OS === "web") {
    if (buttons.length === 1) {
      window.alert(`${title}\n\n${message}`);
      buttons[0].onPress?.();
    } else {
      const confirmBtn = buttons.find((b) => b.style !== "cancel");
      const confirmed = window.confirm(`${title}\n\n${message}`);
      if (confirmed) confirmBtn?.onPress?.();
    }
  } else {
    Alert.alert(title, message, buttons as any);
  }
};

const GENRES = [
  "Romance", "Fantasy", "Mystery", "Thriller", "Sci-Fi",
  "Historical", "Horror", "Biography", "Self-Help", "Poetry",
  "Children", "Drama", "Adventure", "Literary", "Other",
];

const TABS = ["Cover & Info", "Write Story", "Publish"] as const;
type Tab = typeof TABS[number];
const localDraftKey = (uid: string, bookId: string) => `writha:draft:v1:${uid}:${bookId}`;
type ManuscriptSection = { id: string; title: string; content: string; type?: string; order: number };

const defaultSectionTitle = (workType: string, index: number) => {
  const number = index + 1;
  switch (workType) {
    case "Play": return `Act ${number}, Scene 1`;
    case "Poetry collection": return `Poem ${number}`;
    case "Essay collection": return index === 0 ? "Introduction" : `Essay ${number}`;
    case "Journal": return `Entry ${number}`;
    case "Short story": return `Part ${number}`;
    case "Other": return `Section ${number}`;
    default: return `Chapter ${number}`;
  }
};

const countManuscriptWords = (text: string) => text
  .replace(/!\[[^\]]*\]\(https:\/\/[^)\s]+\)/gi, " ")
  .trim()
  .split(/\s+/)
  .filter(Boolean)
  .length;

export default function WriteStudio() {
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const insets = useSafeAreaInsets();
  const user = auth.currentUser;

  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const draftIdRef = useRef<string | null>(null);
  const creatingFirstDraftRef = useRef(false);
  const localRevisionRef = useRef(0);
  const [syncFailed, setSyncFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [localSavedAt, setLocalSavedAt] = useState<Date | null>(null);

  const [draftLoaded, setDraftLoaded] = useState(false);
  const { isDark, toggleNightMode } = useTheme();
  const T = getScreenTheme(isDark);

  const [activeTab, setActiveTab] = useState<Tab>("Write Story");
  const [lastSaved, setLastSaved] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);

  const [title, setTitle] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [authorName, setAuthorName] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [coverImageLink, setCoverImageLink] = useState("");
  const [coverLocalUri, setCoverLocalUri] = useState<string | null>(null);
  const [genre, setGenre] = useState("");
  const [customGenre, setCustomGenre] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [description, setDescription] = useState("");
  const [manuscriptMode, setManuscriptMode] = useState<"chapters" | "full">("full");
  const [fullContent, setFullContent] = useState("");
  const [chapters, setChapters] = useState<ManuscriptSection[]>([{ id: "section-1", title: "Chapter 1", content: "", order: 0 }]);
  const [workType, setWorkType] = useState("Novel");
  const [structureType, setStructureType] = useState("chapter");
  const [activeSectionIndex, setActiveSectionIndex] = useState(0);
  const [sectionNavOpen, setSectionNavOpen] = useState(false);
  const [isFree, setIsFree] = useState(true);
  const [price, setPrice] = useState("");
  const [isMature, setIsMature] = useState(false);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [manuscriptProcessingStatus, setManuscriptProcessingStatus] = useState("");
  const [manuscriptFileName, setManuscriptFileName] = useState("");
  const processingRef = useRef(false);

  const hydrateBook = useCallback((data: any) => {
    setActiveTab("Write Story");
    setTitle(data.title || "");
    setSubtitle(data.subtitle || "");
    setFullContent(data.content || "");
    setDescription(data.description || "");
    setCoverUrl(data.coverUrl || data.cover || "");
    setCoverImageLink(data.coverUrl || data.cover || "");
    setCoverLocalUri(data.coverLocalUri || null);

    const savedGenre = data.genre || "";
    if (GENRES.includes(savedGenre)) {
      setGenre(savedGenre);
      setCustomGenre("");
    } else if (savedGenre) {
      setGenre("Other");
      setCustomGenre(savedGenre);
    } else {
      setGenre("");
      setCustomGenre("");
    }

    setAuthorName(data.authorName || "");
    setManuscriptProcessingStatus(data.manuscriptProcessingStatus || "");
    setManuscriptFileName(data.fileName || "");
    setTags(Array.isArray(data.tags) ? data.tags : []);
    setManuscriptMode(resolveManuscriptMode(data));
    const savedSections = Array.isArray(data.sections) && data.sections.length
      ? data.sections
      : data.chapters;
    setChapters(
      Array.isArray(savedSections) && savedSections.length > 0
        ? savedSections.map((chapter: any, index: number) => ({
            id: chapter.id || `section-${index + 1}`,
            title: chapter.title || `Chapter ${index + 1}`,
            content: chapter.content || "",
            type: chapter.type || data.structureType || "chapter",
            order: Number.isFinite(chapter.order) ? chapter.order : index,
          }))
        : [{ id: "section-1", title: "Chapter 1", content: "", type: "chapter", order: 0 }]
    );
    setWorkType(data.workType || "Novel");
    setStructureType(data.structureType || "chapter");
    setActiveSectionIndex(0);
    setIsFree(data.isFree !== false);
    setPrice(data.price && Number(data.price) > 0 ? String(data.price) : "");
    setIsMature(data.isMature === true);
    setAgreedToTerms(data.agreedToTerms === true);
  }, []);

  useEffect(() => {
    if (!user) return;

    getDoc(doc(db, "users", user.uid))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data();
          setIsAdmin(data.isAdmin === true || data.isAdmin === "true");

          if (!data.isAdmin) {
            setAuthorName(
              data.displayName ||
              data.fullName ||
              user.displayName ||
              ""
            );
          }
        }
      })
      .catch(() => {});
  }, [user]);

  // LOAD EXISTING DRAFT
  useEffect(() => {
    let active = true;

    const loadDraft = async () => {
      const bookId = Array.isArray(id) ? id[0] : id;

      if (!user) {
        if (active) setDraftLoaded(true);
        return;
      }

      if (!bookId) {
        if (creatingFirstDraftRef.current) return;
        creatingFirstDraftRef.current = true;
        if (active) setDraftLoaded(false);
        try {
          const newRef = doc(collection(db, "books"));
          await setDoc(newRef, {
            title: "",
            authorId: user.uid,
            authorName: user.displayName || "Author",
            status: BOOK_STATUS.draft,
            mode: "write",
            manuscriptMode: "full",
            content: "",
            chapters: [],
            wordCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          if (!active) return;
          draftIdRef.current = newRef.id;
          router.replace({ pathname: "/write", params: { id: newRef.id } });
        } catch (error) {
          creatingFirstDraftRef.current = false;
          console.error("Could not start a draft:", error);
          if (active) {
            showAlert("Could not start writing", "Check your connection and try again.", [
              { text: "Back to Drafts", onPress: () => router.replace("/drafts" as any) },
            ]);
            setDraftLoaded(true);
          }
        }
        return;
      }

      setDraftLoaded(false);

      try {
        const snap = await getDoc(doc(db, "books", bookId));

        if (!active) return;

        if (!snap.exists()) {
          const cached = await AsyncStorage.getItem(localDraftKey(user.uid, bookId));
          const local = cached ? JSON.parse(cached) : null;
          if (local?.book) {
            hydrateBook(local.book);
            draftIdRef.current = bookId;
            setSyncFailed(true);
            setLocalSavedAt(new Date(local.savedAt));
          } else {
            showAlert("Draft Not Found", "This book could not be found.", [
              { text: "OK", onPress: () => safeBack(router, "/drafts") },
            ]);
          }
          return;
        }

        let data = snap.data();

        if (data.authorId && data.authorId !== user.uid) {
          showAlert("Access Denied", "You cannot edit this book.", [
            { text: "OK", onPress: () => safeBack(router, "/drafts") },
          ]);
          return;
        }

        if (data.status === BOOK_STATUS.submitted || data.status === "under_review") {
          showAlert("Submitted for review", "This book is with the editorial team and is temporarily locked.", [
            { text: "Open Drafts", onPress: () => router.replace("/drafts" as any) },
          ]);
          return;
        }

        if (data.status === BOOK_STATUS.published) {
          router.replace({ pathname: "/book/[id]", params: { id: bookId } } as any);
          return;
        }

        if (data.status !== BOOK_STATUS.draft) {
          await setDoc(doc(db, "books", bookId), {
            status: BOOK_STATUS.draft,
            ...(data.status === "rejected" ? { reviewStatus: "rejected" } : {}),
            ...(data.status === "processing" ? { manuscriptProcessingStatus: "processing" } : {}),
            updatedAt: serverTimestamp(),
          }, { merge: true });
          data = {
            ...data,
            status: BOOK_STATUS.draft,
            ...(data.status === "rejected" ? { reviewStatus: "rejected" } : {}),
            ...(data.status === "processing" ? { manuscriptProcessingStatus: "processing" } : {}),
          };
        }

        let hydratedData = data;
        try {
          const cached = await AsyncStorage.getItem(localDraftKey(user.uid, bookId));
          if (cached) {
            const local = JSON.parse(cached);
            const remoteTime = data.updatedAt?.toMillis?.() ?? 0;
            if (local.savedAt > remoteTime && local.book) {
              hydratedData = { ...data, ...local.book };
              setSyncFailed(true);
              setLocalSavedAt(new Date(local.savedAt));
            }
          }
        } catch (cacheError) {
          console.warn("Could not read local draft backup:", cacheError);
        }

        hydrateBook(hydratedData);

        draftIdRef.current = bookId;

        if (data.updatedAt?.toDate) {
          setLastSaved(data.updatedAt.toDate());
        }
      } catch (error) {
        console.error("Error loading draft:", error);

        if (active) {
          let recovered = false;
          try {
            const bookId = Array.isArray(id) ? id[0] : id;
            const cached = bookId ? await AsyncStorage.getItem(localDraftKey(user.uid, bookId)) : null;
            if (cached) {
              const local = JSON.parse(cached);
              if (local.book) {
                hydrateBook(local.book);
                draftIdRef.current = bookId ?? null;
                setSyncFailed(true);
                setLocalSavedAt(new Date(local.savedAt));
                recovered = true;
              }
            }
          } catch (cacheError) {
            console.warn("Could not recover local draft backup:", cacheError);
          }
          if (!recovered) {
            showAlert("Loading Error", "Could not load this draft. Check your connection and try again.", [
              { text: "OK" },
            ]);
          }
        }
      } finally {
        if (active) setDraftLoaded(true);
      }
    };

    loadDraft();

    return () => {
      active = false;
    };
  }, [id, user, router, hydrateBook]);

  useEffect(() => {
    const bookId = Array.isArray(id) ? id[0] : id;
    if (!user || !bookId) return;
    return onSnapshot(doc(db, "books", bookId), (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      const wasProcessing = processingRef.current;
      processingRef.current = data.manuscriptProcessingStatus === "processing";
      setManuscriptProcessingStatus(data.manuscriptProcessingStatus || "");
      setManuscriptFileName(data.fileName || "");
      if (wasProcessing && data.manuscriptProcessingStatus === "ready") {
        setFullContent(data.content || "");
        setManuscriptMode("full");
      }
    });
  }, [id, user]);

  // COMPUTED VALUES
  const finalCover = coverLocalUri || coverUrl;

  const wordCount = manuscriptMode === "full"
    ? countManuscriptWords(fullContent)
    : chapters.reduce(
        (a, c) => a + countManuscriptWords(c.content),
        0
      );

  const finalGenre = genre === "Other" ? customGenre : genre;

  // Keep a small local recovery copy so a lost connection or closed tab does not erase recent typing.
  useEffect(() => {
    const bookId = Array.isArray(id) ? id[0] : id;
    if (!draftLoaded || !user || !bookId) return;

    const savedAt = Date.now();
    const revision = ++localRevisionRef.current;
    const book = {
      title,
      subtitle,
      authorName,
      coverUrl,
      genre: finalGenre,
      tags,
      description,
      manuscriptMode,
      workType,
      structureType,
      content: fullContent,
      chapters,
      sections: chapters,
      isFree,
      price: isFree ? 0 : parseFloat(price) || 0,
      isMature,
      agreedToTerms,
      authorId: user.uid,
      status: BOOK_STATUS.draft,
      wordCount,
    };

    const timer = setTimeout(async () => {
      try {
        await AsyncStorage.setItem(
          localDraftKey(user.uid, bookId),
          JSON.stringify({ savedAt, revision, book })
        );
        setLocalSavedAt(new Date(savedAt));
      } catch (error) {
        console.warn("Local draft backup failed:", error);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [
    id, draftLoaded, user, title, subtitle, authorName, coverUrl, finalGenre,
    tags, description, manuscriptMode, workType, structureType, fullContent, chapters, isFree, price,
    isMature, agreedToTerms, wordCount,
  ]);

  const readinessItems = [
    { label: "Title added", done: title.trim().length > 0 },
    { label: "Author name", done: authorName.trim().length > 0 },
    { label: "Cover image", done: finalCover.length > 0 },
    { label: "Genre selected", done: finalGenre.trim().length > 0 },
    { label: "Synopsis written", done: description.trim().length > 30 },
    { label: "Content ready", done: wordCount >= 500 },
    { label: "Terms agreed", done: agreedToTerms },
  ];

  const readinessScore = readinessItems.filter((i) => i.done).length;
  const canPublish = readinessItems.every((i) => i.done);

  // BUILD BOOK DATA
  const buildBookData = useCallback((status: BookStatus) => ({
    title,
    subtitle,
    coverUrl: finalCover,
    genre: finalGenre,
    tags,
    description,
    manuscriptMode,
    workType,
    structureType,
    content: fullContent,
    chapters,
    sections: chapters,
    isFree,
    price: isFree ? 0 : parseFloat(price) || 0,
    isMature,
    agreedToTerms,
    authorId: user?.uid,
    authorName: authorName.trim() || user?.displayName || "Author",
    wordCount,
    status,
    updatedAt: serverTimestamp(),
  }), [
    title, subtitle, finalCover, finalGenre, tags, description,
    manuscriptMode, workType, structureType, fullContent, chapters, isFree, price,
    isMature, agreedToTerms, user, authorName, wordCount,
  ]);
    // SAVE DRAFT TO FIRESTORE
  const saveBook = useCallback((status: BookStatus, quiet = true) => {
    const performSave = async () => {
    if (!user) {
      showAlert("Sign In Required", "Please sign in before saving your story.", [
        { text: "OK" },
      ]);
      return false;
    }

    try {
      const revisionAtStart = localRevisionRef.current;
      const existingId = draftIdRef.current;
      const docId = existingId || doc(db, "books").id;
      const bookRef = doc(db, "books", docId);

      const existingSnap = existingId ? await getDoc(bookRef) : null;

      const bookData: any = {
        ...buildBookData(status),
      };

      // Only set createdAt when the document is first created.
      if (!existingSnap || !existingSnap.exists()) {
        bookData.createdAt = serverTimestamp();
      }

      await setDoc(bookRef, bookData, { merge: true });

      draftIdRef.current = docId;
      setLastSaved(new Date());
      setSyncFailed(false);
      setRetryCount(0);
      if (revisionAtStart === localRevisionRef.current) {
        AsyncStorage.removeItem(localDraftKey(user.uid, docId))
          .then(() => setLocalSavedAt(null))
          .catch(() => {});
      }

      // Give a newly created draft its own URL.
      if (!existingId) {
        router.replace({
          pathname: "/write",
          params: { id: docId },
        });
      }

      return true;
    } catch (error) {
      console.error("Error saving book:", error);
      setSyncFailed(true);
      setRetryCount((current) => Math.min(current + 1, 4));
      if (!quiet) {
        showAlert("Save Failed", "Your work is still here. Check your connection and try again.", [
          { text: "OK" },
        ]);
      }
      return false;
    }
    };
    const queued = saveQueueRef.current.then(performSave, performSave);
    saveQueueRef.current = queued;
    return queued;
  }, [user, buildBookData, router]);

  // Save after a short pause; rapid edits stay local to the editor while typing.
  useEffect(() => {
    if (!draftLoaded || !user) return;

    const hasContent =
      title.trim() ||
      subtitle.trim() ||
      fullContent.trim() ||
      description.trim() ||
      chapters.some((chapter) => chapter.title.trim() || chapter.content.trim());

    if (!hasContent) return;

    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
    }

    autoSaveTimer.current = setTimeout(async () => {
      setSaving(true);

      await saveBook(BOOK_STATUS.draft, true);

      setSaving(false);
    }, syncFailed ? Math.min(3000 * 2 ** retryCount, 30000) : 3000);

    return () => {
      if (autoSaveTimer.current) {
        clearTimeout(autoSaveTimer.current);
      }
    };
  }, [
    draftLoaded,
    user,
    title,
    subtitle,
    fullContent,
    description,
    chapters,
    saveBook,
    syncFailed,
    retryCount,
  ]);

  // MANUAL SAVE
  const handleSaveDraft = async (returnAfterSave = false) => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
    }

    setSaving(true);

    const saved = await saveBook(BOOK_STATUS.draft, false);

    setSaving(false);

    if (saved) {
      showAlert("Draft Saved", title.trim() ? "Your story is saved to My Drafts." : "Your untitled work is saved to My Drafts.", [
        {
          text: "OK",
          onPress: () => {
            if (returnAfterSave) router.replace("/(tabs)/library" as any);
          },
        },
      ]);
    }
  };

  // PUBLISH STORY
  const handlePublish = async () => {
    if (manuscriptProcessingStatus === "processing") {
      showAlert("Manuscript still processing", "Wait for the imported text to finish loading before submitting this book.", [{ text: "OK" }]);
      return;
    }
    if (!title.trim()) {
      showAlert("Title Required", "Please add a title to your story.", [
        { text: "OK" },
      ]);
      setActiveTab("Cover & Info");
      return;
    }

    if (!canPublish) {
      const missing = readinessItems
        .filter((item) => !item.done)
        .map((item) => item.label)
        .join(", ");

      showAlert(
        "Almost There",
        `Please complete the following before publishing: ${missing}`,
        [{ text: "OK" }]
      );
      return;
    }

    if (!isFree && (!price.trim() || Number(price) <= 0)) {
      showAlert("Price Required", "Enter a valid price for your paid book.", [
        { text: "OK" },
      ]);
      return;
    }

    showAlert(
      "Submit Story",
      "Are you sure you want to submit this story for review?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Submit",
          onPress: async () => {
            if (autoSaveTimer.current) {
              clearTimeout(autoSaveTimer.current);
            }

            setPublishing(true);

            const saved = await saveBook(BOOK_STATUS.submitted, false);

            setPublishing(false);

            if (saved) {
              showAlert(
                "Story Submitted",
                "Your story has been submitted successfully for review.",
                [
                  {
                    text: "OK",
                    onPress: () => router.replace("/"),
                  },
                ]
              );
            }
          },
        },
      ]
    );
  };

  // CLOSE EDITOR
  const handleClose = async () => {
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    setSaving(true);
    const saved = await saveBook(BOOK_STATUS.draft, false);
    setSaving(false);
    if (saved) router.replace("/(tabs)/library" as any);
  };

  // ADD TAG
  const handleAddTag = () => {
    const newTag = tagInput.trim().replace(/^#/, "");

    if (!newTag) return;

    if (tags.some((tag) => tag.toLowerCase() === newTag.toLowerCase())) {
      setTagInput("");
      return;
    }

    if (tags.length >= 10) {
      showAlert("Tag Limit", "You can add a maximum of 10 tags.", [
        { text: "OK" },
      ]);
      return;
    }

    setTags((current) => [...current, newTag]);
    setTagInput("");
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags((current) => current.filter((tag) => tag !== tagToRemove));
  };

  // CHAPTER MANAGEMENT
  const handleAddChapter = () => {
    const nextIndex = chapters.length;
    setChapters((current) => [
      ...current,
      {
        id: `section-${Date.now()}`,
        title: defaultSectionTitle(workType, nextIndex),
        content: "",
        type: structureType,
        order: nextIndex,
      },
    ]);
    setActiveSectionIndex(nextIndex);
    setSectionNavOpen(false);
  };

  const handleRemoveChapter = (index: number) => {
    if (chapters.length <= 1) {
      showAlert("Cannot Remove", "Your story must have at least one chapter.", [
        { text: "OK" },
      ]);
      return;
    }

    showAlert(
      "Remove Chapter",
      "Are you sure you want to remove this chapter and its content?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            setChapters((current) => current
              .filter((_, chapterIndex) => chapterIndex !== index)
              .map((chapter, order) => ({ ...chapter, order })));
            setActiveSectionIndex((current) => Math.max(0, Math.min(current > index ? current - 1 : current, chapters.length - 2)));
          },
        },
      ]
    );
  };

  const updateChapter = (
    index: number,
    field: "title" | "content",
    value: string
  ) => {
    setChapters((current) =>
      current.map((chapter, chapterIndex) =>
        chapterIndex === index
          ? { ...chapter, [field]: value }
          : chapter
      )
    );
  };

  const moveSection = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= chapters.length) return;
    setChapters((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((section, order) => ({ ...section, order }));
    });
    setActiveSectionIndex(target);
  };

  const useSections = () => {
    setChapters((current) => {
      if (current.length === 1 && !current[0].content && fullContent.trim()) {
        return [{ ...current[0], title: defaultSectionTitle(workType, 0), content: fullContent }];
      }
      return current.length ? current : [{
        id: `section-${Date.now()}`, title: defaultSectionTitle(workType, 0), content: fullContent, type: structureType, order: 0,
      }];
    });
    setManuscriptMode("chapters");
    setActiveSectionIndex(0);
  };

  const useContinuousManuscript = () => {
    if (chapters.some((section) => section.content.trim())) {
      setFullContent(chapters.map((section) => `${section.title}\n\n${section.content}`.trim()).join("\n\n"));
    }
    setManuscriptMode("full");
  };

  const chooseWorkType = (nextWorkType: string) => {
    setWorkType(nextWorkType);
    const nextStructure = nextWorkType === "Play" ? "scene"
      : nextWorkType === "Poetry collection" ? "poem"
      : nextWorkType === "Essay collection" ? "essay"
      : nextWorkType === "Journal" ? "entry"
      : nextWorkType === "Short story" ? "part" : "chapter";
    setStructureType(nextStructure);
    setChapters((current) => current.map((section, index) => ({
      ...section,
      type: nextStructure,
      title: /^(Chapter|Act|Poem|Essay|Entry|Part)\s+\d+/i.test(section.title)
        ? defaultSectionTitle(nextWorkType, index)
        : section.title,
    })));
  };

  const applyCoverImageLink = () => {
    const candidate = coverImageLink.trim();
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(candidate);
    } catch {
      showAlert("Check cover image link", "Enter a complete, publicly viewable image URL beginning with https://", [{ text: "OK" }]);
      return;
    }
    if (parsedUrl.protocol !== "https:") {
      showAlert("Check cover image link", "For safety, cover image links must begin with https://", [{ text: "OK" }]);
      return;
    }

    setCoverUrl(parsedUrl.href);
    setCoverLocalUri(null);
    setCoverImageLink(parsedUrl.href);
  };

  // COVER IMAGE PICKER
  const handlePickCover = async () => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        showAlert(
          "Permission Required",
          "Please allow access to your photos to select a book cover.",
          [{ text: "OK" }]
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [2, 3],
        quality: 0.85,
      });

      if (!result.canceled && result.assets?.length) {
        setCoverImageLink("");
        setCoverLocalUri(result.assets[0].uri);
      }
    } catch (error) {
      console.error("Cover picker error:", error);
      showAlert("Error", "Could not open your photo library.", [
        { text: "OK" },
      ]);
    }
  };

  // NAVIGATE BETWEEN TABS
  const goToTab = (tab: Tab) => {
    setActiveTab(tab);
  };

  const handleNext = () => {
    if (activeTab === "Cover & Info") {
      setActiveTab("Write Story");
    } else if (activeTab === "Write Story") {
      setActiveTab("Publish");
    }
    ScrollViewRef.current?.scrollTo({ y: 0, animated: true });
  };

  const ScrollViewRef = useRef<ScrollViewInstance | null>(null);

  // LOADING SCREEN
  if (!draftLoaded) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: T.bg }]}>
        <StatusBar barStyle={T.statusBar} />
        <ActivityIndicator size="large" color={T.accent} />
        <Text style={[styles.loadingText, { color: T.textMuted }]}>
          Loading your writing studio...
        </Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: T.bg }]}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <StatusBar barStyle={T.statusBar} />

      {/* HEADER */}
      <View
        style={[
          styles.header,
          {
            paddingTop: Math.max(insets.top, 12),
            backgroundColor: T.ui,
            borderBottomColor: T.ui2,
          },
        ]}
      >
        <TouchableOpacity
          onPress={handleClose}
          style={styles.headerButton}
        >
          <Ionicons name="arrow-back" size={23} color={T.text} />
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Text style={[styles.headerTitle, { color: T.text }]}>
            Writing Studio
          </Text>
          <View style={styles.saveStatus}>
            <View
              style={[
                styles.saveDot,
                { backgroundColor: saving ? T.accent : syncFailed ? T.red : T.green },
              ]}
            />
            <Text style={[styles.saveStatusText, { color: T.textMuted }]}>
              {saving
                ? "Saving..."
                : syncFailed
                ? localSavedAt
                  ? `Offline — this device has a backup from ${localSavedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : "Offline — retrying save"
                : lastSaved
                ? `Saved at ${lastSaved.toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : "Draft autosaves enabled"}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          onPress={toggleNightMode}
          style={styles.headerButton}
        >
          <Ionicons
            name={isDark ? "sunny-outline" : "moon-outline"}
            size={21}
            color={T.text}
          />
        </TouchableOpacity>
      </View>

      {/* TAB NAVIGATION */}
      <View style={[styles.tabBar, { backgroundColor: T.ui }]}>
        {TABS.map((tab, index) => {
          const active = activeTab === tab;

          return (
            <TouchableOpacity
              key={tab}
              onPress={() => goToTab(tab)}
              style={[
                styles.tabButton,
                active && {
                  borderBottomColor: T.accent,
                  borderBottomWidth: 3,
                },
              ]}
            >
              <View
                style={[
                  styles.tabNumber,
                  {
                    backgroundColor: active ? T.accent : T.ui3,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tabNumberText,
                    { color: active ? T.bg : T.textMuted },
                  ]}
                >
                  {index + 1}
                </Text>
              </View>

              <Text
                style={[
                  styles.tabText,
                  { color: active ? T.accent : T.textMuted },
                ]}
              >
                {tab}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <ScrollView
        ref={ScrollViewRef}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: 120 + insets.bottom },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* COVER & INFO TAB */}
        {activeTab === "Cover & Info" && (
          <View>
            <Text style={[styles.sectionHeading, { color: T.text }]}>
              Tell us about your book
            </Text>

            <Text style={[styles.sectionDescription, { color: T.textMuted }]}>
              Start with the details readers will see first.
            </Text>

            {/* COVER IMAGE */}
            <Text style={[styles.label, { color: T.text }]}>
              Book Cover
            </Text>

            <TouchableOpacity
              onPress={handlePickCover}
              activeOpacity={0.85}
              style={[
                styles.coverPicker,
                {
                  backgroundColor: T.ui,
                  borderColor: T.ui3,
                },
              ]}
            >
              {finalCover ? (
                <Image
                  source={{ uri: finalCover }}
                  style={styles.coverPreview}
                  resizeMode="cover"
                />
              ) : (
                <View style={styles.coverPlaceholder}>
                  <Ionicons
                    name="image-outline"
                    size={42}
                    color={T.textMuted}
                  />
                  <Text style={[styles.coverPlaceholderTitle, { color: T.text }]}>
                    Add your book cover
                  </Text>
                  <Text style={[styles.coverPlaceholderText, { color: T.textMuted }]}>
                    Tap to choose an image
                  </Text>
                </View>
              )}
            </TouchableOpacity>

            <Text style={[styles.label, { color: T.text }]}>Or use a cover image link</Text>
            <View style={styles.coverLinkRow}>
              <TextInput
                value={coverImageLink}
                onChangeText={setCoverImageLink}
                placeholder="Paste a direct image URL (https://...)"
                placeholderTextColor={T.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                style={[styles.coverLinkInput, { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 }]}
                accessibilityLabel="Book cover image URL"
              />
              <TouchableOpacity
                onPress={applyCoverImageLink}
                style={[styles.coverLinkButton, { backgroundColor: T.accent }]}
                accessibilityRole="button"
                accessibilityLabel="Use link as book cover"
              >
                <Text style={[styles.coverLinkButtonText, { color: T.bg }]}>Use Link</Text>
              </TouchableOpacity>
            </View>
            <Text style={[styles.coverLinkHint, { color: T.textMuted }]}>Use a public HTTPS link that points directly to the image. The preview updates when you tap Use Link.</Text>

            {finalCover ? (
              <TouchableOpacity
                onPress={() => {
                  setCoverLocalUri(null);
                  setCoverUrl("");
                  setCoverImageLink("");
                }}
                style={styles.removeCoverButton}
              >
                <Ionicons name="trash-outline" size={15} color={T.red} />
                <Text style={[styles.removeCoverText, { color: T.red }]}>
                  Remove cover
                </Text>
              </TouchableOpacity>
            ) : null}

            <Text style={[styles.label, { color: T.text }]}>
              Book Title
            </Text>

            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Enter your book title"
              placeholderTextColor={T.textMuted}
              style={[
                styles.input,
                { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 },
              ]}
              maxLength={100}
            />

            <Text style={[styles.label, { color: T.text }]}>
              Subtitle
            </Text>

            <TextInput
              value={subtitle}
              onChangeText={setSubtitle}
              placeholder="Add a subtitle (optional)"
              placeholderTextColor={T.textMuted}
              style={[
                styles.input,
                { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 },
              ]}
              maxLength={150}
            />

            <Text style={[styles.label, { color: T.text }]}>
              Author Name
            </Text>

            <TextInput
              value={authorName}
              onChangeText={setAuthorName}
              placeholder="Name readers will see"
              placeholderTextColor={T.textMuted}
              style={[
                styles.input,
                { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 },
              ]}
            />

            <Text style={[styles.label, { color: T.text }]}>
              Genre
            </Text>

            <View style={styles.genreGrid}>
              {GENRES.map((item) => {
                const selected = genre === item;

                return (
                  <TouchableOpacity
                    key={item}
                    onPress={() => setGenre(item)}
                    style={[
                      styles.genreChip,
                      {
                        backgroundColor: selected ? T.accentDim : T.ui,
                        borderColor: selected ? T.accent : T.ui3,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.genreChipText,
                        { color: selected ? T.accent : T.textMuted },
                      ]}
                    >
                      {item}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {genre === "Other" && (
              <TextInput
                value={customGenre}
                onChangeText={setCustomGenre}
                placeholder="Enter your genre"
                placeholderTextColor={T.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 },
                ]}
              />
            )}

            <Text style={[styles.label, { color: T.text }]}>
              Description (optional)
            </Text>

            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Give readers a reason to open your book..."
              placeholderTextColor={T.textMuted}
              multiline
              textAlignVertical="top"
              style={[
                styles.textArea,
                { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 },
              ]}
              maxLength={2000}
            />

            <Text style={[styles.characterCount, { color: T.textMuted }]}>
              {description.length}/2000 characters
            </Text>

            {/* TAGS */}
            <Text style={[styles.label, { color: T.text }]}>
              Tags
            </Text>

            <View style={styles.tagInputRow}>
              <TextInput
                value={tagInput}
                onChangeText={setTagInput}
                placeholder="Add a tag"
                placeholderTextColor={T.textMuted}
                onSubmitEditing={handleAddTag}
                style={[
                  styles.tagInput,
                  {
                    backgroundColor: T.ui,
                    color: T.text,
                    borderColor: T.ui3,
                  },
                ]}
              />

              <TouchableOpacity
                onPress={handleAddTag}
                style={[styles.addTagButton, { backgroundColor: T.accent }]}
              >
                <Ionicons name="add" size={22} color={T.bg} />
              </TouchableOpacity>
            </View>

            <View style={styles.tagsContainer}>
              {tags.map((tag) => (
                <TouchableOpacity
                  key={tag}
                  onPress={() => handleRemoveTag(tag)}
                  style={[
                    styles.tagChip,
                    { backgroundColor: T.accentDim, borderColor: T.accent },
                  ]}
                >
                  <Text style={[styles.tagText, { color: T.accent }]}>
                    #{tag}
                  </Text>
                  <Ionicons name="close" size={14} color={T.accent} />
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}
                {/* DISTRACTION-FREE WRITING STUDIO */}
        {activeTab === "Write Story" && (
          <View style={styles.writingStudio}>
            <View style={styles.writerIntro}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.sectionHeading, { color: T.text }]}>Your manuscript</Text>
                <Text style={[styles.sectionDescription, { color: T.textMuted, marginBottom: 12 }]}>Work on one section at a time. Your draft saves automatically.</Text>
              </View>
              {manuscriptMode === "chapters" && <TouchableOpacity onPress={() => setSectionNavOpen((open) => !open)} style={[styles.sectionNavToggle, { borderColor: T.ui3, backgroundColor: T.ui }]} accessibilityRole="button" accessibilityLabel={sectionNavOpen ? "Close section list" : "Open section list"}>
                <Ionicons name={sectionNavOpen ? "close" : "list-outline"} size={21} color={T.accent} />
              </TouchableOpacity>}
            </View>

            <TextInput value={title} onChangeText={setTitle} placeholder="Book title (you can add it later)" placeholderTextColor={T.textMuted} style={[styles.bookTitleInline, { color: T.text, borderBottomColor: T.ui3, marginBottom: 5 }]} accessibilityLabel="Book title" />

            <Text style={[styles.writerLabel, { color: T.textMuted }]}>TYPE OF WORK</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.workTypeRow}>
              {["Novel", "Play", "Poetry collection", "Essay collection", "Journal", "Short story", "Other"].map((item) => (
                <TouchableOpacity key={item} onPress={() => chooseWorkType(item)} style={[styles.workTypeChip, { borderColor: workType === item ? T.accent : T.ui3, backgroundColor: workType === item ? T.accentDim : T.ui }]}>
                  <Text style={{ color: workType === item ? T.accent : T.textMuted, fontSize: 12, fontWeight: "700" }}>{item}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>

            <View style={styles.manuscriptModeRow}>
              <TouchableOpacity onPress={useContinuousManuscript} style={[styles.manuscriptModeButton, { backgroundColor: manuscriptMode === "full" ? T.accentDim : T.ui, borderColor: manuscriptMode === "full" ? T.accent : T.ui3 }]}>
                <Ionicons name="document-text-outline" size={17} color={manuscriptMode === "full" ? T.accent : T.textMuted} />
                <Text style={{ color: manuscriptMode === "full" ? T.accent : T.text, fontSize: 12, fontWeight: "700" }}>Continuous</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={useSections} style={[styles.manuscriptModeButton, { backgroundColor: manuscriptMode === "chapters" ? T.accentDim : T.ui, borderColor: manuscriptMode === "chapters" ? T.accent : T.ui3 }]}>
                <Ionicons name="albums-outline" size={17} color={manuscriptMode === "chapters" ? T.accent : T.textMuted} />
                <Text style={{ color: manuscriptMode === "chapters" ? T.accent : T.text, fontSize: 12, fontWeight: "700" }}>Sections</Text>
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={() => router.push({ pathname: "/publish/upload", params: { draftId: Array.isArray(id) ? id[0] : id } } as any)} style={[styles.importLink, { backgroundColor: T.ui, borderColor: T.ui3 }]}>
              <Ionicons name="cloud-upload-outline" size={18} color={T.accent} />
              <Text style={{ color: T.text, fontSize: 13, fontWeight: "700", flex: 1 }}>Import a manuscript</Text>
              <Text style={{ color: T.textMuted, fontSize: 11 }}>DOCX · TXT · PDF</Text>
            </TouchableOpacity>

            {manuscriptProcessingStatus === "processing" && (
              <View style={[styles.importStatus, { backgroundColor: T.accentDim }]}>
                <Text style={{ color: T.accent, fontWeight: "700" }}>Processing {manuscriptFileName || "your manuscript"}</Text>
                <Text style={{ color: T.textMuted, marginTop: 4, fontSize: 12 }}>Your draft is saved. The text will appear here when processing finishes.</Text>
              </View>
            )}
            {manuscriptProcessingStatus === "error" && (
              <View style={[styles.importStatus, { backgroundColor: T.red + "18" }]}>
                <Text style={{ color: T.red, fontWeight: "700" }}>The file could not be processed</Text>
                <Text style={{ color: T.textMuted, marginTop: 4, fontSize: 12 }}>Your draft remains available. Try importing the file again.</Text>
              </View>
            )}

            {sectionNavOpen && manuscriptMode === "chapters" && (
              <View style={[styles.sectionDrawer, { backgroundColor: T.ui, borderColor: T.ui3 }]}>
                <View style={styles.sectionDrawerHeader}>
                  <Text style={[styles.writerLabel, { color: T.text, marginTop: 0 }]}>YOUR SECTIONS</Text>
                  <TouchableOpacity onPress={handleAddChapter} style={[styles.addSectionSmall, { backgroundColor: T.accent }]}>
                    <Ionicons name="add" size={17} color={T.bg} /><Text style={{ color: T.bg, fontWeight: "800", fontSize: 12 }}>Add section</Text>
                  </TouchableOpacity>
                </View>
                {chapters.map((section, index) => (
                  <View key={section.id || index} style={[styles.sectionDrawerRow, { borderBottomColor: T.ui2 }]}>
                    <TouchableOpacity onPress={() => { setActiveSectionIndex(index); setSectionNavOpen(false); }} style={{ flex: 1, paddingVertical: 11 }}>
                      <Text numberOfLines={1} style={{ color: activeSectionIndex === index ? T.accent : T.text, fontWeight: activeSectionIndex === index ? "800" : "600" }}>{section.title || `Section ${index + 1}`}</Text>
                      <Text style={{ color: T.textMuted, fontSize: 11, marginTop: 3 }}>{countManuscriptWords(section.content)} words</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => moveSection(index, -1)} disabled={index === 0} style={styles.sectionOrderButton} accessibilityLabel="Move section up"><Ionicons name="chevron-up" size={18} color={index === 0 ? T.ui3 : T.textMuted} /></TouchableOpacity>
                    <TouchableOpacity onPress={() => moveSection(index, 1)} disabled={index === chapters.length - 1} style={styles.sectionOrderButton} accessibilityLabel="Move section down"><Ionicons name="chevron-down" size={18} color={index === chapters.length - 1 ? T.ui3 : T.textMuted} /></TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {manuscriptMode === "full" ? (
              <View style={styles.activeWritingPage}>
                <View style={styles.editorHeader}>
                  <Text style={[styles.label, { color: T.text, marginTop: 8 }]}>Continuous manuscript</Text>
                  <Text style={[styles.wordCount, { color: T.textMuted }]}>{wordCount.toLocaleString()} words</Text>
                </View>
                <TextInput value={fullContent} onChangeText={setFullContent} placeholder="Start writing here..." placeholderTextColor={T.textMuted} multiline textAlignVertical="top" style={[styles.focusedManuscriptInput, { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 }]} accessibilityLabel="Manuscript text" />
              </View>
            ) : (
              <View style={styles.activeWritingPage}>
                <View style={styles.currentSectionTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.writerLabel, { color: T.textMuted }]}>SECTION {activeSectionIndex + 1} OF {chapters.length}</Text>
                    <TextInput value={chapters[activeSectionIndex]?.title || ""} onChangeText={(value) => updateChapter(activeSectionIndex, "title", value)} placeholder="Name this section" placeholderTextColor={T.textMuted} style={[styles.currentSectionTitle, { color: T.text, borderBottomColor: T.ui3 }]} accessibilityLabel="Section title" />
                  </View>
                  <TouchableOpacity onPress={() => handleRemoveChapter(activeSectionIndex)} style={styles.chapterDelete} accessibilityLabel="Delete section"><Ionicons name="trash-outline" size={18} color={T.red} /></TouchableOpacity>
                </View>
                <View style={styles.editorHeader}>
                  <Text style={[styles.label, { color: T.text, marginTop: 8 }]}>{workType} · {structureType}</Text>
                  <Text style={[styles.wordCount, { color: T.textMuted }]}>{countManuscriptWords(chapters[activeSectionIndex]?.content || "")} words here · {wordCount.toLocaleString()} overall</Text>
                </View>
                <TextInput value={chapters[activeSectionIndex]?.content || ""} onChangeText={(value) => updateChapter(activeSectionIndex, "content", value)} placeholder="Write this section..." placeholderTextColor={T.textMuted} multiline textAlignVertical="top" style={[styles.focusedManuscriptInput, { backgroundColor: T.ui, color: T.text, borderColor: T.ui3 }]} accessibilityLabel={`${chapters[activeSectionIndex]?.title || "Section"} text`} />
                <View style={styles.sectionPager}>
                  <TouchableOpacity onPress={() => setActiveSectionIndex((current) => Math.max(0, current - 1))} disabled={activeSectionIndex === 0} style={[styles.sectionPagerButton, { backgroundColor: T.ui, borderColor: T.ui3, opacity: activeSectionIndex === 0 ? 0.45 : 1 }]}>
                    <Ionicons name="arrow-back" size={16} color={T.text} /><Text style={{ color: T.text, fontWeight: "700" }}>Previous</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={handleAddChapter} style={[styles.sectionPagerButton, { backgroundColor: T.accentDim, borderColor: T.accent }]}>
                    <Ionicons name="add" size={17} color={T.accent} /><Text style={{ color: T.accent, fontWeight: "700" }}>New section</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setActiveSectionIndex((current) => Math.min(chapters.length - 1, current + 1))} disabled={activeSectionIndex >= chapters.length - 1} style={[styles.sectionPagerButton, { backgroundColor: T.ui, borderColor: T.ui3, opacity: activeSectionIndex >= chapters.length - 1 ? 0.45 : 1 }]}>
                    <Text style={{ color: T.text, fontWeight: "700" }}>Next</Text><Ionicons name="arrow-forward" size={16} color={T.text} />
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}
        {/* PUBLISH TAB */}
        {activeTab === "Publish" && (
          <View>
            <Text style={[styles.sectionHeading, { color: T.text }]}>
              Prepare your book
            </Text>

            <Text style={[styles.sectionDescription, { color: T.textMuted }]}>
              Review your book details and publishing preferences.
            </Text>

            {/* BOOK PREVIEW */}
            <View
              style={[
                styles.previewCard,
                {
                  backgroundColor: T.ui,
                  borderColor: T.ui3,
                },
              ]}
            >
              {finalCover ? (
                <Image
                  source={{ uri: finalCover }}
                  style={styles.previewCover}
                  resizeMode="cover"
                />
              ) : (
                <View
                  style={[
                    styles.previewCoverPlaceholder,
                    { backgroundColor: T.ui3 },
                  ]}
                >
                  <Ionicons name="book-outline" size={36} color={T.textMuted} />
                </View>
              )}

              <View style={styles.previewDetails}>
                <Text
                  numberOfLines={2}
                  style={[styles.previewTitle, { color: T.text }]}
                >
                  {title || "Untitled Book"}
                </Text>

                <Text style={[styles.previewAuthor, { color: T.textMuted }]}>
                  By {authorName || "Unknown Author"}
                </Text>

                <Text style={[styles.previewGenre, { color: T.accent }]}>
                  {finalGenre || "No genre selected"}
                </Text>

                <Text style={[styles.previewWords, { color: T.textMuted }]}>
                  {wordCount.toLocaleString()} words
                </Text>
              </View>
            </View>

            {/* READINESS CHECKLIST */}
            <Text style={[styles.label, { color: T.text }]}>
              Publishing Checklist
            </Text>

            <View
              style={[
                styles.readinessCard,
                { backgroundColor: T.ui, borderColor: T.ui3 },
              ]}
            >
              <View style={styles.readinessHeader}>
                <Text style={[styles.readinessTitle, { color: T.text }]}>
                  Your book is {Math.round((readinessScore / readinessItems.length) * 100)}% ready
                </Text>

                <Text style={[styles.readinessCount, { color: T.accent }]}>
                  {readinessScore}/{readinessItems.length}
                </Text>
              </View>

              <View style={[styles.progressTrack, { backgroundColor: T.ui3 }]}>
                <View
                  style={[
                    styles.progressFill,
                    {
                      width: `${(readinessScore / readinessItems.length) * 100}%`,
                      backgroundColor: T.accent,
                    },
                  ]}
                />
              </View>

              {readinessItems.map((item) => (
                <View key={item.label} style={styles.readinessItem}>
                  <Ionicons
                    name={item.done ? "checkmark-circle" : "ellipse-outline"}
                    size={19}
                    color={item.done ? T.green : T.textMuted}
                  />

                  <Text
                    style={[
                      styles.readinessItemText,
                      {
                        color: item.done ? T.text : T.textMuted,
                      },
                    ]}
                  >
                    {item.label}
                  </Text>
                </View>
              ))}
            </View>

            {/* BOOK ACCESS */}
            <Text style={[styles.label, { color: T.text }]}>
              Book Access
            </Text>

            <View
              style={[
                styles.settingCard,
                { backgroundColor: T.ui, borderColor: T.ui3 },
              ]}
            >
              <View style={styles.settingRow}>
                <View style={styles.settingTextContainer}>
                  <Text style={[styles.settingTitle, { color: T.text }]}>
                    Free Book
                  </Text>
                  <Text style={[styles.settingDescription, { color: T.textMuted }]}>
                    Allow readers to access your book for free.
                  </Text>
                </View>

                <Switch
                  value={isFree}
                  onValueChange={setIsFree}
                  trackColor={{ false: T.ui3, true: T.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>

              {!isFree && (
                <View style={styles.priceContainer}>
                  <Text style={[styles.label, { color: T.text }]}>
                    Book Price (₦)
                  </Text>

                  <TextInput
                    value={price}
                    onChangeText={setPrice}
                    placeholder="Enter price"
                    placeholderTextColor={T.textMuted}
                    keyboardType="numeric"
                    style={[
                      styles.input,
                      {
                        backgroundColor: T.bg,
                        color: T.text,
                        borderColor: T.ui3,
                      },
                    ]}
                  />
                </View>
              )}
            </View>

            {/* MATURE CONTENT */}
            <View
              style={[
                styles.settingCard,
                { backgroundColor: T.ui, borderColor: T.ui3 },
              ]}
            >
              <View style={styles.settingRow}>
                <View style={styles.settingTextContainer}>
                  <Text style={[styles.settingTitle, { color: T.text }]}>
                    Mature Content
                  </Text>

                  <Text style={[styles.settingDescription, { color: T.textMuted }]}>
                    Mark this book if it contains mature themes or content.
                  </Text>
                </View>

                <Switch
                  value={isMature}
                  onValueChange={setIsMature}
                  trackColor={{ false: T.ui3, true: T.accent }}
                  thumbColor="#FFFFFF"
                />
              </View>
            </View>

            {/* TERMS */}
            <TouchableOpacity
              onPress={() => setAgreedToTerms((current) => !current)}
              activeOpacity={0.8}
              style={styles.termsRow}
            >
              <Ionicons
                name={agreedToTerms ? "checkbox" : "square-outline"}
                size={23}
                color={agreedToTerms ? T.accent : T.textMuted}
              />

              <Text style={[styles.termsText, { color: T.textMuted }]}>
                I confirm that I own the rights to this work and agree to the
                platform&apos;s publishing terms and conditions.
              </Text>
            </TouchableOpacity>

            <Text style={[styles.reviewNote, { color: T.textMuted }]}>
              Submitted books may be reviewed before they become available to
              readers.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* BOTTOM ACTION BAR */}
      <View
        style={[
          styles.bottomBar,
          {
            backgroundColor: T.ui,
            borderTopColor: T.ui2,
            paddingBottom: Math.max(insets.bottom, 12),
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => handleSaveDraft(true)}
          disabled={saving || publishing}
          style={[
            styles.saveButton,
            {
              borderColor: T.accent,
              opacity: saving || publishing ? 0.5 : 1,
            },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={T.accent} />
          ) : (
            <Ionicons name="save-outline" size={18} color={T.accent} />
          )}

          <Text style={[styles.saveButtonText, { color: T.accent }]}>
            Save Draft
          </Text>
        </TouchableOpacity>

        {activeTab !== "Publish" ? (
          <TouchableOpacity
            onPress={handleNext}
            style={[styles.nextButton, { backgroundColor: T.accent }]}
          >
            <Text style={[styles.nextButtonText, { color: T.bg }]}>
              Continue
            </Text>
            <Ionicons name="arrow-forward" size={18} color={T.bg} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            onPress={handlePublish}
            disabled={publishing || saving}
            style={[
              styles.nextButton,
              {
                backgroundColor: T.accent,
                opacity: publishing || saving ? 0.5 : 1,
              },
            ]}
          >
            {publishing ? (
              <ActivityIndicator size="small" color={T.bg} />
            ) : (
              <Ionicons name="cloud-upload-outline" size={18} color={T.bg} />
            )}

            <Text style={[styles.nextButtonText, { color: T.bg }]}>
              Submit Book
            </Text>
          </TouchableOpacity>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  loadingText: {
    marginTop: 14,
    fontSize: 14,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerButton: {
    width: 42,
    height: 42,
    justifyContent: "center",
    alignItems: "center",
  },
  headerCenter: {
    flex: 1,
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
  },
  saveStatus: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 4,
  },
  saveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 6,
  },
  saveStatusText: {
    fontSize: 10,
  },
  tabBar: {
    flexDirection: "row",
    paddingHorizontal: 8,
  },
  tabButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    paddingVertical: 13,
    gap: 6,
    borderBottomWidth: 3,
    borderBottomColor: "transparent",
  },
  tabNumber: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  tabNumberText: {
    fontSize: 11,
    fontWeight: "800",
  },
  tabText: {
    fontSize: 11,
    fontWeight: "700",
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 22,
  },
  writingStudio: {
    flex: 1,
    paddingBottom: 16,
  },
  writerIntro: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  sectionNavToggle: {
    width: 44,
    height: 44,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  writerLabel: {
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: "800",
    marginTop: 8,
    marginBottom: 8,
  },
  workTypeRow: {
    gap: 8,
    paddingBottom: 6,
  },
  workTypeChip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  manuscriptModeRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 10,
  },
  manuscriptModeButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 10,
  },
  importLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 13,
    marginTop: 13,
    borderRadius: 12,
    borderWidth: 1,
  },
  importStatus: {
    padding: 12,
    marginTop: 10,
    borderRadius: 10,
  },
  sectionDrawer: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    marginTop: 14,
  },
  sectionDrawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 12,
  },
  addSectionSmall: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 9,
  },
  sectionDrawerRow: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sectionOrderButton: {
    width: 36,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  activeWritingPage: {
    marginTop: 18,
  },
  bookTitleInline: {
    fontSize: 19,
    fontWeight: "800",
    borderBottomWidth: 1,
    paddingVertical: 12,
  },
  currentSectionTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  currentSectionTitle: {
    fontSize: 23,
    fontWeight: "800",
    borderBottomWidth: 1,
    paddingVertical: 8,
  },
  focusedManuscriptInput: {
    minHeight: 500,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 18,
    fontSize: 17,
    lineHeight: 29,
    marginTop: 8,
  },
  sectionPager: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 7,
    marginTop: 12,
  },
  sectionPagerButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 9,
  },
  sectionHeading: {
    fontSize: 22,
    fontWeight: "900",
    marginBottom: 7,
  },
  sectionDescription: {
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 24,
  },
  label: {
    fontSize: 13,
    fontWeight: "800",
    marginBottom: 9,
    marginTop: 19,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 14,
    marginBottom: 4,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 14,
    fontSize: 14,
    minHeight: 130,
    lineHeight: 21,
  },
  characterCount: {
    textAlign: "right",
    fontSize: 10,
    marginTop: 6,
  },
  coverPicker: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 16,
    minHeight: 210,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  coverPreview: {
    width: "100%",
    height: 260,
  },
  coverPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    padding: 25,
  },
  coverPlaceholderTitle: {
    fontSize: 14,
    fontWeight: "800",
    marginTop: 12,
  },
  coverPlaceholderText: {
    fontSize: 12,
    marginTop: 5,
  },
  removeCoverButton: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 5,
    marginTop: 9,
  },
  removeCoverText: {
    fontSize: 12,
    fontWeight: "700",
  },
  genreGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  genreChip: {
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  genreChipText: {
    fontSize: 12,
    fontWeight: "700",
  },
  tagInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  tagInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 14,
  },
  addTagButton: {
    width: 46,
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  tagsContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 12,
  },
  tagChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 18,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  tagText: {
    fontSize: 11,
    fontWeight: "700",
  },
  modeSelector: {
    flexDirection: "row",
    gap: 10,
    marginBottom: 15,
  },
  modeButton: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    minHeight: 125,
  },
  modeTitle: {
    fontSize: 13,
    fontWeight: "800",
    marginTop: 10,
  },
  modeDescription: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 5,
  },
  editorHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  wordCount: {
    fontSize: 11,
    marginTop: 19,
  },
  manuscriptInput: {
    borderWidth: 1,
    borderRadius: 14,
    minHeight: 420,
    padding: 15,
    fontSize: 15,
    lineHeight: 25,
    textAlignVertical: "top",
  },
  coverLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  coverLinkInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 12,
    fontSize: 12,
  },
  coverLinkButton: {
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  coverLinkButtonText: {
    fontSize: 12,
    fontWeight: "800",
  },
  coverLinkHint: {
    fontSize: 11,
    lineHeight: 16,
    marginBottom: 7,
  },
  chapterCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  chapterHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  chapterNumber: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1,
  },
  chapterDelete: {
    padding: 5,
  },
  chapterTitleInput: {
    fontSize: 16,
    fontWeight: "800",
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  chapterContentInput: {
    minHeight: 220,
    paddingTop: 14,
    fontSize: 14,
    lineHeight: 23,
    textAlignVertical: "top",
  },
  chapterWordCount: {
    textAlign: "right",
    fontSize: 10,
  },
  addChapterButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    padding: 15,
    borderWidth: 1,
    borderRadius: 12,
    borderStyle: "dashed",
  },
  addChapterText: {
    fontSize: 13,
    fontWeight: "800",
  },
  tipCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginTop: 22,
    gap: 12,
  },
  tipContent: {
    flex: 1,
  },
  tipTitle: {
    fontSize: 13,
    fontWeight: "900",
    marginBottom: 5,
  },
  tipText: {
    fontSize: 12,
    lineHeight: 19,
  },
  previewCard: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 14,
    marginBottom: 22,
  },
  previewCover: {
    width: 90,
    height: 130,
    borderRadius: 7,
  },
  previewCoverPlaceholder: {
    width: 90,
    height: 130,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  previewDetails: {
    flex: 1,
    justifyContent: "center",
  },
  previewTitle: {
    fontSize: 17,
    fontWeight: "900",
    marginBottom: 7,
  },
  previewAuthor: {
    fontSize: 12,
    marginBottom: 8,
  },
  previewGenre: {
    fontSize: 11,
    fontWeight: "800",
    marginBottom: 7,
  },
  previewWords: {
    fontSize: 11,
  },
  readinessCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
    marginBottom: 22,
  },
  readinessHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  readinessTitle: {
    fontSize: 13,
    fontWeight: "800",
  },
  readinessCount: {
    fontSize: 14,
    fontWeight: "900",
  },
  progressTrack: {
    height: 7,
    borderRadius: 5,
    overflow: "hidden",
    marginBottom: 14,
  },
  progressFill: {
    height: "100%",
    borderRadius: 5,
  },
  readinessItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingVertical: 7,
  },
  readinessItemText: {
    fontSize: 12,
  },
  settingCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    marginBottom: 13,
  },
  settingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  settingTextContainer: {
    flex: 1,
  },
  settingTitle: {
    fontSize: 13,
    fontWeight: "800",
    marginBottom: 5,
  },
  settingDescription: {
    fontSize: 11,
    lineHeight: 17,
  },
  priceContainer: {
    marginTop: 12,
  },
  termsRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 16,
  },
  termsText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 19,
  },
  reviewNote: {
    fontSize: 11,
    lineHeight: 18,
    marginTop: 16,
    marginBottom: 20,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    gap: 10,
  },
  saveButton: {
    flex: 1,
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 7,
  },
  saveButtonText: {
    fontSize: 12,
    fontWeight: "800",
  },
  nextButton: {
    flex: 1.2,
    minHeight: 48,
    borderRadius: 12,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
  },
  nextButtonText: {
    fontSize: 13,
    fontWeight: "900",
  },
});
