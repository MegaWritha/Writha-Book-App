import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState, useMemo } from 'react';
import {
  View, Text, StyleSheet, Image, TouchableOpacity,
  ScrollView, ActivityIndicator, Dimensions, StatusBar, Alert
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons, Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { db } from "@/lib/firebase";
import { doc, onSnapshot, collection, query, where, getDocs, orderBy } from "firebase/firestore";
import { offlineBookKey } from './types';
import { useTheme } from "@/contexts/ThemeContext";

const { width } = Dimensions.get('window');

export default function BookIndex() {
  const { id } = useLocalSearchParams();
  const router = useRouter();
  const { isDark, colors } = useTheme();
  const styles = createStyles(colors, isDark);

  const bookId = useMemo(() => (Array.isArray(id) ? id[0] : id), [id]);

  // --- STATE ---
  const [book, setBook] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ weaves: 0 });
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [offlineSaved, setOfflineSaved] = useState(false);

  useEffect(() => {
    if (!bookId) return;
    let cancelled = false;
    (async () => {
      try {
        const cached = await AsyncStorage.getItem(offlineBookKey(bookId));
        const base = (FileSystem as any).documentDirectory || (FileSystem as any).cacheDirectory;
        let exists = false;
        if (base) {
          const info = await FileSystem.getInfoAsync(`${base}manuscripts/${bookId}.json`).catch(() => ({ exists: false } as any));
          exists = info.exists;
        }
        if (!cancelled) setOfflineSaved(!!cached || exists);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [bookId]);

  useEffect(() => {
    if (!bookId) return;

    const unsubBook = onSnapshot(doc(db, "books", bookId), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setBook({
          id: snap.id,
          ...data,
          displayTitle: data.title || "Untitled Manuscript",
          displayAuthor: data.authorName || data.author || "Writha Author",
          cover: data.coverUrl || data.cover || data.image || null,
          description: data.description || data.summary || data.synopsis || "No description provided for this manuscript."
        });
        setLoading(false);
      } else {
        setLoading(false);
        Alert.alert("Archive Error", "This manuscript could not be found.");
        safeBack(router);
      }
    });

    const qWeaves = query(collection(db, "weaves"), where("bookId", "==", bookId));
    const unsubStats = onSnapshot(qWeaves, (snap) => {
      setStats({ weaves: snap.size });
    });

    return () => {
      unsubBook();
      unsubStats();
    };
  }, [bookId]);

  // --- ACTIONS ---
  const toggleBookmark = () => {
    setIsBookmarked(!isBookmarked);
    // Future: Update user's "library" collection in Firestore here
  };

  const handleDownload = async () => {
    if (!book || !bookId) return;
    setDownloading(true);
    try {
      let offlineBook = book;
      if (book.contentStorage === "chapterSubcollectionV1") {
        const chaptersSnapshot = await getDocs(query(
          collection(db, "books", bookId, "chapters"),
          orderBy("order", "asc"),
        ));
        const byChapter = new Map<number, { title: string; content: string }>();
        chaptersSnapshot.docs.forEach((chapterDoc) => {
          const chapter = chapterDoc.data();
          const index = Number(chapter.chapterIndex) || 0;
          const existing = byChapter.get(index) || {
            title: typeof chapter.title === "string" ? chapter.title : "Chapter " + (index + 1),
            content: "",
          };
          existing.content += typeof chapter.content === "string" ? chapter.content : "";
          byChapter.set(index, existing);
        });
        offlineBook = {
          ...book,
          manuscriptMode: "chapters",
          chapters: [...byChapter.entries()].sort(([a], [b]) => a - b).map(([, chapter]) => chapter),
        };
      }
      const serialized = JSON.stringify(offlineBook);
      const base = (FileSystem as any).documentDirectory || (FileSystem as any).cacheDirectory;
      if (base) {
        const folder = `${base}manuscripts/`;
        await FileSystem.makeDirectoryAsync(folder, { intermediates: true }).catch(() => {});
        await FileSystem.writeAsStringAsync(`${folder}${bookId}.json`, serialized);
      } else {
        await AsyncStorage.setItem(offlineBookKey(bookId), serialized);
      }
      setOfflineSaved(true);
      Alert.alert("Saved for offline reading", "This book is now available in your offline copy.");
    } catch {
      if (book.contentStorage === "chapterSubcollectionV1") {
        Alert.alert("Could not download book", "Connect to the internet and try again. This book's text could not be fetched for offline reading.");
        setDownloading(false);
        return;
      }
      try {
        await AsyncStorage.setItem(offlineBookKey(bookId), JSON.stringify(offlineBook));
        setOfflineSaved(true);
        Alert.alert("Saved for offline reading", "This book is now available in your offline copy.");
      } catch {
        Alert.alert("Could not save", "Please try again when you have a stronger connection or more space on your device.");
      }
    } finally {
      setDownloading(false);
    }
  };

  if (loading) return (
    <View style={[styles.center, { backgroundColor: colors.background }]}><ActivityIndicator color={colors.primary} size="large" /></View>
  );

  const displayReads = book?.readsCount || 0;
  const activeReaders = displayReads > 0 ? Math.floor(displayReads / 8) + 1 : 0;

  return (
    <ScrollView style={[styles.container, { backgroundColor: colors.background }]} bounces={false} showsVerticalScrollIndicator={false}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* HERO SECTION */}
      <View style={[styles.hero, { backgroundColor: colors.surface }]}>
        <TouchableOpacity style={[styles.back, { backgroundColor: colors.surfaceSecondary }]} onPress={() => safeBack(router)}>
          <Ionicons name="chevron-back" size={28} color={colors.text} />
        </TouchableOpacity>

        {/* TOP RIGHT ACTIONS */}
        <View style={styles.topRightActions}>
          <TouchableOpacity style={[styles.actionCircle, { backgroundColor: colors.surfaceSecondary }]} onPress={toggleBookmark}>
            <Ionicons
              name={isBookmarked ? "bookmark" : "bookmark-outline"}
              size={22}
              color={isBookmarked ? colors.primary : colors.text}
            />
          </TouchableOpacity>
          <TouchableOpacity style={[styles.actionCircle, { backgroundColor: colors.surfaceSecondary }]} onPress={handleDownload}>
            {downloading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Feather name="download" size={20} color={colors.text} />
            )}
          </TouchableOpacity>
        </View>

        {book?.cover ? (
          <Image source={{ uri: book.cover }} style={[styles.cover, { borderColor: colors.primary }]} resizeMode="cover" />
        ) : (
          <View style={[styles.cover, styles.placeholderCover, { backgroundColor: colors.surface, borderColor: colors.primary }]}>
            <MaterialCommunityIcons name="book-open-variant" size={80} color={colors.primary} />
          </View>
        )}

        {book?.premium && (
          <View style={[styles.premiumBadge, { backgroundColor: colors.primary }]}><Text style={[styles.premiumText, { color: isDark ? "#0B1220" : "#FFFFFF" }]}>PREMIUM</Text></View>
        )}
      </View>

      {/* CONTENT SECTION */}
      <View style={[styles.details, { backgroundColor: colors.background }]}>
        <Text style={[styles.title, { color: colors.text }]}>{book?.displayTitle}</Text>
        <Text style={[styles.author, { color: colors.primary }]}>{book?.displayAuthor}</Text>

        {book?.genre && <Text style={[styles.genreTag, { color: colors.primary }]}>{book.genre.toUpperCase()}</Text>}

        {/* STATS GRID */}
          <View style={[styles.statsRow, { borderColor: colors.border }]}>
          <View style={styles.stat}>
              <Text style={[styles.statVal, { color: colors.text }]}>{activeReaders}</Text>
              <Text style={[styles.statLab, { color: colors.textSecondary }]}>Active Now</Text>
          </View>
          <View style={styles.stat}>
              <Text style={[styles.statVal, { color: colors.text }]}>{displayReads}</Text>
              <Text style={[styles.statLab, { color: colors.textSecondary }]}>Total Reads</Text>
          </View>
          <View style={styles.stat}>
              <Text style={[styles.statVal, { color: colors.text }]}>{stats.weaves}</Text>
              <Text style={[styles.statLab, { color: colors.textSecondary }]}>Weaves</Text>
          </View>
        </View>

        <Text style={[styles.desc, { color: colors.textSecondary }]}>{book?.description}</Text>

        {/* PRIMARY ACTIONS */}
        <TouchableOpacity
          style={[styles.readBtn, { backgroundColor: colors.primary }]}
          onPress={() => router.push({ pathname: "/book/[id]/read", params: { id: bookId } })}
        >
          <Text style={[styles.readTxt, { color: isDark ? "#0B1220" : "#FFFFFF" }]}>START READING</Text>
        </TouchableOpacity>
        {offlineSaved && (
          <TouchableOpacity
            style={[styles.readBtn, styles.offlineReadBtn, { backgroundColor: colors.surface, borderColor: colors.primary }]}
            onPress={() => router.push({ pathname: "/book/[id]/read", params: { id: bookId, mode: "offline" } })}
          >
            <Text style={[styles.readTxt, { color: colors.primary }]}>READ OFFLINE COPY</Text>
          </TouchableOpacity>
        )}

        {/* SECONDARY NAVIGATION */}
        <View style={styles.secondaryActions}>
          <TouchableOpacity style={[styles.actionItem, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => router.push({ pathname: "/book/[id]/findings", params: { id: bookId } })}>
            <MaterialCommunityIcons name="book-open-variant" size={24} color={colors.primary} />
            <Text style={[styles.actionText, { color: colors.text }]}>FINDINGS</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.actionItem, { backgroundColor: colors.surface, borderColor: colors.border }]} onPress={() => router.push({ pathname: "/book/[id]/dictionary", params: { id: bookId } })}>
            <MaterialCommunityIcons name="translate" size={24} color={colors.primary} />
            <Text style={[styles.actionText, { color: colors.text }]}>DICTIONARY</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.commBtn} onPress={() => router.push({ pathname: "/book/[id]/comments", params: { id: bookId } })}>
          <Text style={[styles.commTxt, { color: colors.primary }]}>JOIN THE DISCUSSION</Text>
        </TouchableOpacity>
      </View>
      <View style={{ height: 60 }} />
    </ScrollView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>["colors"], isDark: boolean) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background },
  hero: { height: 450, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center' },
  back: { position: 'absolute', top: 55, left: 20, zIndex: 10, backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20, padding: 5 },
  topRightActions: { position: 'absolute', top: 55, right: 20, zIndex: 10, flexDirection: 'row' },
  actionCircle: { backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20, padding: 8, marginLeft: 10, width: 40, height: 40, justifyContent: 'center', alignItems: 'center' },
  cover: { width: 220, height: 320, borderRadius: 15, borderWidth: 3, borderColor: colors.primary },
  placeholderCover: { backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center', borderStyle: 'dashed' },
  premiumBadge: { position: 'absolute', bottom: 60, right: 30, backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8 },
  premiumText: { color: isDark ? '#21152A' : '#FFFFFF', fontWeight: '900', fontSize: 10 },
  details: { padding: 30, backgroundColor: colors.background, borderTopLeftRadius: 35, borderTopRightRadius: 35, marginTop: -40, minHeight: 500 },
  title: { color: colors.text, fontSize: 26, fontWeight: '900', textAlign: 'center' },
  author: { color: colors.primary, fontSize: 16, textAlign: 'center', marginTop: 8, fontWeight: '700', letterSpacing: 1 },
  genreTag: { color: colors.primary, fontSize: 10, fontWeight: '900', textAlign: 'center', marginTop: 12, letterSpacing: 2 },
  statsRow: { flexDirection: 'row', justifyContent: 'space-around', marginVertical: 30, borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.border, paddingVertical: 20 },
  stat: { alignItems: 'center' },
  statVal: { color: colors.text, fontWeight: '900', fontSize: 20 },
  statLab: { color: colors.textSecondary, fontSize: 11, fontWeight: 'bold', textTransform: 'uppercase', marginTop: 4 },
  desc: { color: colors.textSecondary, textAlign: 'center', lineHeight: 24, marginBottom: 35, fontSize: 15 },
  readBtn: { backgroundColor: colors.primary, padding: 22, borderRadius: 18, alignItems: 'center' },
  offlineReadBtn: { marginTop: 12, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.primary },
  readTxt: { fontWeight: '900', letterSpacing: 2, color: isDark ? '#21152A' : '#FFFFFF', fontSize: 16 },
  secondaryActions: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 20 },
  actionItem: { flex: 0.48, backgroundColor: colors.surface, padding: 15, borderRadius: 15, alignItems: 'center', borderWidth: 1, borderColor: colors.border },
  actionText: { color: colors.text, fontSize: 10, fontWeight: 'bold', marginTop: 8 },
  commBtn: { padding: 20, alignItems: 'center', marginTop: 15 },
  commTxt: { color: colors.primary, fontWeight: 'bold', fontSize: 14, textDecorationLine: 'underline' }
});
