import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Image, Platform, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";
import { useAdminAccess } from "@/lib/useAdminAccess";

type TrendItem = { bookId: string; startDate?: string; endDate?: string };
const MAX_ITEMS = 10;

export default function TrendingBooksAdmin() {
  const router = useRouter();
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const adminAccess = useAdminAccess();
  const [books, setBooks] = useState<any[]>([]);
  const [items, setItems] = useState<TrendItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (adminAccess !== "allowed") return;
    const unsubBooks = onSnapshot(query(collection(db, "books"), where("status", "==", "published")), (snap) => setBooks(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => { setError(e.message); setLoading(false); });
    const unsubConfig = onSnapshot(doc(db, "homepageSettings", "trendingBooks"), (snap) => {
      const raw = snap.exists() ? snap.data().items : [];
      setItems(Array.isArray(raw) ? raw.filter((item: any) => typeof item?.bookId === "string").map((item: any) => ({ bookId: item.bookId, startDate: item.startDate || "", endDate: item.endDate || "" })) : []);
      setLoading(false);
    }, (e) => { setError(e.message); setLoading(false); });
    return () => { unsubBooks(); unsubConfig(); };
  }, [adminAccess]);

  const visibleBooks = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return books.filter((book) => !items.some((item) => item.bookId === book.id) && (!q || `${book.title || ""} ${book.authorName || book.author || ""}`.toLocaleLowerCase().includes(q)));
  }, [books, items, search]);
  const selectedBooks = useMemo(() => items.map((item) => ({ ...item, book: books.find((book) => book.id === item.bookId) })).filter((item) => item.book), [items, books]);

  const updateItem = (index: number, patch: Partial<TrendItem>) => setItems((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  const moveItem = (index: number, offset: number) => setItems((current) => {
    const nextIndex = index + offset;
    if (nextIndex < 0 || nextIndex >= current.length) return current;
    const copy = [...current]; [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]]; return copy;
  });
  const save = async () => {
    const validDate = (value?: string) => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`)));
    if (items.some((item) => !validDate(item.startDate) || !validDate(item.endDate) || (item.startDate && item.endDate && item.endDate < item.startDate))) {
      setError("Use valid YYYY-MM-DD dates, and make sure each end date is on or after its start date.");
      return;
    }
    setSaving(true); setError("");
    try {
      await setDoc(doc(db, "homepageSettings", "trendingBooks"), {
        items: items.slice(0, MAX_ITEMS), maxItems: MAX_ITEMS, updatedAt: serverTimestamp(), updatedBy: auth.currentUser?.uid || "",
      });
      if (Platform.OS === "web") window.alert("Trending books saved. The homepage will update automatically."); else Alert.alert("Saved", "Trending books updated on the homepage.");
    } catch (e: any) { setError(e.message || "Could not save trending books."); }
    finally { setSaving(false); }
  };

  const dateInput = (value: string | undefined, onChange: (text: string) => void, label: string) => <TextInput style={styles.dateInput} placeholder={`${label} (optional, YYYY-MM-DD)`} placeholderTextColor={theme.textMuted} value={value || ""} onChangeText={onChange} autoCapitalize="none" />;

  if (adminAccess !== "allowed") return <View style={styles.container}><ActivityIndicator color={theme.accent} style={{ marginTop: 70 }} /><Text style={styles.hint}>{adminAccess === "error" ? "Could not verify administrator access. Check your connection and retry." : "Verifying administrator access…"}</Text></View>;
  return <View style={styles.container}>
    <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)}><Ionicons name="chevron-back" size={22} color={theme.accent} /></TouchableOpacity>
      <View style={{ flex: 1 }}><Text style={styles.title}>TRENDING BOOKS</Text><Text style={styles.sub}>Choose up to {MAX_ITEMS} published books</Text></View>
      <TouchableOpacity style={styles.saveBtn} onPress={() => void save()} disabled={saving}>{saving ? <ActivityIndicator size="small" color={theme.accentText} /> : <Text style={styles.saveText}>Save</Text>}</TouchableOpacity>
    </View>
    {!!error && <Text style={styles.error}>{error}</Text>}
    {loading ? <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} /> : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <Text style={styles.section}>HOMEPAGE ORDER · {selectedBooks.length}/{MAX_ITEMS}</Text>
      {selectedBooks.length === 0 ? <Text style={styles.hint}>No books selected. Add a published book below.</Text> : selectedBooks.map((item, index) => <View key={item.bookId} style={styles.selected}>
        {item.book.coverUrl || item.book.cover ? <Image source={{ uri: item.book.coverUrl || item.book.cover }} style={styles.cover} /> : <View style={[styles.cover, styles.coverEmpty]}><Ionicons name="book-outline" size={20} color={theme.accent} /></View>}
        <View style={{ flex: 1 }}>
          <Text style={styles.bookTitle} numberOfLines={1}>{index + 1}. {item.book.title || "Untitled"}</Text>
          <Text style={styles.author} numberOfLines={1}>{item.book.authorName || item.book.author || "Unknown author"}</Text>
          {dateInput(item.startDate, (text) => updateItem(index, { startDate: text }), "Start")}
          {dateInput(item.endDate, (text) => updateItem(index, { endDate: text }), "End")}
        </View>
        <View style={styles.orderActions}>
          <TouchableOpacity onPress={() => moveItem(index, -1)} disabled={index === 0}><Ionicons name="chevron-up" size={19} color={index === 0 ? theme.textMuted : theme.accent} /></TouchableOpacity>
          <TouchableOpacity onPress={() => moveItem(index, 1)} disabled={index === selectedBooks.length - 1}><Ionicons name="chevron-down" size={19} color={index === selectedBooks.length - 1 ? theme.textMuted : theme.accent} /></TouchableOpacity>
          <TouchableOpacity onPress={() => setItems((current) => current.filter((entry) => entry.bookId !== item.bookId))}><Ionicons name="close-circle-outline" size={19} color={theme.red} /></TouchableOpacity>
        </View>
      </View>)}
      <Text style={[styles.section, { marginTop: 22 }]}>ADD A PUBLISHED BOOK</Text>
      <View style={styles.search}><Ionicons name="search" size={16} color={theme.textMuted} /><TextInput style={styles.searchInput} placeholder="Search title or author" placeholderTextColor={theme.textMuted} value={search} onChangeText={setSearch} /></View>
      {visibleBooks.slice(0, 50).map((book) => <TouchableOpacity key={book.id} style={styles.bookRow} disabled={items.length >= MAX_ITEMS} onPress={() => setItems((current) => [...current, { bookId: book.id }])}>
        {book.coverUrl || book.cover ? <Image source={{ uri: book.coverUrl || book.cover }} style={styles.coverSmall} /> : <View style={[styles.coverSmall, styles.coverEmpty]}><Ionicons name="book-outline" size={17} color={theme.accent} /></View>}
        <View style={{ flex: 1 }}><Text style={styles.bookTitle} numberOfLines={1}>{book.title || "Untitled"}</Text><Text style={styles.author} numberOfLines={1}>{book.authorName || book.author || "Unknown author"}</Text></View>
        <Ionicons name="add-circle" size={23} color={items.length >= MAX_ITEMS ? theme.textMuted : theme.accent} />
      </TouchableOpacity>)}
      {books.length === 0 && <Text style={styles.hint}>No published books are available to feature.</Text>}
    </ScrollView>}
  </View>;
}

const makeStyles = (t: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: t.bg }, header: { flexDirection: "row", alignItems: "center", gap: 11, paddingHorizontal: 16, paddingTop: 55, paddingBottom: 15, borderBottomWidth: 1, borderColor: t.ui2 }, back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" }, title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.4 }, sub: { color: t.textMuted, fontSize: 10, marginTop: 4 }, saveBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: t.accent }, saveText: { color: t.accentText, fontSize: 12, fontWeight: "900" }, content: { padding: 16, paddingBottom: 35 }, section: { color: t.accent, fontWeight: "900", letterSpacing: 1.4, fontSize: 10, marginBottom: 10 }, hint: { color: t.textMuted, fontSize: 12, paddingVertical: 14 }, selected: { flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 11, backgroundColor: t.ui, borderColor: t.ui2, borderWidth: 1, borderRadius: 14, marginBottom: 9 }, cover: { width: 44, height: 62, borderRadius: 6, backgroundColor: t.ui2 }, coverSmall: { width: 38, height: 52, borderRadius: 6, backgroundColor: t.ui2 }, coverEmpty: { justifyContent: "center", alignItems: "center" }, bookTitle: { color: t.text, fontSize: 12, fontWeight: "800" }, author: { color: t.textMuted, fontSize: 10, marginTop: 3 }, dateInput: { height: 31, marginTop: 5, paddingHorizontal: 8, color: t.text, backgroundColor: t.bg, borderRadius: 7, fontSize: 10 }, orderActions: { alignItems: "center", justifyContent: "space-around", gap: 8, minHeight: 70 }, search: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, backgroundColor: t.ui, height: 40, borderRadius: 10, marginBottom: 9 }, searchInput: { flex: 1, color: t.text, fontSize: 12 }, bookRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: t.ui, borderRadius: 12, padding: 9, marginBottom: 7 }, error: { color: t.red, padding: 12, fontSize: 12 },
});
