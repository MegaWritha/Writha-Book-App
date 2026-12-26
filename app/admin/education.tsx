import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

type BookRow = { id: string; title?: string; authorName?: string; genre?: string; price?: number; coverUrl?: string; cover?: string; subject?: string };
type MaterialRow = { id: string; bookId: string; title: string; authorName?: string; coverUrl?: string; subject?: string; status: "published" | "archived"; updatedAt?: any };

export default function EducationAdminScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const access = useAdminAccess();
  const [books, setBooks] = useState<BookRow[]>([]);
  const [materials, setMaterials] = useState<MaterialRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (access !== "allowed") return;
    let booksReady = false;
    let materialsReady = false;
    const finishLoading = () => { if (booksReady && materialsReady) setLoading(false); };
    const unsubBooks = onSnapshot(
      query(collection(db, "books"), where("status", "==", "published"), limit(200)),
      (snapshot) => { setBooks(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as BookRow))); booksReady = true; finishLoading(); },
      (reason) => { setError(reason.message); booksReady = true; finishLoading(); },
    );
    const unsubMaterials = onSnapshot(
      query(collection(db, "educational_materials"), orderBy("updatedAt", "desc"), limit(100)),
      (snapshot) => { setMaterials(snapshot.docs.map((item) => ({ id: item.id, ...item.data() } as MaterialRow))); materialsReady = true; finishLoading(); },
      (reason) => { setError(reason.message); materialsReady = true; finishLoading(); },
    );
    return () => { unsubBooks(); unsubMaterials(); };
  }, [access]);

  const eligibleBooks = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    const attached = new Set(materials.map((item) => item.bookId));
    return books.filter((book) => Number(book.price ?? 0) === 0 && !attached.has(book.id) &&
      (!term || `${book.title || ""} ${book.authorName || ""} ${book.genre || ""}`.toLocaleLowerCase().includes(term)));
  }, [books, materials, search]);

  const addMaterial = async (book: BookRow) => {
    const uid = auth.currentUser?.uid;
    if (!uid || Number(book.price ?? 0) !== 0) return;
    setSavingId(book.id); setError("");
    try {
      await setDoc(doc(db, "educational_materials", book.id), {
        bookId: book.id,
        title: book.title || "Untitled learning material",
        authorName: book.authorName || "Writha author",
        coverUrl: book.coverUrl || book.cover || "",
        subject: book.subject || book.genre || "General learning",
        level: "All levels",
        examination: "",
        topic: "",
        publicationType: "book",
        isFree: true,
        status: "published",
        createdBy: uid,
        updatedBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (reason: any) {
      setError(reason?.message || "Could not add this book to the learning library.");
    } finally { setSavingId(""); }
  };

  const setArchived = async (item: MaterialRow, archived: boolean) => {
    setSavingId(item.id); setError("");
    try {
      await updateDoc(doc(db, "educational_materials", item.id), {
        status: archived ? "archived" : "published",
        updatedBy: auth.currentUser?.uid || "",
        updatedAt: serverTimestamp(),
      });
    } catch (reason: any) {
      setError(reason?.message || "Could not update this learning material.");
    } finally { setSavingId(""); }
  };

  const confirmArchive = (item: MaterialRow) => {
    const archive = () => void setArchived(item, item.status === "published");
    if (Platform.OS === "web") {
      if (window.confirm(`${item.status === "published" ? "Remove" : "Restore"} “${item.title}” ${item.status === "published" ? "from" : "in"} the Education library?`)) archive();
    } else {
      Alert.alert(item.status === "published" ? "Remove learning material?" : "Restore learning material?", item.title, [
        { text: "Cancel", style: "cancel" },
        { text: item.status === "published" ? "Remove" : "Restore", onPress: archive },
      ]);
    }
  };

  if (access !== "allowed") return <View style={styles.screen}><ActivityIndicator color={theme.accent} style={{ marginTop: 80 }} /><Text style={styles.muted}>{access === "error" ? "Could not verify administrator access." : "Verifying administrator access…"}</Text></View>;

  return <View style={styles.screen}>
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityLabel="Back to admin dashboard"><Ionicons name="chevron-back" size={22} color={theme.accent} /></TouchableOpacity>
      <View style={{ flex: 1 }}><Text style={styles.title}>EDUCATION MATERIALS</Text><Text style={styles.sub}>Add free published books to the learning library</Text></View>
    </View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {loading ? <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} /> : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>IN THE LEARNING LIBRARY · {materials.filter((item) => item.status === "published").length}</Text>
      {materials.length === 0 ? <Text style={styles.muted}>No learning materials have been added yet.</Text> : materials.map((item) => <View key={item.id} style={styles.row}>
        {item.coverUrl ? <Image source={{ uri: item.coverUrl }} style={styles.cover} /> : <View style={[styles.cover, styles.coverFallback]}><Ionicons name="book-outline" size={18} color={theme.accent} /></View>}
        <View style={{ flex: 1 }}><Text style={styles.bookTitle} numberOfLines={2}>{item.title}</Text><Text style={styles.muted}>{item.subject || "General learning"} · {item.status}</Text></View>
        <TouchableOpacity disabled={savingId === item.id} onPress={() => confirmArchive(item)} style={styles.action} accessibilityLabel={item.status === "published" ? `Remove ${item.title}` : `Restore ${item.title}`}>
          {savingId === item.id ? <ActivityIndicator size="small" color={theme.accent} /> : <Text style={[styles.actionText, { color: item.status === "published" ? theme.red : theme.green }]}>{item.status === "published" ? "Remove" : "Restore"}</Text>}
        </TouchableOpacity>
      </View>)}

      <Text style={[styles.sectionTitle, { marginTop: 24 }]}>ADD A FREE PUBLISHED BOOK</Text>
      <View style={styles.search}><Ionicons name="search" size={16} color={theme.textMuted} /><TextInput value={search} onChangeText={setSearch} placeholder="Search title, author or genre" placeholderTextColor={theme.textMuted} style={styles.searchInput} /></View>
      {eligibleBooks.slice(0, 60).map((book) => <TouchableOpacity key={book.id} disabled={!!savingId} style={styles.row} onPress={() => void addMaterial(book)} accessibilityRole="button" accessibilityLabel={`Add ${book.title || "book"} to Education`}>
        {book.coverUrl || book.cover ? <Image source={{ uri: book.coverUrl || book.cover }} style={styles.cover} /> : <View style={[styles.cover, styles.coverFallback]}><Ionicons name="book-outline" size={18} color={theme.accent} /></View>}
        <View style={{ flex: 1 }}><Text style={styles.bookTitle} numberOfLines={2}>{book.title || "Untitled"}</Text><Text style={styles.muted}>{book.authorName || "Unknown author"} · Free</Text></View>
        {savingId === book.id ? <ActivityIndicator color={theme.accent} /> : <Ionicons name="add-circle-outline" size={23} color={theme.accent} />}
      </TouchableOpacity>)}
      {eligibleBooks.length === 0 && <Text style={styles.muted}>{search ? "No free published books match this search." : "No free published books are available to add."}</Text>}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: t.bg },
  header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 54, paddingBottom: 15, borderBottomWidth: 1, borderColor: t.border },
  back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" },
  title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.1 },
  sub: { color: t.textMuted, fontSize: 10, marginTop: 4 },
  content: { padding: 15, paddingBottom: 35 },
  sectionTitle: { color: t.accent, fontSize: 10, fontWeight: "900", letterSpacing: 1.3, marginBottom: 10 },
  row: { minHeight: 70, flexDirection: "row", alignItems: "center", gap: 11, padding: 9, marginBottom: 7, borderRadius: 12, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui },
  cover: { width: 39, height: 52, borderRadius: 6, backgroundColor: t.ui2 },
  coverFallback: { alignItems: "center", justifyContent: "center" },
  bookTitle: { color: t.text, fontSize: 12, fontWeight: "800" },
  muted: { color: t.textMuted, fontSize: 10, marginTop: 5 },
  search: { height: 40, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 11, borderRadius: 10, backgroundColor: t.ui, marginBottom: 9 },
  searchInput: { flex: 1, color: t.text, fontSize: 12 },
  action: { paddingHorizontal: 9, paddingVertical: 8 },
  actionText: { fontSize: 11, fontWeight: "800" },
  error: { color: t.red, margin: 12, fontSize: 12 },
});
