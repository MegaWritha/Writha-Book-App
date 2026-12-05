import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, ScrollView, TouchableOpacity,
  TextInput, Image, StatusBar, ActivityIndicator,
  Platform, Alert, Modal, Pressable,
} from "react-native";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { auth, db } from "@/lib/firebase";
import {
  collection, query, where, onSnapshot,
  doc, serverTimestamp, getDoc, writeBatch,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";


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
      const confirmed = window.confirm(`${title}\n\n${message}`);
      if (confirmed) buttons.find((b) => b.style !== "cancel")?.onPress?.();
    }
  } else {
    Alert.alert(title, message, buttons as any);
  }
};

type FeaturedSlot = "hero" | "trending" | "editors_pick" | "new_arrival" | null;

const getFeaturedSlots = (THEME: ReturnType<typeof getScreenTheme>): { key: FeaturedSlot; label: string; icon: string; color: string; desc: string }[] => [
  { key: "hero",         label: "Featured Today", icon: "star",           color: THEME.accent,  desc: "Homepage feature banner" },
  { key: "trending",     label: "Trending",       icon: "trending-up",    color: THEME.red,     desc: "Trending section"   },
  { key: "editors_pick", label: "Editor's Pick",  icon: "ribbon",         color: THEME.purple,  desc: "Curated selection"  },
  { key: "new_arrival",  label: "New Arrival",    icon: "sparkles",       color: THEME.blue,    desc: "New books section"  },
];

