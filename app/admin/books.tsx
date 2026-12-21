import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Image, Platform, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, startAfter, updateDoc } from "firebase/firestore";
import { db, auth } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

const FILTERS = ["all", "published", "submitted", "draft", "removed", "rejected"] as const;
type Filter = typeof FILTERS[number];
type Sort = "newest" | "oldest" | "activity";

export default function AdminBooksScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const adminAccess = useAdminAccess();
  const [books, setBooks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [genre, setGenre] = useState("all");
  const [sort, setSort] = useState<Sort>("newest");
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState<any>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  useEffect(() => {
    if (adminAccess !== "allowed") return;
    return onSnapshot(
      query(collection(db, "books"), orderBy("createdAt", "desc"), limit(100)),
      (snapshot) => {
        const records = snapshot.docs.map((item) => ({ id: item.id, ...item.data() }));
        setBooks(records); setCursor(snapshot.docs[snapshot.docs.length - 1] || null); setHasMore(snapshot.size === 100); setLoading(false); setError("");
      },
      (loadError) => { setError(loadError.message || "Could not load books."); setLoading(false); },
    );
  }, [adminAccess]);

  const loadMore = async () => {
    if (!cursor || loadingMore || !hasMore) return;
    setLoadingMore(true); setError("");
    try {
      const snapshot = await getDocs(query(collection(db, "books"), orderBy("createdAt", "desc"), startAfter(cursor), limit(100)));
      setBooks((current) => [...current, ...snapshot.docs.map((item) => ({ id: item.id, ...item.data() }))]);
      setCursor(snapshot.docs[snapshot.docs.length - 1] || cursor);
      setHasMore(snapshot.size === 100);
    } catch (loadError: any) { setError(loadError.message || "Could not load more books."); }
    finally { setLoadingMore(false); }
  };

  const visible = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    const matching = books.filter((book) => {
      const status = book.status || "draft";
      return (filter === "all" || status === filter)
        && (genre === "all" || (book.genre || "No genre") === genre)
        && (!needle || `${book.title || ""} ${book.authorName || book.author || ""}`.toLocaleLowerCase().includes(needle));
    });
    return matching.sort((a, b) => sort === "activity"
      ? (Number(b.readCount ?? b.readingCount ?? b.reads ?? 0) - Number(a.readCount ?? a.readingCount ?? a.reads ?? 0))
      : sort === "oldest"
        ? (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0)
        : (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
  }, [books, filter, genre, search, sort]);
  const genres = useMemo(() => [...new Set(books.map((book) => book.genre || "No genre"))].sort(), [books]);

  const archive = (book: any) => {
    const confirm = async () => {
      try {
        await updateDoc(doc(db, "books", book.id), {
          status: "removed", previousStatus: book.status || "draft", isPublished: false,
          featuredSlot: null, featuredAt: null, isFeatured: false,
          removedAt: serverTimestamp(), removedBy: auth.currentUser?.uid || "admin",
        });
        if (Platform.OS === "web") window.alert(`“${book.title || "Book"}” was removed from public listings. It can be restored from Removed.`);
        else Alert.alert("Book removed", `“${book.title || "Book"}” was removed from public listings. It can be restored from Removed.`);
      } catch (actionError: any) {
        if (Platform.OS === "web") window.alert(actionError?.message || "Could not remove this book.");
        else Alert.alert("Could not remove book", actionError?.message || "Try again.");
      }
    };
    if (Platform.OS === "web") { if (window.confirm(`Remove “${book.title || "Untitled"}” from public listings? The record is kept and can be restored.`)) void confirm(); }
    else Alert.alert("Remove book", `Remove “${book.title || "Untitled"}” from public listings? The record is kept and can be restored.`, [{ text: "Cancel", style: "cancel" }, { text: "Remove", style: "destructive", onPress: () => void confirm() }]);
  };

  const restore = async (book: any) => {
    try {
      const status = ["published", "draft", "submitted", "rejected"].includes(book.previousStatus) ? book.previousStatus : "draft";
      await updateDoc(doc(db, "books", book.id), { status, isPublished: status === "published", removedAt: null, removedBy: null, previousStatus: null, updatedAt: serverTimestamp() });
    } catch (actionError: any) {
      if (Platform.OS === "web") window.alert(actionError?.message || "Could not restore this book.");
      else Alert.alert("Could not restore book", actionError?.message || "Try again.");
    }
  };

  const dateText = (value: any) => value?.toDate ? value.toDate().toLocaleDateString("en-NG") : "Date unavailable";
  if (adminAccess !== "allowed") return <View style={styles.container}><ActivityIndicator color={theme.accent} style={{ marginTop: 70 }} /><Text style={styles.empty}>{adminAccess === "error" ? "Could not verify administrator access. Check your connection and retry." : "Verifying administrator access…"}</Text></View>;
  return <View style={styles.container}>
    <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)}><Ionicons name="chevron-back" size={22} color={theme.accent} /></TouchableOpacity>
      <View style={{ flex: 1 }}><Text style={styles.title}>BOOK MANAGEMENT</Text><Text style={styles.sub}>{books.length}{hasMore ? "+" : ""} books loaded</Text></View>
      <Ionicons name="library-outline" size={22} color={theme.accent} />
    </View>
    <View style={styles.search}><Ionicons name="search" size={17} color={theme.textMuted} /><TextInput value={search} onChangeText={setSearch} placeholder="Search loaded titles or authors" placeholderTextColor={theme.textMuted} style={styles.searchInput} /></View>
    <FlatList horizontal data={FILTERS} keyExtractor={(item) => item} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} renderItem={({ item }) => <TouchableOpacity onPress={() => setFilter(item)} style={[styles.filter, filter === item && styles.filterActive]}><Text style={[styles.filterText, filter === item && styles.filterTextActive]}>{item === "all" ? "All" : item}</Text></TouchableOpacity>} />
    <FlatList horizontal data={["all", ...genres]} keyExtractor={(item) => item} showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters} renderItem={({ item }) => <TouchableOpacity onPress={() => setGenre(item)} style={[styles.filter, genre === item && styles.filterActive]}><Text style={[styles.filterText, genre === item && styles.filterTextActive]}>{item === "all" ? "All genres" : item}</Text></TouchableOpacity>} />
    <View style={styles.sortRow}>{(["newest", "oldest", "activity"] as Sort[]).map((item) => <TouchableOpacity key={item} style={[styles.sortBtn, sort === item && styles.sortBtnActive]} onPress={() => setSort(item)}><Text style={[styles.filterText, sort === item && styles.filterTextActive]}>{item === "activity" ? "Most read" : item}</Text></TouchableOpacity>)}</View>
    {loading ? <ActivityIndicator color={theme.accent} style={{ marginTop: 36 }} /> : error ? <Text style={styles.error}>{error}</Text> : <FlatList
      data={visible} keyExtractor={(item) => item.id} contentContainerStyle={styles.list}
      ListEmptyComponent={<Text style={styles.empty}>No books match this filter.</Text>}
      ListFooterComponent={hasMore ? <TouchableOpacity style={styles.loadMore} onPress={() => void loadMore()} disabled={loadingMore}>{loadingMore ? <ActivityIndicator color={theme.accent} /> : <Text style={styles.loadMoreText}>Load next 100 books</Text>}</TouchableOpacity> : undefined}
      renderItem={({ item }) => {
        const status = item.status || "draft";
        return <View style={styles.card}>
          {item.coverUrl || item.cover ? <Image source={{ uri: item.coverUrl || item.cover }} style={styles.cover} /> : <View style={[styles.cover, styles.coverEmpty]}><Ionicons name="book-outline" size={22} color={theme.accent} /></View>}
          <View style={styles.info}>
            <Text style={styles.bookTitle} numberOfLines={2}>{item.title || "Untitled"}</Text>
            <Text style={styles.author} numberOfLines={1}>{item.authorName || item.author || "Unknown author"}</Text>
            <Text style={styles.meta}>{item.genre || "No genre"} · {dateText(item.createdAt)}</Text>
            {typeof (item.readCount ?? item.readingCount ?? item.reads) === "number" && <Text style={styles.meta}>{item.readCount ?? item.readingCount ?? item.reads} reads</Text>}
            <View style={styles.statusRow}><Text style={styles.status}>{status.toUpperCase()}</Text>{item.publishedAt ? <Text style={styles.meta}>Live {dateText(item.publishedAt)}</Text> : null}</View>
            <View style={styles.actions}>
              {status === "removed" ? <TouchableOpacity style={styles.restore} onPress={() => void restore(item)}><Ionicons name="refresh" size={14} color={theme.green} /><Text style={{ color: theme.green, fontWeight: "800", fontSize: 11 }}>Restore</Text></TouchableOpacity> : <TouchableOpacity style={styles.remove} onPress={() => archive(item)}><Ionicons name="archive-outline" size={14} color={theme.red} /><Text style={{ color: theme.red, fontWeight: "800", fontSize: 11 }}>Remove</Text></TouchableOpacity>}
            </View>
          </View>
        </View>;
      }}
    />}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingTop: 56, paddingBottom: 14, borderBottomWidth: 1, borderColor: t.ui2 }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontWeight: "900", fontSize: 13, letterSpacing: 1.5 }, sub: { color: t.textMuted, fontSize: 11, marginTop: 3 }, search: { flexDirection: "row", alignItems: "center", gap: 10, margin: 16, paddingHorizontal: 13, height: 44, borderRadius: 13, backgroundColor: t.ui, borderWidth: 1, borderColor: t.ui2 }, searchInput: { flex: 1, color: t.text, fontSize: 14 }, filters: { gap: 8, paddingHorizontal: 16, paddingBottom: 10 }, filter: { paddingHorizontal: 13, paddingVertical: 8, backgroundColor: t.ui, borderRadius: 18 }, filterActive: { backgroundColor: t.accent }, filterText: { textTransform: "capitalize", color: t.textMuted, fontSize: 11, fontWeight: "700" }, filterTextActive: { color: t.accentText }, sortRow: { flexDirection: "row", gap: 7, paddingHorizontal: 16, paddingBottom: 8 }, sortBtn: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 9, backgroundColor: t.ui }, sortBtnActive: { backgroundColor: t.accent }, list: { padding: 16, gap: 12, paddingBottom: 35 }, card: { flexDirection: "row", gap: 12, padding: 12, borderRadius: 16, backgroundColor: t.ui, borderWidth: 1, borderColor: t.ui2 }, cover: { width: 58, height: 82, borderRadius: 8, backgroundColor: t.ui2 }, coverEmpty: { justifyContent: "center", alignItems: "center" }, info: { flex: 1 }, bookTitle: { color: t.text, fontWeight: "800", fontSize: 14 }, author: { color: t.textMuted, fontSize: 12, marginTop: 3 }, meta: { color: t.textMuted, fontSize: 10, marginTop: 4 }, statusRow: { flexDirection: "row", gap: 8, alignItems: "center", marginTop: 6 }, status: { color: t.accent, fontSize: 9, fontWeight: "900" }, actions: { flexDirection: "row", marginTop: 8 }, remove: { flexDirection: "row", alignItems: "center", gap: 5 }, restore: { flexDirection: "row", alignItems: "center", gap: 5 }, loadMore: { alignItems: "center", padding: 14, backgroundColor: t.ui, borderRadius: 11 }, loadMoreText: { color: t.accent, fontSize: 12, fontWeight: "800" }, empty: { textAlign: "center", color: t.textMuted, padding: 32 }, error: { textAlign: "center", color: t.red, margin: 20 },
});

