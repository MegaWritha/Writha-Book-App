import { safeBack } from "@/lib/navigation";
import React, { useEffect, useState, useMemo } from "react";
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  StatusBar, ActivityIndicator, Platform, Alert, ScrollView, Modal, TextInput,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { db } from "@/lib/firebase";
import {
  collection, query, onSnapshot, where,
  updateDoc, deleteDoc, doc, serverTimestamp, addDoc, writeBatch,
} from "firebase/firestore";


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

type ReportStatus = "pending" | "resolved" | "dismissed";
type ReportType   = "all" | "book" | "comment" | "user" | "post" | "article" | "research" | "activity";

const getStatusTabs = (THEME: ReturnType<typeof getScreenTheme>): { key: ReportStatus; label: string; color: string }[] => [
  { key: "pending",   label: "Pending",   color: THEME.accent },
  { key: "resolved",  label: "Resolved",  color: THEME.green  },
  { key: "dismissed", label: "Dismissed", color: THEME.textMuted },
];

const TYPE_FILTERS: { key: ReportType; label: string; icon: string }[] = [
  { key: "all",     label: "All",      icon: "list"              },
  { key: "book",    label: "Books",    icon: "book-outline"      },
  { key: "comment", label: "Comments", icon: "chatbubble-outline" },
  { key: "user",    label: "Users",    icon: "person-outline"    },
  { key: "post",    label: "Posts",    icon: "newspaper-outline" },
  { key: "article", label: "Articles", icon: "document-text-outline" },
  { key: "research", label: "Research", icon: "flask-outline" },
  { key: "activity", label: "Activities", icon: "calendar-outline" },
];

