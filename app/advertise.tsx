import React, { useMemo, useState } from "react";
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView,
  StyleSheet, Text, TextInput, TouchableOpacity, View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { auth, db } from "../lib/firebase";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { safeBack } from "@/lib/navigation";

const emptyForm = { contactName: "", email: "", headline: "", description: "", imageUrl: "", destinationUrl: "" };
const validWebUrl = (value: string) => /^https?:\/\/[^\s]+$/i.test(value.trim());

export default function AdvertiseScreen() {
  const { isDark } = useTheme();
  const theme = getScreenTheme(isDark);
  const styles = useMemo(() => makeStyles(theme), [theme]);
  const router = useRouter();
  const [form, setForm] = useState(emptyForm);
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const set = (key: keyof typeof emptyForm, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const submit = async () => {
    const uid = auth.currentUser?.uid;
    if (!uid) {
      Alert.alert("Sign in required", "Sign in before submitting an advertising campaign.");
      return;
    }
    if (!form.contactName.trim() || !form.email.trim() || !form.headline.trim()) {
      Alert.alert("Missing details", "Add your name, email, and campaign headline.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      Alert.alert("Check your email", "Enter a valid email address so the team can contact you.");
      return;
    }
    if (!validWebUrl(form.destinationUrl)) {
      Alert.alert("Destination link required", "Use a full link beginning with https://.");
      return;
    }
    if (form.imageUrl.trim() && !validWebUrl(form.imageUrl)) {
      Alert.alert("Check the image link", "The image link must begin with https://.");
      return;
    }

    setSending(true);
    try {
      await addDoc(collection(db, "advertising_inquiries"), {
        userId: uid,
        contactName: form.contactName.trim(),
        email: form.email.trim(),
        headline: form.headline.trim(),
        description: form.description.trim(),
        imageUrl: form.imageUrl.trim(),
        destinationUrl: form.destinationUrl.trim(),
        placement: "feed",
        status: "pending_review",
        createdAt: serverTimestamp(),
      });
      setSubmitted(true);
    } catch (error) {
      console.error("Campaign submission failed", error);
      Alert.alert("Could not submit", "Please try again in a moment.");
    } finally {
      setSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={["top"]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconButton} accessibilityRole="button" accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={21} color={theme.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Promote on Writha</Text>
        <View style={{ width: 42 }} />
      </View>

      {submitted ? (
        <View style={styles.success}>
          <View style={styles.successIcon}><Ionicons name="checkmark" size={32} color={theme.accentText} /></View>
          <Text style={styles.title}>Request received</Text>
          <Text style={styles.copy}>Your campaign is waiting for admin review. It will not appear in the feed until it is approved and payment and dates are confirmed.</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={() => safeBack(router)}>
            <Text style={styles.primaryText}>Back to Writha</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <View style={styles.hero}>
              <Ionicons name="megaphone-outline" size={25} color={theme.accent} />
              <Text style={styles.title}>Reach readers and learners</Text>
              <Text style={styles.copy}>Request a sponsored feed placement for a book, club event, class, or research resource. Every campaign is reviewed before it runs.</Text>
            </View>

            <Text style={styles.sectionTitle}>Campaign details</Text>
            <Field label="Your name *" value={form.contactName} onChangeText={(v: string) => set("contactName", v)} placeholder="Name" styles={styles} theme={theme} />
            <Field label="Contact email *" value={form.email} onChangeText={(v: string) => set("email", v)} placeholder="you@example.com" keyboardType="email-address" styles={styles} theme={theme} />
            <Field label="Campaign headline *" value={form.headline} onChangeText={(v: string) => set("headline", v)} placeholder="Book, event, class, or research title" styles={styles} theme={theme} />
            <Field label="Description" value={form.description} onChangeText={(v: string) => set("description", v)} placeholder="What should readers know?" multiline styles={styles} theme={theme} />
            <Field label="Image URL (optional)" value={form.imageUrl} onChangeText={(v: string) => set("imageUrl", v)} placeholder="https://..." keyboardType="url" styles={styles} theme={theme} />
            <Field label="Destination link *" value={form.destinationUrl} onChangeText={(v: string) => set("destinationUrl", v)} placeholder="https://..." keyboardType="url" styles={styles} theme={theme} />

            <View style={styles.notice}>
              <Ionicons name="information-circle-outline" size={19} color={theme.accent} />
              <Text style={styles.noticeText}>Submitting is free and does not publish or charge for the campaign. Writha will contact you to confirm approval, schedule, and payment.</Text>
            </View>
            <TouchableOpacity style={[styles.primaryButton, sending && { opacity: 0.65 }]} disabled={sending} onPress={submit}>
              {sending ? <ActivityIndicator color={theme.accentText} /> : <Text style={styles.primaryText}>Submit for review</Text>}
            </TouchableOpacity>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

function Field({ label, value, onChangeText, placeholder, multiline, keyboardType, styles, theme }: any) {
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      style={[styles.input, multiline && styles.multiline]}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={theme.textMuted}
      multiline={multiline}
      keyboardType={keyboardType}
      autoCapitalize={keyboardType === "email-address" || keyboardType === "url" ? "none" : "sentences"}
      textAlignVertical={multiline ? "top" : "center"}
      maxLength={multiline ? 1000 : 200}
    />
  </View>;
}

function makeStyles(t: any) {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: t.bg },
    header: { minHeight: 54, paddingHorizontal: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: t.border },
    iconButton: { width: 42, height: 42, borderRadius: 13, backgroundColor: t.ui, alignItems: "center", justifyContent: "center" },
    headerTitle: { color: t.text, fontSize: 16, fontWeight: "800" },
    content: { padding: 18, paddingBottom: 36, gap: 14 },
    hero: { padding: 20, borderRadius: 20, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, gap: 9, marginBottom: 6 },
    title: { color: t.text, fontSize: 23, lineHeight: 29, fontWeight: "900" },
    copy: { color: t.textMuted, fontSize: 14, lineHeight: 21 },
    sectionTitle: { color: t.accent, fontSize: 12, fontWeight: "900", letterSpacing: 1, marginTop: 5 },
    field: { gap: 7 },
    label: { color: t.text, fontSize: 13, fontWeight: "700" },
    input: { minHeight: 48, paddingHorizontal: 14, borderRadius: 13, borderWidth: 1, borderColor: t.border, backgroundColor: t.ui, color: t.text, fontSize: 14 },
    multiline: { minHeight: 100, paddingTop: 13 },
    notice: { flexDirection: "row", gap: 10, padding: 14, borderRadius: 14, backgroundColor: t.ui, borderWidth: 1, borderColor: t.border, alignItems: "flex-start" },
    noticeText: { flex: 1, color: t.textMuted, fontSize: 12, lineHeight: 18 },
    primaryButton: { minHeight: 50, borderRadius: 14, backgroundColor: t.accent, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, marginTop: 4 },
    primaryText: { color: t.accentText, fontSize: 14, fontWeight: "900" },
    success: { flex: 1, padding: 28, alignItems: "center", justifyContent: "center", gap: 14 },
    successIcon: { width: 64, height: 64, borderRadius: 22, backgroundColor: t.accent, alignItems: "center", justifyContent: "center" },
  });
}
