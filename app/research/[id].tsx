import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState, useRef, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Image, ActivityIndicator, Animated, Dimensions,
  Platform, StatusBar, Share, TextInput,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { db, auth } from "@/lib/firebase";
import {
  doc, onSnapshot, collection, query, orderBy,
  addDoc, updateDoc, serverTimestamp, increment,
  arrayUnion, arrayRemove,
} from "firebase/firestore";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

const { width } = Dimensions.get("window");


const formatTime = (ts: any): string => {
  if (!ts) return "";
  const date = ts.toDate ? ts.toDate() : new Date(ts);
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60)     return "just now";
  if (diff < 3600)   return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400)  return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  return date.toLocaleDateString("en-NG", { month: "short", day: "numeric", year: "numeric" });
};

// ── MARKDOWN RENDERER ─────────────────────────────────────────────────────
const renderBody = (text: string, styles: any) => {
  if (!text) return null;
  return text.split("\n").map((line, i) => {
    if (line.startsWith("## ")) {
      return (
        <Text key={i} style={styles.bodyHeading}>
          {line.replace("## ", "")}
        </Text>
      );
    }
    if (line.startsWith("> ")) {
      return (
        <View key={i} style={styles.blockquoteWrap}>
          <View style={styles.blockquoteLine} />
          <Text style={styles.blockquoteText}>{line.replace("> ", "")}</Text>
        </View>
      );
    }
    if (line.startsWith("• ")) {
      return (
        <View key={i} style={styles.bulletRow}>
          <View style={styles.bulletDot} />
          <Text style={styles.bulletText}>{line.replace("• ", "")}</Text>
        </View>
      );
    }
    if (line.trim() === "") return <View key={i} style={{ height: 14 }} />;

    const parts = line.split(/(\*\*.*?\*\*|_.*?_)/g);
    return (
      <Text key={i} style={styles.bodyParagraph}>
        {parts.map((part, j) => {
          if (part.startsWith("**") && part.endsWith("**"))
            return <Text key={j} style={styles.boldText}>{part.slice(2, -2)}</Text>;
          if (part.startsWith("_") && part.endsWith("_"))
            return <Text key={j} style={styles.italicText}>{part.slice(1, -1)}</Text>;
          return part;
        })}
      </Text>
    );
  });
};