export default function ReportsScreen() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const STATUS_TABS = useMemo(() => getStatusTabs(THEME), [isDark]);
  const router = useRouter();

  const [loading,      setLoading]      = useState(true);
  const [reports,      setReports]      = useState<any[]>([]);
  const [statusFilter, setStatusFilter] = useState<ReportStatus>("pending");
  const [typeFilter,   setTypeFilter]   = useState<ReportType>("all");
  const [counts,       setCounts]       = useState({ pending: 0, resolved: 0, dismissed: 0 });
  const [resolvingReport, setResolvingReport] = useState<any>(null);
  const [moderationReason, setModerationReason] = useState("");

  // ── LOAD REPORTS ─────────────────────────────────────────────────
  useEffect(() => {
    // Load counts for all statuses
    const unsubCounts: (() => void)[] = [];
    (["pending", "resolved", "dismissed"] as ReportStatus[]).forEach((status) => {
      unsubCounts.push(onSnapshot(
        query(collection(db, "reports"), where("status", "==", status)),
        (snap) => setCounts((c) => ({ ...c, [status]: snap.size })),
        () => setLoading(false)
      ));
    });

    return () => unsubCounts.forEach((u) => u());
  }, []);

  useEffect(() => {
    setLoading(true);
    const q = query(
      collection(db, "reports"),
      where("status", "==", statusFilter)
    );

    const unsub = onSnapshot(q, (snap) => {
      let docs = snap.docs.map((d) => ({ id: d.id, ...d.data() })) as any[];
      // Filter by type client-side
      if (typeFilter !== "all") {
        docs = docs.filter((r) => r.contentType === typeFilter);
      }
      // Sort by newest first
      docs.sort((a, b) => {
        const aTime = a.createdAt?.toDate?.()?.getTime() || 0;
        const bTime = b.createdAt?.toDate?.()?.getTime() || 0;
        return bTime - aTime;
      });
      setReports(docs);
      setLoading(false);
    });

    return () => unsub();
  }, [statusFilter, typeFilter]);

  // ── RESOLVE REPORT ───────────────────────────────────────────────
  const handleResolve = (report: any) => {
    setModerationReason("");
    setResolvingReport(report);
  };

  const confirmResolve = async () => {
    const report = resolvingReport;
    const reason = moderationReason.trim();
    if (!report || reason.length < 8) {
      showAlert("Add a reason", "Please explain the rule issue in at least 8 characters.", [{ text: "OK" }]);
      return;
    }
    try {
      const batch = writeBatch(db);
      const reportRef = doc(db, "reports", report.id);
      batch.update(reportRef, { status: "resolved", resolvedAt: serverTimestamp(), moderationReason: reason });
      if (report.contentType === "user") {
        batch.update(doc(db, "users", report.contentId), { isBanned: true });
      } else if (report.contentType === "activity") {
        batch.update(doc(db, "learningEvents", report.contentId), { status: "removed", moderationReason: reason, updatedAt: serverTimestamp() });
      } else {
        const colMap: Record<string, string> = { book: "books", comment: "comments", post: "feed", article: "articles", research: "research", discussion: "discussions", weave: "weaves" };
        const col = colMap[report.contentType];
        if (col) batch.delete(doc(db, col, report.contentId));
        if (report.feedId && report.feedId !== report.contentId) batch.delete(doc(db, "feed", report.feedId));
      }
      const notifiedUserId = report.contentType === "user" ? report.contentId : report.authorId;
      if (notifiedUserId) {
        const notifRef = doc(collection(db, "users", notifiedUserId, "notifications"));
        batch.set(notifRef, {
          type: "content_moderated",
          message: report.contentType === "user"
            ? `Your account has been restricted after moderator review. Reason: ${reason}`
            : `Your ${report.contentType || "content"} was removed after moderator review. Reason: ${reason}`,
          relatedId: report.contentId,
          read: false,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      setResolvingReport(null);
    } catch (e: any) {
      showAlert("Could not remove content", e.message || "Please try again.", [{ text: "OK" }]);
    }
  };

  // ── DISMISS REPORT ───────────────────────────────────────────────
  const handleDismiss = (report: any) => {
    showAlert(
      "Dismiss Report",
      "Dismiss this report? The content will remain live.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Dismiss",
          style: "destructive",
          onPress: async () => {
            try {
              await updateDoc(doc(db, "reports", report.id), {
                status:      "dismissed",
                dismissedAt: serverTimestamp(),
              });
            } catch (e: any) {
              showAlert("Error", e.message, [{ text: "OK" }]);
            }
          },
        },
      ]
    );
  };

  // ── RENDER REPORT CARD ───────────────────────────────────────────
  const renderReport = ({ item }: { item: any }) => {
    const typeColor = item.contentType === "book"
      ? THEME.accent
      : item.contentType === "user"
      ? THEME.red
      : item.contentType === "comment"
      ? THEME.blue
      : THEME.purple;

    const timeAgo = (ts: any): string => {
      if (!ts?.toDate) return "";
      const diff  = Date.now() - ts.toDate().getTime();
      const mins  = Math.floor(diff / 60000);
      const hours = Math.floor(diff / 3600000);
      const days  = Math.floor(diff / 86400000);
      if (mins < 1)  return "Just now";
      if (mins < 60) return `${mins}m ago`;
      if (hours < 24) return `${hours}h ago`;
      return `${days}d ago`;
    };

    return (
      <View style={styles.card}>
        {/* Card header */}
        <View style={styles.cardHeader}>
          <View style={[styles.typeBadge, { backgroundColor: typeColor + "20", borderColor: typeColor + "40" }]}>
            <Text style={[styles.typeTxt, { color: typeColor }]}>
              {item.contentType?.toUpperCase() || "UNKNOWN"}
            </Text>
          </View>
          <Text style={styles.timeAgo}>{timeAgo(item.createdAt)}</Text>
          {item.reportCount > 1 && (
            <View style={[styles.countBadge, { backgroundColor: THEME.red + "20" }]}>
              <Ionicons name="flag" size={10} color={THEME.red} />
              <Text style={[styles.countTxt, { color: THEME.red }]}>
                {item.reportCount}x reported
              </Text>
            </View>
          )}
        </View>

        {/* Reason */}
        <Text style={styles.reason}>
          "{item.reason || item.message || "No reason provided"}"
        </Text>

        {/* Content preview */}
        {item.contentPreview ? (
          <View style={styles.contentPreview}>
            <Text style={styles.contentPreviewTxt} numberOfLines={2}>
              {item.contentPreview}
            </Text>
          </View>
        ) : null}

        {/* Reporter info */}
        <View style={styles.reporterRow}>
          <Ionicons name="person-outline" size={12} color={THEME.textMuted} />
          <Text style={styles.reporterTxt}>
            Reported by: {item.reporterName || item.reporterId || "Anonymous"}
          </Text>
        </View>

        {/* Actions */}
        {statusFilter === "pending" && (
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={styles.dismissBtn}
              onPress={() => handleDismiss(item)}
            >
              <Ionicons name="close-circle-outline" size={16} color={THEME.textMuted} />
              <Text style={styles.dismissTxt}>Dismiss</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.resolveBtn}
              onPress={() => handleResolve(item)}
            >
              <Ionicons name="shield-checkmark" size={16} color={THEME.accentText} />
              <Text style={styles.resolveTxt}>Resolve & Remove</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Resolved/dismissed badge */}
        {statusFilter !== "pending" && (
          <View style={[styles.resolvedBadge, {
            backgroundColor: statusFilter === "resolved" ? THEME.green + "15" : THEME.ui2,
          }]}>
            <Ionicons
              name={statusFilter === "resolved" ? "checkmark-circle" : "remove-circle"}
              size={14}
              color={statusFilter === "resolved" ? THEME.green : THEME.textMuted}
            />
            <Text style={[styles.resolvedTxt, {
              color: statusFilter === "resolved" ? THEME.green : THEME.textMuted,
            }]}>
              {statusFilter === "resolved" ? "Resolved — content removed" : "Dismissed — content kept"}
            </Text>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

      {/* HEADER */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backBtn}>
          <Ionicons name="chevron-back" size={22} color={THEME.accent} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>REPORTS</Text>
        {counts.pending > 0 && (
          <View style={styles.headerBadge}>
            <Text style={styles.headerBadgeTxt}>{counts.pending}</Text>
          </View>
        )}
      </View>

      {/* STATUS TABS */}
      <View style={styles.statusTabRow}>
        {STATUS_TABS.map((tab) => (
          <TouchableOpacity
            key={tab.key}
            style={[styles.statusTab, statusFilter === tab.key && {
              backgroundColor: tab.color,
              borderColor:     tab.color,
            }]}
            onPress={() => setStatusFilter(tab.key)}
          >
            <Text style={[styles.statusTabTxt, statusFilter === tab.key && { color: THEME.accentText }]}>
              {tab.label}
              {tab.key === "pending" && counts.pending > 0 ? ` (${counts.pending})` : ""}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* TYPE FILTERS */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.typeFilterRow}
      >
        {TYPE_FILTERS.map((f) => (
          <TouchableOpacity
            key={f.key}
            style={[styles.typePill, typeFilter === f.key && styles.typePillActive]}
            onPress={() => setTypeFilter(f.key)}
          >
            <Ionicons
              name={f.icon as any}
              size={12}
              color={typeFilter === f.key ? "#000" : THEME.textMuted}
            />
            <Text style={[styles.typePillTxt, typeFilter === f.key && { color: THEME.accentText }]}>
              {f.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {/* LIST */}
      {loading ? (
        <ActivityIndicator color={THEME.accent} style={{ marginTop: 40 }} />
      ) : reports.length === 0 ? (
        <View style={styles.empty}>
          <Text style={{ fontSize: 48 }}>🛡️</Text>
          <Text style={styles.emptyTitle}>No {statusFilter} reports</Text>
          <Text style={styles.emptyDesc}>
            {statusFilter === "pending"
              ? "The platform is clean — no reports need attention."
              : `No ${statusFilter} reports to show.`}
          </Text>
        </View>
      ) : (
        <FlatList
          data={reports}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          renderItem={renderReport}
        />
      )}

      <Modal visible={!!resolvingReport} transparent animationType="fade" onRequestClose={() => setResolvingReport(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.reasonModal}>
            <Text style={styles.reasonTitle}>Remove reported content?</Text>
            <Text style={styles.reasonHelp}>The author will receive this explanation. Include the rule problem and what needs to change.</Text>
            <TextInput
              value={moderationReason}
              onChangeText={setModerationReason}
              placeholder="Explain why this content is being removed"
              placeholderTextColor={THEME.textMuted}
              multiline
              maxLength={500}
              style={styles.reasonInput}
            />
            <View style={styles.reasonActions}>
              <TouchableOpacity style={styles.cancelReason} onPress={() => setResolvingReport(null)}><Text style={styles.dismissTxt}>Cancel</Text></TouchableOpacity>
              <TouchableOpacity style={styles.resolveBtn} onPress={confirmResolve}><Text style={styles.resolveTxt}>Remove & Notify</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container:       { flex: 1, backgroundColor: THEME.bg },
  header:          { flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: THEME.ui2, gap: 12 },
  backBtn:         { width: 40, height: 40, borderRadius: 12, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  headerTitle:     { flex: 1, color: THEME.accent, fontSize: 14, fontWeight: "900", letterSpacing: 3 },
  headerBadge:     { backgroundColor: THEME.red, borderRadius: 10, minWidth: 24, height: 24, justifyContent: "center", alignItems: "center", paddingHorizontal: 6 },
  headerBadgeTxt:  { color: "#fff", fontSize: 11, fontWeight: "900" },
  statusTabRow:    { flexDirection: "row", margin: 16, gap: 8 },
  statusTab:       { flex: 1, paddingVertical: 10, borderRadius: 12, alignItems: "center", backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.ui2 },
  statusTabTxt:    { color: THEME.textMuted, fontSize: 11, fontWeight: "800" },
  typeFilterRow:   { paddingHorizontal: 16, gap: 8, paddingBottom: 12 },
  typePill:        { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 20, backgroundColor: THEME.ui, borderWidth: 1, borderColor: THEME.ui2 },
  typePillActive:  { backgroundColor: THEME.accent, borderColor: THEME.accent },
  typePillTxt:     { color: THEME.textMuted, fontSize: 11, fontWeight: "700" },
  card:            { backgroundColor: THEME.ui, borderRadius: 20, padding: 16, borderWidth: 1, borderColor: THEME.ui2 },
  cardHeader:      { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 },
  typeBadge:       { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, borderWidth: 1 },
  typeTxt:         { fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  timeAgo:         { flex: 1, color: THEME.textMuted, fontSize: 10 },
  countBadge:      { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  countTxt:        { fontSize: 9, fontWeight: "900" },
  reason:          { color: THEME.text, fontSize: 13, fontStyle: "italic", lineHeight: 20, marginBottom: 10 },
  contentPreview:  { backgroundColor: THEME.bg, borderRadius: 10, padding: 10, marginBottom: 10, borderLeftWidth: 3, borderLeftColor: THEME.ui2 },
  contentPreviewTxt: { color: THEME.textMuted, fontSize: 12, lineHeight: 18 },
  reporterRow:     { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 12 },
  reporterTxt:     { color: THEME.textMuted, fontSize: 11 },
  actionRow:       { flexDirection: "row", gap: 10 },
  dismissBtn:      { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: THEME.ui2 },
  dismissTxt:      { color: THEME.textMuted, fontWeight: "800", fontSize: 12 },
  resolveBtn:      { flex: 2, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, paddingVertical: 11, borderRadius: 12, backgroundColor: THEME.red },
  resolveTxt:      { color: THEME.accentText, fontWeight: "900", fontSize: 12 },
  resolvedBadge:   { flexDirection: "row", alignItems: "center", gap: 6, padding: 10, borderRadius: 10 },
  resolvedTxt:     { fontSize: 12, fontWeight: "700" },
  empty:           { flex: 1, justifyContent: "center", alignItems: "center", gap: 12, marginTop: 80 },
  emptyTitle:      { color: THEME.text, fontSize: 16, fontWeight: "900" },
  emptyDesc:       { color: THEME.textMuted, fontSize: 13, textAlign: "center", paddingHorizontal: 32 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.65)", alignItems: "center", justifyContent: "center", padding: 20 },
  reasonModal: { width: "100%", maxWidth: 520, backgroundColor: THEME.ui, borderRadius: 20, borderWidth: 1, borderColor: THEME.ui2, padding: 20 },
  reasonTitle: { color: THEME.text, fontSize: 18, fontWeight: "900", marginBottom: 8 },
  reasonHelp: { color: THEME.textMuted, fontSize: 13, lineHeight: 19, marginBottom: 14 },
  reasonInput: { minHeight: 110, maxHeight: 180, borderWidth: 1, borderColor: THEME.ui2, borderRadius: 12, color: THEME.text, padding: 12, textAlignVertical: "top", marginBottom: 16 },
  reasonActions: { flexDirection: "row", gap: 10 },
  cancelReason: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: THEME.ui2 },
});
