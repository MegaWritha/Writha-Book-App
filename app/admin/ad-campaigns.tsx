import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Alert, FlatList, Platform, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { collection, doc, onSnapshot, serverTimestamp, updateDoc, writeBatch } from "firebase/firestore";
import { db } from "../../lib/firebase";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

type Inquiry = {
  id: string; userId: string; contactName: string; email: string; headline: string;
  description?: string; imageUrl?: string; destinationUrl: string; status: string; adId?: string;
};

export default function AdsScreen() {
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const router = useRouter();
  const [items, setItems] = useState<Inquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => onSnapshot(
    collection(db, "advertising_inquiries"),
    (snap) => {
      const pending = snap.docs
        .map((d) => ({ id: d.id, ...d.data() } as Inquiry))
        .filter((item) => item.status === "pending_review" || item.status === "approved_pending_payment")
        .sort((a, b) => String(b.id).localeCompare(String(a.id)));
      setItems(pending);
      setLoading(false);
    },
    (error) => {
      console.error("Could not load campaign requests", error);
      setLoading(false);
      Alert.alert("Could not load requests", "Check admin access and Firestore rules.");
    }
  ), []);

  const approve = async (item: Inquiry) => {
    if (!/^https?:\/\/[^\s]+$/i.test(item.destinationUrl || "")) {
      Alert.alert("Invalid destination", "This request needs a valid web link before approval.");
      return;
    }
    setBusyId(item.id);
    try {
      const batch = writeBatch(db);
      const adRef = doc(collection(db, "ads"));
      batch.set(adRef, {
        title: item.headline,
        body: item.description || "",
        imageUrl: item.imageUrl || "",
        linkUrl: item.destinationUrl,
        adType: "feed",
        isActive: false,
        approved: true,
        advertiserId: item.userId,
        inquiryId: item.id,
        impressions: 0,
        clicks: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, "advertising_inquiries", item.id), {
        status: "approved_pending_payment", adId: adRef.id, reviewedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error: any) {
      Alert.alert("Approval failed", error?.message || "Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const publishAfterPayment = async (item: Inquiry) => {
    if (!item.adId) return;
    setBusyId(item.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "ads", item.adId), { isActive: true, updatedAt: serverTimestamp() });
      batch.update(doc(db, "advertising_inquiries", item.id), {
        status: "active", paymentConfirmedAt: serverTimestamp(),
      });
      await batch.commit();
    } catch (error: any) {
      Alert.alert("Could not publish campaign", error?.message || "Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const reject = async (item: Inquiry) => {
    setBusyId(item.id);
    try {
      await updateDoc(doc(db, "advertising_inquiries", item.id), {
        status: "rejected",
        reviewedAt: serverTimestamp(),
      });
    } catch (error: any) {
      Alert.alert("Could not reject request", error?.message || "Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  return <View style={styles.screen}>
    <View style={styles.header}>
      <TouchableOpacity style={styles.back} onPress={() => safeBack(router)} accessibilityRole="button" accessibilityLabel="Go back">
        <Ionicons name="chevron-back" size={22} color={theme.accent} />
      </TouchableOpacity>
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>CAMPAIGN REVIEW</Text>
        <Text style={styles.subtitle}>Review requests, then publish after payment is confirmed</Text>
      </View>
      <View style={{ width: 40 }} />
    </View>

    {loading ? <ActivityIndicator color={theme.accent} style={{ marginTop: 40 }} /> : (
      <FlatList
        data={items}
        keyExtractor={(item) => item.id}
        contentContainerStyle={items.length ? styles.list : styles.emptyList}
        ListEmptyComponent={<View style={styles.empty}><Ionicons name="megaphone-outline" size={34} color={theme.textMuted} /><Text style={styles.emptyTitle}>No pending campaigns</Text><Text style={styles.subtitle}>New advertiser requests will appear here.</Text></View>}
        renderItem={({ item }) => <View style={styles.card}>
          <View style={styles.badge}><Text style={styles.badgeText}>{item.status === "pending_review" ? "PENDING REVIEW · FEED" : "APPROVED · PAYMENT PENDING"}</Text></View>
          <Text style={styles.cardTitle}>{item.headline}</Text>
          <Text style={styles.copy}>Submitted by {item.contactName} ({item.email})</Text>
          {!!item.description && <Text style={styles.description}>{item.description}</Text>}
          <Text style={styles.link} numberOfLines={2}>{item.destinationUrl}</Text>
          {!!item.imageUrl && <Text style={styles.copy}>Image: {item.imageUrl}</Text>}
          <Text style={styles.paymentNote}>{item.status === "pending_review" ? "Approval reserves the campaign but does not publish it. Confirm campaign dates and payment with the advertiser first." : "After confirming payment and dates with the advertiser, mark payment received to publish."}</Text>
          <View style={styles.actions}>
            <TouchableOpacity style={styles.reject} disabled={busyId === item.id} onPress={() => reject(item)}>
              <Text style={styles.rejectText}>Reject</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.approve} disabled={busyId === item.id} onPress={() => item.status === "pending_review" ? approve(item) : publishAfterPayment(item)}>
              {busyId === item.id ? <ActivityIndicator color={theme.accentText} /> : <Text style={styles.approveText}>{item.status === "pending_review" ? "Approve request" : "Payment received · Publish"}</Text>}
            </TouchableOpacity>
          </View>
        </View>}
      />
    )}
  </View>;
}

function makeStyles(t: any) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.bg },
    header: { paddingTop: 54, paddingHorizontal: 16, paddingBottom: 15, flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderBottomColor: t.border },
    back: { width: 40, height: 40, borderRadius: 12, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" },
    title: { color: t.accent, fontSize: 13, fontWeight: "900", letterSpacing: 1.5 },
    subtitle: { color: t.textMuted, fontSize: 12, lineHeight: 18, marginTop: 3 },
    list: { padding: 16, gap: 12, paddingBottom: 40 },
    emptyList: { flexGrow: 1 },
    empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 9, padding: 32 },
    emptyTitle: { color: t.text, fontSize: 17, fontWeight: "800" },
    card: { padding: 16, gap: 9, backgroundColor: t.ui, borderRadius: 18, borderWidth: 1, borderColor: t.border },
    badge: { alignSelf: "flex-start", backgroundColor: t.accentDim, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 },
    badgeText: { color: t.accent, fontSize: 9, fontWeight: "900", letterSpacing: 0.6 },
    cardTitle: { color: t.text, fontSize: 17, fontWeight: "900" },
    copy: { color: t.textMuted, fontSize: 12, lineHeight: 18 },
    description: { color: t.text, fontSize: 13, lineHeight: 19 },
    link: { color: t.accent, fontSize: 12, lineHeight: 18 },
    paymentNote: { color: t.textMuted, fontSize: 11, lineHeight: 16, padding: 10, backgroundColor: t.bg, borderRadius: 10 },
    actions: { flexDirection: "row", gap: 10, marginTop: 3 },
    reject: { minHeight: 44, minWidth: 90, alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: t.border, paddingHorizontal: 14 },
    rejectText: { color: t.textMuted, fontWeight: "800" },
    approve: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 12, backgroundColor: t.accent, paddingHorizontal: 14 },
    approveText: { color: t.accentText, fontWeight: "900" },
  });
}