export default function FeaturedScreen() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(getScreenTheme(isDark)), [isDark]);
  const FEATURED_SLOTS = useMemo(() => getFeaturedSlots(getScreenTheme(isDark)), [isDark]);
  const router = useRouter();

  const [loading,        setLoading]        = useState(true);
  const [authChecking,   setAuthChecking]   = useState(true);
  const [isAdmin,        setIsAdmin]        = useState(false);
  const [error,          setError]          = useState("");
  const [saving,         setSaving]         = useState(false);
  const [search,         setSearch]         = useState("");
  const [allBooks,       setAllBooks]       = useState<any[]>([]);
  const [featuredBooks,  setFeaturedBooks]  = useState<any[]>([]);
  const [selectedSlot,   setSelectedSlot]   = useState<FeaturedSlot>("hero");
  const [activeTab,      setActiveTab]      = useState<"featured" | "browse">("featured");
  const [previewBook,    setPreviewBook]    = useState<any | null>(null);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) return;
      if (!user) {
        setAuthChecking(false);
        setLoading(false);
        router.replace("/login" as any);
        return;
      }
      try {
        const profile = await getDoc(doc(db, "users", user.uid));
        if (!active) return;
        const authorized = profile.exists() && profile.data().isAdmin === true;
        setIsAdmin(authorized);
        setAuthChecking(false);
        if (!authorized) {
          setLoading(false);
          router.replace("/(tabs)" as any);
        }
      } catch (authError) {
        console.error("Could not verify featured-content access:", authError);
        if (active) {
          setError("We couldn't verify administrator access. Try again when connected.");
          setAuthChecking(false);
          setLoading(false);
        }
      }
    });
    return () => { active = false; unsubscribe(); };
  }, [router]);

  // ── LOAD PUBLISHED BOOKS ─────────────────────────────────────────
  useEffect(() => {
    if (!isAdmin) return;
    const unsub = onSnapshot(
      query(collection(db, "books"), where("status", "==", "published")),
      (snap) => {
        const books = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setAllBooks(books);
        setFeaturedBooks(books.filter((b: any) => b.featuredSlot));
        setError("");
        setLoading(false);
      },
      (loadError) => {
        console.error("Could not load published books for featuring:", loadError);
        setError("Published books could not be loaded. Check your connection and try again.");
        setLoading(false);
      }
    );
    return () => unsub();
  }, [isAdmin]);

  // ── FEATURE A BOOK ───────────────────────────────────────────────
  const featureBook = (book: any) => {
    if (isAdmin && selectedSlot) {
      setError("");
      setPreviewBook(book);
    }
  };

  const saveFeaturedBook = async () => {
    if (!isAdmin || !selectedSlot || !previewBook || saving) return;
    const slotLabel = FEATURED_SLOTS.find((slot) => slot.key === selectedSlot)?.label;
    setSaving(true);
    setError("");
    try {
      const batch = writeBatch(db);
      featuredBooks
        .filter((book) => book.featuredSlot === selectedSlot && book.id !== previewBook.id)
        .forEach((book) => batch.update(doc(db, "books", book.id), {
          featuredSlot: null,
          featuredAt: null,
          isFeatured: false,
        }));
      batch.update(doc(db, "books", previewBook.id), {
        featuredSlot: selectedSlot,
        featuredAt: serverTimestamp(),
        isFeatured: true,
      });
      await batch.commit();
      setPreviewBook(null);
      setActiveTab("featured");
      showAlert("Featured book updated", `“${previewBook.title}” is now in ${slotLabel}.`, [{ text: "OK" }]);
    } catch (saveError: any) {
      console.error("Could not update featured book:", saveError);
      setError("The featured book could not be saved. Check your connection and administrator access, then try again.");
    } finally {
      setSaving(false);
    }
  };

  // ── UNFEATURE A BOOK ─────────────────────────────────────────────
  const unfeatureBook = (book: any) => {
    showAlert(
      "Remove from Featured",
      `Remove "${book.title}" from featured?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: async () => {
              setSaving(true);
            try {
              const batch = writeBatch(db);
              const slotBooks = featuredBooks.filter((item) => item.featuredSlot === book.featuredSlot);
              (slotBooks.length ? slotBooks : [book]).forEach((item) => batch.update(doc(db, "books", item.id), {
                  featuredSlot: null,
                  featuredAt: null,
                  isFeatured: false,
                }));
              await batch.commit();
              showAlert("Removed from Featured", `“${book.title}” is no longer featured.`, [{ text: "OK" }]);
            } catch (e: any) {
              setError("The featured book could not be removed. Check your connection and administrator access, then try again.");
              showAlert("Error", e.message, [{ text: "OK" }]);
            } finally {
              setSaving(false);
            }
          },
        },
      ]
    );
  };

  const filteredBooks = allBooks.filter((b: any) =>
    b.title?.toLowerCase().includes(search.toLowerCase()) ||
    b.authorName?.toLowerCase().includes(search.toLowerCase())
  );

  if (loading || authChecking) return (
    <View style={styles.loader}>
      <ActivityIndicator size="large" color={THEME.accent} />
    </View>
  );

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* HEADER */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={THEME.accent} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>FEATURED BOOKS</Text>
        <View style={{ width: 40 }} />
      </View>

      {/* TABS */}
      <View style={styles.tabRow}>
        {(["featured", "browse"] as const).map((tab) => (
          <TouchableOpacity
            key={tab}
            style={[styles.tab, activeTab === tab && styles.tabActive]}
            onPress={() => setActiveTab(tab)}
          >
            <Text style={[styles.tabTxt, activeTab === tab && styles.tabTxtActive]}>
              {tab === "featured" ? "⭐  Currently Featured" : "📚  Browse & Add"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {!!error && (
        <View style={styles.errorBanner}>
          <Ionicons name="alert-circle-outline" size={18} color={THEME.red} />
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}

      {/* ── FEATURED TAB ── */}
      {activeTab === "featured" && (
        <FlatList
          data={FEATURED_SLOTS}
          keyExtractor={(item) => item.key || "null"}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={({ item: slot }) => {
            const featured = featuredBooks.find((b) => b.featuredSlot === slot.key);
            return (
              <View style={[styles.slotCard, { borderColor: slot.color + "30" }]}>
                {/* Slot header */}
                <View style={styles.slotHeader}>
                  <View style={[styles.slotIconCircle, { backgroundColor: slot.color + "20" }]}>
                    <Ionicons name={slot.icon as any} size={18} color={slot.color} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.slotTitle, { color: slot.color }]}>{slot.label}</Text>
                    <Text style={styles.slotDesc}>{slot.desc}</Text>
                  </View>
                  {featured && (
                    <TouchableOpacity onPress={() => unfeatureBook(featured)}>
                      <Ionicons name="close-circle" size={22} color={THEME.red} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Featured book or empty */}
                {featured ? (
                  <View style={styles.featuredBookRow}>
                    {featured.coverUrl || featured.cover ? (
                      <Image source={{ uri: featured.coverUrl || featured.cover }} style={styles.featuredCover} />
                    ) : (
                      <View style={[styles.featuredCover, styles.coverPlaceholder]}>
                        <MaterialCommunityIcons name="book-open-page-variant" size={22} color={THEME.purple} />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.featuredTitle} numberOfLines={2}>{featured.title}</Text>
                      <Text style={styles.featuredAuthor}>{featured.authorName}</Text>
                      <View style={[styles.activeBadge, { backgroundColor: THEME.green + "20" }]}>
                        <View style={[styles.activeDot, { backgroundColor: THEME.green }]} />
                        <Text style={[styles.activeTxt, { color: THEME.green }]}>Live</Text>
                      </View>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.emptySlot}
                    onPress={() => { setSelectedSlot(slot.key); setActiveTab("browse"); }}
                  >
                    <Ionicons name="add-circle-outline" size={20} color={slot.color} />
                    <Text style={[styles.emptySlotTxt, { color: slot.color }]}>
                      Add a book to this slot
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          }}
        />
      )}

      {/* ── BROWSE TAB ── */}
      {activeTab === "browse" && (
        <View style={{ flex: 1 }}>
          {/* Slot selector */}
          <View style={styles.slotSelector}>
            <Text style={styles.slotSelectorLabel}>FEATURING IN:</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={styles.slotPillRow}>
                {FEATURED_SLOTS.map((slot) => (
                  <TouchableOpacity
                    key={slot.key}
                    style={[styles.slotPill, {
                      backgroundColor: selectedSlot === slot.key ? slot.color : THEME.ui,
                      borderColor:     selectedSlot === slot.key ? slot.color : THEME.ui2,
                    }]}
                    onPress={() => setSelectedSlot(slot.key)}
                  >
                    <Text style={[styles.slotPillTxt, {
                      color: selectedSlot === slot.key ? "#000" : THEME.textMuted,
                    }]}>
                      {slot.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </ScrollView>
          </View>

          {/* Search */}
          <View style={styles.searchRow}>
            <Ionicons name="search-outline" size={16} color={THEME.textMuted} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search books or authors..."
              placeholderTextColor={THEME.textMuted}
              value={search}
              onChangeText={setSearch}
            />
          </View>

          <FlatList
            data={filteredBooks}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ padding: 16, gap: 10 }}
            renderItem={({ item }) => {
              const isAlreadyFeatured = !!item.featuredSlot;
              const isInSelectedSlot  = item.featuredSlot === selectedSlot;
              return (
                <View style={[styles.bookRow, isInSelectedSlot && { borderColor: THEME.accent + "50" }]}>
                  {item.coverUrl || item.cover ? (
                    <Image source={{ uri: item.coverUrl || item.cover }} style={styles.bookCover} />
                  ) : (
                    <View style={[styles.bookCover, styles.coverPlaceholder]}>
                      <MaterialCommunityIcons name="book-open-page-variant" size={20} color={THEME.purple} />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.bookTitle} numberOfLines={1}>{item.title}</Text>
                    <Text style={styles.bookAuthor}>{item.authorName}</Text>
                    {isAlreadyFeatured && (
                      <Text style={[styles.featuredTag, { color: THEME.accent }]}>
                        ⭐ In {FEATURED_SLOTS.find((s) => s.key === item.featuredSlot)?.label}
                      </Text>
                    )}
                  </View>
                  <TouchableOpacity
                    style={[styles.featureBtn, {
                      backgroundColor: isInSelectedSlot ? THEME.green : THEME.accent,
                    }]}
                    onPress={() => featureBook(item)}
                  >
                    <Text style={styles.featureBtnTxt}>
                      {isInSelectedSlot ? "Current" : "Preview"}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            }}
            ListEmptyComponent={
              <Text style={styles.emptyTxt}>No published books found</Text>
            }
          />
        </View>
      )}

      <Modal
        visible={!!previewBook}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!saving) setPreviewBook(null); }}
      >
        <View style={styles.previewOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => { if (!saving) setPreviewBook(null); }}
            accessibilityRole="button"
            accessibilityLabel="Close book preview"
          />
          {previewBook && (
            <View style={styles.previewCard}>
              <View style={styles.previewHeader}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.previewEyebrow}>HOMEPAGE PREVIEW</Text>
                  <Text style={styles.previewTitle}>Featured Today</Text>
                </View>
                <TouchableOpacity
                  onPress={() => !saving && setPreviewBook(null)}
                  style={styles.previewClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close preview"
                >
                  <Ionicons name="close" size={20} color={THEME.text} />
                </TouchableOpacity>
              </View>
              <View style={styles.previewBookRow}>
                {previewBook.coverUrl || previewBook.cover ? (
                  <Image source={{ uri: previewBook.coverUrl || previewBook.cover }} style={styles.previewCover} />
                ) : (
                  <View style={[styles.previewCover, styles.coverPlaceholder]}>
                    <MaterialCommunityIcons name="book-open-page-variant" size={26} color={THEME.purple} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.previewBookTitle}>{previewBook.title}</Text>
                  <Text style={styles.previewBookAuthor}>{previewBook.authorName || "Writha Author"}</Text>
                  <Text style={styles.previewBookStatus}>Published book · {slotLabelText(FEATURED_SLOTS, selectedSlot)}</Text>
                </View>
              </View>
              <Text style={styles.previewDescription}>
                This selection will appear on the homepage as soon as it is saved.
              </Text>
              {!!error && <Text style={styles.previewError}>{error}</Text>}
              <View style={styles.previewActions}>
                <TouchableOpacity
                  style={styles.previewCancel}
                  onPress={() => setPreviewBook(null)}
                  disabled={saving}
                  accessibilityRole="button"
                >
                  <Text style={styles.previewCancelText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.previewSave}
                  onPress={saveFeaturedBook}
                  disabled={saving}
                  accessibilityRole="button"
                >
                  {saving
                    ? <ActivityIndicator size="small" color={THEME.accentText} />
                    : <Text style={styles.previewSaveText}>Set as Featured</Text>}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </Modal>
    </View>
  );
}

function slotLabelText(slots: ReturnType<typeof getFeaturedSlots>, selected: FeaturedSlot) {
  return slots.find((slot) => slot.key === selected)?.label || "Featured slot";
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container:        { flex: 1, backgroundColor: THEME.bg },
  loader:           { flex: 1, backgroundColor: THEME.bg, justifyContent: "center", alignItems: "center" },
  header:           { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: THEME.ui2 },
  backBtn:          { width: 40, height: 40, borderRadius: 12, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  headerTitle:      { color: THEME.accent, fontSize: 14, fontWeight: "900", letterSpacing: 3 },
  tabRow:           { flexDirection: "row", margin: 16, backgroundColor: THEME.ui, borderRadius: 14, padding: 4, gap: 4 },
  tab:              { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: "center" },
  tabActive:        { backgroundColor: THEME.accent },
  tabTxt:           { color: THEME.textMuted, fontSize: 12, fontWeight: "800" },
  tabTxtActive:     { color: THEME.accentText },
  slotCard:         { backgroundColor: THEME.ui, borderRadius: 20, padding: 16, borderWidth: 1 },
  slotHeader:       { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 12 },
  slotIconCircle:   { width: 40, height: 40, borderRadius: 12, justifyContent: "center", alignItems: "center" },
  slotTitle:        { fontSize: 13, fontWeight: "900" },
  slotDesc:         { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  featuredBookRow:  { flexDirection: "row", gap: 12, alignItems: "center" },
  featuredCover:    { width: 50, height: 70, borderRadius: 8, borderWidth: 1, borderColor: THEME.ui2 },
  featuredTitle:    { color: THEME.text, fontSize: 13, fontWeight: "800" },
  featuredAuthor:   { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  activeBadge:      { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6, alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  activeDot:        { width: 6, height: 6, borderRadius: 3 },
  activeTxt:        { fontSize: 10, fontWeight: "800" },
  emptySlot:        { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 14, borderWidth: 1, borderStyle: "dashed", borderColor: THEME.ui2, borderRadius: 12 },
  emptySlotTxt:     { fontSize: 13, fontWeight: "700" },
  slotSelector:     { paddingHorizontal: 16, paddingVertical: 10 },
  slotSelectorLabel:{ color: THEME.accent, fontSize: 9, fontWeight: "900", letterSpacing: 2, marginBottom: 8 },
  slotPillRow:      { flexDirection: "row", gap: 8 },
  slotPill:         { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1 },
  slotPillTxt:      { fontSize: 11, fontWeight: "800" },
  searchRow:        { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginBottom: 4, backgroundColor: THEME.ui, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1, borderColor: THEME.ui2 },
  searchInput:      { flex: 1, color: THEME.text, fontSize: 14 },
  bookRow:          { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: THEME.ui, borderRadius: 16, padding: 12, borderWidth: 1, borderColor: THEME.ui2 },
  bookCover:        { width: 45, height: 65, borderRadius: 8 },
  bookTitle:        { color: THEME.text, fontSize: 13, fontWeight: "800" },
  bookAuthor:       { color: THEME.textMuted, fontSize: 11, marginTop: 2 },
  featuredTag:      { fontSize: 10, fontWeight: "700", marginTop: 4 },
  featureBtn:       { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  featureBtnTxt:    { color: THEME.accentText, fontWeight: "900", fontSize: 11 },
  emptyTxt:         { color: THEME.textMuted, fontSize: 13, textAlign: "center", marginTop: 40 },
  errorBanner:      { marginHorizontal: 16, marginBottom: 8, padding: 12, borderRadius: 12, flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: THEME.red + "12", borderWidth: 1, borderColor: THEME.red + "40" },
  errorText:        { color: THEME.red, fontSize: 12, lineHeight: 17, flex: 1 },
  coverPlaceholder:{ backgroundColor: THEME.ui2, alignItems: "center", justifyContent: "center" },
  previewOverlay:  { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(8, 12, 24, 0.62)", padding: 18 },
  previewCard:     { width: "100%", maxWidth: 480, borderRadius: 22, padding: 20, backgroundColor: THEME.bg, borderWidth: 1, borderColor: THEME.ui2 },
  previewHeader:   { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16 },
  previewEyebrow:  { color: THEME.purple, fontSize: 9, fontWeight: "900", letterSpacing: 1.5 },
  previewTitle:    { color: THEME.text, fontSize: 19, fontWeight: "900", marginTop: 3 },
  previewClose:    { width: 38, height: 38, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: THEME.ui },
  previewBookRow:  { flexDirection: "row", alignItems: "center", gap: 14, padding: 12, borderRadius: 16, backgroundColor: THEME.ui },
  previewCover:    { width: 72, height: 100, borderRadius: 10, borderWidth: 1, borderColor: THEME.ui2 },
  previewBookTitle:{ color: THEME.text, fontSize: 16, lineHeight: 21, fontWeight: "900" },
  previewBookAuthor:{ color: THEME.textMuted, fontSize: 13, marginTop: 5 },
  previewBookStatus:{ color: THEME.purple, fontSize: 10, fontWeight: "700", marginTop: 10 },
  previewDescription:{ color: THEME.textMuted, fontSize: 12, lineHeight: 18, marginTop: 14 },
  previewError:    { color: THEME.red, fontSize: 12, lineHeight: 17, marginTop: 10 },
  previewActions:  { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 18 },
  previewCancel:   { minHeight: 44, paddingHorizontal: 18, borderRadius: 12, justifyContent: "center", backgroundColor: THEME.ui },
  previewCancelText:{ color: THEME.text, fontWeight: "800", fontSize: 12 },
  previewSave:     { minHeight: 44, minWidth: 145, paddingHorizontal: 18, borderRadius: 12, justifyContent: "center", alignItems: "center", backgroundColor: THEME.accent },
  previewSaveText: { color: THEME.accentText, fontWeight: "900", fontSize: 12 },
});