export default function ResearchDetailScreen() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const { id }  = useLocalSearchParams<{ id: string }>();
  const router  = useRouter();
  const insets  = useSafeAreaInsets();
  const uid     = auth.currentUser?.uid;
  const scrollY = useRef(new Animated.Value(0)).current;

  const [research,    setResearch]    = useState<any>(null);
  const [comments,    setComments]    = useState<any[]>([]);
  const [loading,     setLoading]     = useState(true);
  const [commentText, setCommentText] = useState("");
  const [posting,     setPosting]     = useState(false);
  const [liked,       setLiked]       = useState(false);
  const [activeTab,   setActiveTab]   = useState<"paper" | "comments">("paper");

  // ── LOAD RESEARCH ─────────────────────────────────────────────────
  useEffect(() => {
    if (!id) return;

    // Try feed collection first (has originalId pointing to research)
    const feedUnsub = onSnapshot(doc(db, "feed", id), (snap) => {
      if (snap.exists()) {
        const feedData = { id: snap.id, ...snap.data() } as any;

        // If there's an originalId, load the full research doc for body content
        if (feedData.originalId) {
          onSnapshot(doc(db, "research", feedData.originalId), (resSnap) => {
            if (resSnap.exists()) {
              const fullData = {
                ...feedData,
                ...resSnap.data(),
                id: snap.id, // keep feed id for comments/likes
                originalId: feedData.originalId,
              };
              setResearch(fullData);
              setLiked(fullData.likedBy?.includes(uid));
            } else {
              setResearch(feedData);
              setLiked(feedData.likedBy?.includes(uid));
            }
            setLoading(false);
          });
        } else {
          setResearch(feedData);
          setLiked(feedData.likedBy?.includes(uid));
          setLoading(false);
        }
      } else {
        // Try research collection directly
        onSnapshot(doc(db, "research", id), (resSnap) => {
          if (resSnap.exists()) {
            const data = { id: resSnap.id, ...resSnap.data() } as any;
            setResearch(data);
            setLiked(data.likedBy?.includes(uid));
          }
          setLoading(false);
        });
      }
    });

    return () => feedUnsub();
  }, [id, uid]);

  // ── LOAD COMMENTS ─────────────────────────────────────────────────
  useEffect(() => {
    if (!id) return;
    const q = query(
      collection(db, "feed", id, "comments"),
      orderBy("createdAt", "asc")
    );
    const unsub = onSnapshot(q, (snap) => {
      setComments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });
    return () => unsub();
  }, [id]);

  // ── LIKE ──────────────────────────────────────────────────────────
  const toggleLike = async () => {
    if (!uid || !id) return;
    try {
      setLiked(!liked);
      await updateDoc(doc(db, "feed", id), {
        likedBy:    liked ? arrayRemove(uid) : arrayUnion(uid),
        likesCount: increment(liked ? -1 : 1),
      });
    } catch (e) { console.error(e); }
  };

  // ── POST COMMENT ──────────────────────────────────────────────────
  const postComment = async () => {
    if (!commentText.trim() || !uid || !id) return;
    setPosting(true);
    try {
      await addDoc(collection(db, "feed", id, "comments"), {
        content:   commentText.trim(),
        userId:    uid,
        userName:  auth.currentUser?.displayName || "Scholar",
        userPhoto: auth.currentUser?.photoURL    || "",
        createdAt: serverTimestamp(),
      });
      await updateDoc(doc(db, "feed", id), { commentsCount: increment(1) });
      setCommentText("");
    } catch (e) { console.error(e); } finally { setPosting(false); }
  };

  // ── SHARE ─────────────────────────────────────────────────────────
  const handleShare = async () => {
    const url = `https://writha-book-app.vercel.app/research/${id}`;
    if (Platform.OS === "web") {
      if (navigator.share) {
        try { await navigator.share({ title: research?.title, url }); } catch (_) {}
      } else {
        await navigator.clipboard.writeText(url);
        window.alert("Link copied to clipboard!");
      }
      return;
    }
    try {
      await Share.share({
        title:   research?.title,
        message: Platform.OS === "android" ? `${research?.title}\n${url}` : research?.title,
        url,
      });
    } catch (e) { console.error(e); }
  };

  const headerBg = scrollY.interpolate({
    inputRange:  [0, 200],
    outputRange: [isDark ? "rgba(17,9,26,0)" : "rgba(251,249,253,0)", isDark ? "rgba(17,9,26,1)" : "rgba(251,249,253,1)"],
    extrapolate: "clamp",
  });

  if (loading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator color={THEME.cyan} size="large" />
        <Text style={styles.loadingTxt}>Loading research...</Text>
      </View>
    );
  }

  if (!research) {
    return (
      <View style={styles.loadingScreen}>
        <MaterialCommunityIcons name="flask-remove-outline" size={48} color={THEME.textMuted} />
        <Text style={styles.errorTxt}>Research not found</Text>
        <TouchableOpacity style={styles.backBtnLarge} onPress={() => safeBack(router)}>
          <Text style={styles.backBtnLargeTxt}>Go Back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const isPaid  = research.isPaid && research.price > 0;
  const canRead = !isPaid || research.userId === uid;

  // Body text — check all possible fields
  const bodyText =
    research.manualContent ||
    research.scriptContent ||
    research.body          ||
    research.fullContent   ||
    "";

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* FLOATING HEADER */}
      <Animated.View style={[
        styles.floatingHeader,
        { backgroundColor: headerBg, paddingTop: insets.top + 8 },
      ]}>
        <TouchableOpacity style={styles.floatingBack} onPress={() => safeBack(router)}>
          <Ionicons name="arrow-back" size={22} color={THEME.text} />
        </TouchableOpacity>
        <Text style={styles.floatingTitle} numberOfLines={1}>{research.title}</Text>
        <TouchableOpacity style={styles.floatingShare} onPress={handleShare}>
          <Ionicons name="share-social-outline" size={22} color={THEME.text} />
        </TouchableOpacity>
      </Animated.View>

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: false }
        )}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: 60 }}
      >
        {/* RESEARCH HERO */}
        <View style={[styles.researchHero, { paddingTop: insets.top + 60 }]}>
          <View style={styles.researchIconCircle}>
            <MaterialCommunityIcons name="flask" size={36} color={THEME.cyan} />
          </View>

          {research.fieldOfStudy || research.category ? (
            <View style={styles.fieldBadge}>
              <Text style={styles.fieldBadgeTxt}>
                {(research.fieldOfStudy || research.category).toUpperCase()}
              </Text>
            </View>
          ) : null}

          <Text style={styles.heroTitle}>{research.title}</Text>

          {research.institution ? (
            <View style={styles.institutionRow}>
              <Ionicons name="business-outline" size={13} color={THEME.textMuted} />
              <Text style={styles.institutionTxt}>{research.institution}</Text>
            </View>
          ) : null}

          {isPaid && (
            <View style={styles.paidBadge}>
              <Ionicons name="lock-closed" size={12} color={THEME.accentText} />
              <Text style={styles.paidBadgeTxt}>
                ₦{research.price?.toLocaleString()} — Premium
              </Text>
            </View>
          )}
        </View>

        {/* CONTENT */}
        <View style={styles.content}>

          {/* Author */}
          <TouchableOpacity
            style={styles.authorRow}
            onPress={() => router.push(`/profile/${research.userId}` as any)}
            activeOpacity={0.8}
          >
            {research.userPhoto ? (
              <Image source={{ uri: research.userPhoto }} style={styles.authorAvatar} />
            ) : (
              <View style={[styles.authorAvatar, styles.authorAvatarFallback]}>
                <Text style={styles.authorAvatarTxt}>
                  {(research.userName || "W")[0].toUpperCase()}
                </Text>
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.authorName}>{research.userName || "Scholar"}</Text>
              <Text style={styles.articleMeta}>
                {formatTime(research.createdAt)}
                {research.wordCount ? ` · ${research.wordCount} words` : ""}
              </Text>
            </View>
          </TouchableOpacity>

          <View style={styles.divider} />

          {/* TABS */}
          <View style={styles.tabsRow}>
            {[
              { key: "paper",    label: "Paper",    icon: "document-text-outline" },
              { key: "comments", label: "Comments", icon: "chatbubble-outline"    },
            ].map((tab) => (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tab, activeTab === tab.key && styles.tabActive]}
                onPress={() => setActiveTab(tab.key as any)}
              >
                <Ionicons
                  name={tab.icon as any}
                  size={14}
                  color={activeTab === tab.key ? THEME.accentText : THEME.textMuted}
                />
                <Text style={[
                  styles.tabTxt,
                  activeTab === tab.key && styles.tabTxtActive,
                ]}>
                  {tab.label}
                  {tab.key === "comments" && comments.length > 0
                    ? ` (${comments.length})` : ""}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* ── PAPER TAB ── */}
          {activeTab === "paper" && (
            <View>
              {/* Abstract */}
              {(research.abstract || research.summary) && (
                <View style={styles.abstractCard}>
                  <Text style={styles.abstractLabel}>ABSTRACT</Text>
                  <Text style={styles.abstractTxt}>
                    {research.abstract || research.summary}
                  </Text>
                </View>
              )}

              {/* PAYWALL */}
              {!canRead ? (
                <View style={styles.paywallCard}>
                  <MaterialCommunityIcons name="lock-outline" size={36} color={THEME.cyan} />
                  <Text style={styles.paywallTitle}>Premium Research</Text>
                  <Text style={styles.paywallSub}>
                    Purchase to read the full paper
                  </Text>
                  <TouchableOpacity
                    style={styles.purchaseBtn}
                    onPress={() => router.push({ pathname: "/checkout", params: { id: research.id, type: "research" } } as any)}
                  >
                    <Ionicons name="cart-outline" size={18} color={THEME.accentText} />
                    <Text style={styles.purchaseBtnTxt}>
                      Buy for ₦{research.price?.toLocaleString()}
                    </Text>
                  </TouchableOpacity>
                  {/* Preview first 300 chars */}
                  {bodyText ? (
                    <>
                      <View style={styles.divider} />
                      <Text style={styles.previewLabel}>PREVIEW</Text>
                      <Text style={styles.previewTxt}>
                        {bodyText.slice(0, 300)}...
                      </Text>
                    </>
                  ) : null}
                </View>
              ) : (
                /* FULL BODY */
                <View style={styles.bodyWrap}>
                  {bodyText
                    ? renderBody(bodyText, styles)
                    : (
                      <Text style={styles.noBodyTxt}>
                        No body content found for this research.
                      </Text>
                    )
                  }
                </View>
              )}

              {/* Tags */}
              {research.tags?.length > 0 && (
                <View style={styles.tagsRow}>
                  {research.tags.map((tag: string) => (
                    <View key={tag} style={styles.tagPill}>
                      <Text style={styles.tagPillTxt}>#{tag}</Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.divider} />

              {/* ACTION BAR */}
              <View style={styles.actionBar}>
                <TouchableOpacity style={styles.actionBtn} onPress={toggleLike}>
                  <Ionicons
                    name={liked ? "heart" : "heart-outline"}
                    size={22}
                    color={liked ? THEME.red : THEME.textMuted}
                  />
                  <Text style={[styles.actionTxt, liked && { color: THEME.red }]}>
                    {research.likesCount || 0}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionBtn}
                  onPress={() => setActiveTab("comments")}
                >
                  <Ionicons name="chatbubble-outline" size={21} color={THEME.textMuted} />
                  <Text style={styles.actionTxt}>
                    {research.commentsCount || 0}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.actionBtn} onPress={handleShare}>
                  <Ionicons name="share-social-outline" size={21} color={THEME.accent} />
                  <Text style={[styles.actionTxt, { color: THEME.accent }]}>Share</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.weaveBtn}
                  onPress={() => router.push({
                    pathname: "/weave/create",
                    params: {
                      bookId:     research.id,
                      bookTitle:  research.title,
                      authorName: research.userName || "",
                    },
                  } as any)}
                >
                  <MaterialCommunityIcons name="feather" size={15} color={THEME.accentText} />
                  <Text style={styles.weaveBtnTxt}>WEAVE</Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ── COMMENTS TAB ── */}
          {activeTab === "comments" && (
            <View style={styles.commentsSection}>
              {/* Comment input */}
              <View style={styles.commentInputRow}>
                {auth.currentUser?.photoURL ? (
                  <Image
                    source={{ uri: auth.currentUser.photoURL }}
                    style={styles.commentAvatar}
                  />
                ) : (
                  <View style={[styles.commentAvatar, styles.commentAvatarFallback]}>
                    <Text style={styles.commentAvatarTxt}>
                      {(auth.currentUser?.displayName || "W")[0].toUpperCase()}
                    </Text>
                  </View>
                )}
                <View style={styles.commentInputInner}>
                  <TextInput
                    style={styles.commentInput}
                    placeholder="Write a comment..."
                    placeholderTextColor={THEME.textMuted}
                    value={commentText}
                    onChangeText={setCommentText}
                    multiline
                    maxLength={500}
                    autoFocus
                  />
                  {commentText.trim().length > 0 && (
                    <TouchableOpacity onPress={postComment} disabled={posting}>
                      {posting
                        ? <ActivityIndicator size="small" color={THEME.accent} />
                        : <Ionicons name="send" size={18} color={THEME.accent} />
                      }
                    </TouchableOpacity>
                  )}
                </View>
              </View>

              {comments.length === 0 ? (
                <View style={styles.noComments}>
                  <Ionicons name="chatbubbles-outline" size={40} color={THEME.textMuted} />
                  <Text style={styles.noCommentsTxt}>No comments yet</Text>
                  <Text style={styles.noCommentsSubTxt}>
                    Be the first to share your thoughts
                  </Text>
                </View>
              ) : (
                comments.map((c) => (
                  <View key={c.id} style={styles.commentCard}>
                    {c.userPhoto ? (
                      <Image
                        source={{ uri: c.userPhoto }}
                        style={styles.commentCardAvatar}
                      />
                    ) : (
                      <View style={[styles.commentCardAvatar, styles.commentAvatarFallback]}>
                        <Text style={styles.commentAvatarTxt}>
                          {(c.userName || "W")[0].toUpperCase()}
                        </Text>
                      </View>
                    )}
                    <View style={styles.commentCardBody}>
                      <View style={styles.commentCardHeader}>
                        <Text style={styles.commentCardName}>
                          {c.userName || "Scholar"}
                        </Text>
                        <Text style={styles.commentCardTime}>
                          {formatTime(c.createdAt)}
                        </Text>
                      </View>
                      <Text style={styles.commentCardTxt}>{c.content}</Text>
                    </View>
                  </View>
                ))
              )}
            </View>
          )}
        </View>
      </Animated.ScrollView>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container:             { flex: 1, backgroundColor: THEME.bg },
  loadingScreen:         { flex: 1, backgroundColor: THEME.bg, justifyContent: "center", alignItems: "center", gap: 16 },
  loadingTxt:            { color: THEME.textMuted, fontSize: 14 },
  errorTxt:              { color: THEME.text, fontSize: 16, fontWeight: "700" },
  backBtnLarge:          { marginTop: 16, backgroundColor: THEME.accent, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 14 },
  backBtnLargeTxt:       { color: THEME.accentText, fontWeight: "900", fontSize: 14 },

  // Floating header
  floatingHeader:        { position: "absolute", top: 0, left: 0, right: 0, zIndex: 100, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 12 },
  floatingBack:          { width: 38, height: 38, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center" },
  floatingTitle:         { flex: 1, color: THEME.text, fontWeight: "800", fontSize: 14, marginHorizontal: 12 },
  floatingShare:         { width: 38, height: 38, borderRadius: 12, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center" },

  // Hero
  researchHero:          { backgroundColor: THEME.ui, paddingHorizontal: 24, paddingBottom: 32, alignItems: "center", borderBottomWidth: 1, borderBottomColor: THEME.border },
  researchIconCircle:    { width: 72, height: 72, borderRadius: 22, backgroundColor: THEME.cyan + "15", justifyContent: "center", alignItems: "center", marginBottom: 16, borderWidth: 1, borderColor: THEME.cyan + "30" },
  fieldBadge:            { backgroundColor: THEME.cyan + "15", paddingHorizontal: 12, paddingVertical: 5, borderRadius: 10, marginBottom: 12, borderWidth: 1, borderColor: THEME.cyan + "30" },
  fieldBadgeTxt:         { color: THEME.cyan, fontSize: 10, fontWeight: "900", letterSpacing: 1 },
  heroTitle:             { color: THEME.text, fontSize: 22, fontWeight: "900", lineHeight: 30, textAlign: "center", marginBottom: 12 },
  institutionRow:        { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
  institutionTxt:        { color: THEME.textMuted, fontSize: 13 },
  paidBadge:             { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: THEME.accent, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, marginTop: 16 },
  paidBadgeTxt:          { color: THEME.accentText, fontWeight: "900", fontSize: 12 },

  // Content
  content:               { paddingHorizontal: 20, paddingTop: 24 },
  authorRow:             { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 20 },
  authorAvatar:          { width: 44, height: 44, borderRadius: 14 },
  authorAvatarFallback:  { backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center" },
  authorAvatarTxt:       { color: THEME.accent, fontWeight: "900", fontSize: 16 },
  authorName:            { color: THEME.text, fontWeight: "800", fontSize: 15 },
  articleMeta:           { color: THEME.textMuted, fontSize: 12, marginTop: 2 },
  divider:               { height: 1, backgroundColor: THEME.border, marginVertical: 20 },

  // Tabs
  tabsRow:               { flexDirection: "row", backgroundColor: THEME.ui, borderRadius: 14, padding: 4, marginBottom: 24, borderWidth: 1, borderColor: THEME.border },
  tab:                   { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 10, borderRadius: 11 },
  tabActive:             { backgroundColor: THEME.accent },
  tabTxt:                { color: THEME.textMuted, fontWeight: "700", fontSize: 13 },
  tabTxtActive:          { color: THEME.accentText, fontWeight: "900" },

  // Abstract
  abstractCard:          { backgroundColor: THEME.cyan + "08", borderRadius: 16, padding: 18, marginBottom: 20, borderWidth: 1, borderColor: THEME.cyan + "20" },
  abstractLabel:         { color: THEME.cyan, fontSize: 9, fontWeight: "900", letterSpacing: 2, marginBottom: 10 },
  abstractTxt:           { color: THEME.textMuted, fontSize: 15, lineHeight: 24, fontStyle: "italic" },

  // Body
  bodyWrap:              { marginBottom: 24 },
  bodyParagraph:         { color: THEME.text, fontSize: 16, lineHeight: 28, marginBottom: 6 },
  bodyHeading:           { color: THEME.text, fontSize: 22, fontWeight: "900", lineHeight: 30, marginTop: 28, marginBottom: 14 },
  blockquoteWrap:        { flexDirection: "row", gap: 12, marginVertical: 14, paddingVertical: 4 },
  blockquoteLine:        { width: 3, backgroundColor: THEME.cyan, borderRadius: 2 },
  blockquoteText:        { color: THEME.textMuted, fontSize: 16, lineHeight: 26, fontStyle: "italic", flex: 1 },
  bulletRow:             { flexDirection: "row", gap: 10, alignItems: "flex-start", marginBottom: 8 },
  bulletDot:             { width: 6, height: 6, borderRadius: 3, backgroundColor: THEME.cyan, marginTop: 11 },
  bulletText:            { color: THEME.text, fontSize: 16, lineHeight: 26, flex: 1 },
  boldText:              { fontWeight: "900", color: THEME.text },
  italicText:            { fontStyle: "italic", color: THEME.textMuted },
  noBodyTxt:             { color: THEME.textMuted, fontSize: 14, fontStyle: "italic", textAlign: "center", paddingVertical: 40 },

  // Paywall
  paywallCard:           { backgroundColor: THEME.ui, borderRadius: 20, padding: 24, alignItems: "center", borderWidth: 1, borderColor: THEME.cyan + "30", gap: 10 },
  paywallTitle:          { color: THEME.text, fontSize: 18, fontWeight: "900" },
  paywallSub:            { color: THEME.textMuted, fontSize: 13, textAlign: "center" },
  purchaseBtn:           { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: THEME.accent, paddingHorizontal: 24, paddingVertical: 14, borderRadius: 14, marginTop: 8 },
  purchaseBtnTxt:        { color: THEME.accentText, fontWeight: "900", fontSize: 14 },
  previewLabel:          { color: THEME.textMuted, fontSize: 9, fontWeight: "900", letterSpacing: 2, alignSelf: "flex-start" },
  previewTxt:            { color: THEME.textMuted, fontSize: 14, lineHeight: 22 },

  // Tags
  tagsRow:               { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  tagPill:               { backgroundColor: THEME.ui, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10, borderWidth: 1, borderColor: THEME.border },
  tagPillTxt:            { color: THEME.textMuted, fontSize: 12 },

  // Actions
  actionBar:             { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  actionBtn:             { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: THEME.ui },
  actionTxt:             { color: THEME.textMuted, fontSize: 13, fontWeight: "700" },
  weaveBtn:              { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 12, backgroundColor: THEME.accent, marginLeft: "auto" },
  weaveBtnTxt:           { color: THEME.accentText, fontWeight: "900", fontSize: 11, letterSpacing: 1 },

  // Comments
  commentsSection:       { paddingTop: 8 },
  commentInputRow:       { flexDirection: "row", gap: 10, marginBottom: 24, alignItems: "flex-end" },
  commentAvatar:         { width: 36, height: 36, borderRadius: 11 },
  commentAvatarFallback: { backgroundColor: THEME.purple, justifyContent: "center", alignItems: "center" },
  commentAvatarTxt:      { color: THEME.accent, fontWeight: "900", fontSize: 13 },
  commentInputInner:     { flex: 1, flexDirection: "row", alignItems: "flex-end", backgroundColor: THEME.ui, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderWidth: 1, borderColor: THEME.border },
  commentInput:          { flex: 1, color: THEME.text, fontSize: 14, maxHeight: 100 },
  noComments:            { alignItems: "center", paddingVertical: 48, gap: 10 },
  noCommentsTxt:         { color: THEME.text, fontSize: 15, fontWeight: "700" },
  noCommentsSubTxt:      { color: THEME.textMuted, fontSize: 13 },
  commentCard:           { flexDirection: "row", gap: 10, marginBottom: 16 },
  commentCardAvatar:     { width: 36, height: 36, borderRadius: 11, flexShrink: 0 },
  commentCardBody:       { flex: 1, backgroundColor: THEME.ui, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: THEME.border },
  commentCardHeader:     { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  commentCardName:       { color: THEME.text, fontWeight: "800", fontSize: 13 },
  commentCardTime:       { color: THEME.textMuted, fontSize: 11 },
  commentCardTxt:        { color: THEME.text, fontSize: 14, lineHeight: 20 },
});
