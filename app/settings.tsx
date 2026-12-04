import { safeBack } from "@/lib/navigation";
import React, { useState, useEffect } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Switch, Alert, StatusBar, ActivityIndicator, Platform
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { auth, db } from "@/lib/firebase";
import { doc, onSnapshot, updateDoc, deleteDoc, writeBatch } from "firebase/firestore";
import { signOut, deleteUser } from "firebase/auth";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useTheme } from "@/contexts/ThemeContext";
import { buildPublicProfile } from "@/lib/publicProfiles";

type SectionItem = {
  icon: string;
  label: string;
  type: "arrow" | "toggle";
  value?: boolean;
  onPress?: () => void;
  onToggle?: (val: boolean) => void;
};

type Section = {
  title: string;
  items: SectionItem[];
};

export default function SettingsScreen() {
  const router = useRouter();
  const user = auth.currentUser;
  const { isDark, colors, setNightMode } = useTheme();
  const styles = createStyles(colors, isDark);

  const [profile,        setProfile]        = useState<any>(null);
  const [loading,        setLoading]        = useState(true);
  const [notifications,  setNotifications]  = useState(true);
  const [privateAccount, setPrivateAccount] = useState(false);
  const [showActivity,   setShowActivity]   = useState(true);
  const [socialNotifications, setSocialNotifications] = useState(true);
  const [followerUpdates, setFollowerUpdates] = useState(true);
  const [eventNotifications, setEventNotifications] = useState(true);
  const [expandedSection, setExpandedSection] = useState<string | null>("APPEARANCE");

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(doc(db, "users", user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setProfile(data);
        setNotifications(data.notifications ?? true);
        setPrivateAccount(data.privateAccount ?? false);
        setShowActivity(data.showActivity ?? true);
        setSocialNotifications(data.socialNotifications ?? true);
        setFollowerUpdates(data.followerUpdates ?? true);
        setEventNotifications(data.eventNotifications ?? true);
      }
      setLoading(false);
    });
    return () => unsub();
  }, [user]);

  const updateSetting = async (field: string, value: boolean) => {
    if (!user) return;
    const batch = writeBatch(db);
    batch.update(doc(db, "users", user.uid), { [field]: value });
    if (field === "privateAccount" || field === "showActivity") {
      batch.set(doc(db, "publicProfiles", user.uid), buildPublicProfile(user.uid, { [field]: value }), { merge: true });
    }
    await batch.commit();
  };

  const handleLogout = async () => {
    const confirmed = Platform.OS === "web"
      ? window.confirm("Are you sure you want to log out?")
      : await new Promise<boolean>((resolve) =>
          Alert.alert("Log Out", "Are you sure you want to log out?", [
            { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
            { text: "Log Out", style: "destructive", onPress: () => resolve(true) },
          ])
        );

    if (!confirmed) return;

    try {
      await signOut(auth);
    } catch (e) {
      if (Platform.OS === "web") {
        window.alert("Could not log out. Please try again.");
      } else {
        Alert.alert("Error", "Could not log out. Please try again.");
      }
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed1 = Platform.OS === "web"
      ? window.confirm("This will permanently delete your account and all your data. This cannot be undone.")
      : await new Promise<boolean>((resolve) =>
          Alert.alert(
            "Delete Account",
            "This will permanently delete your account and all your data. This cannot be undone.",
            [
              { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
              { text: "Delete", style: "destructive", onPress: () => resolve(true) },
            ]
          )
        );

    if (!confirmed1) return;

    const confirmed2 = Platform.OS === "web"
      ? window.confirm("Are you absolutely sure? Your weaves, library, followers and all data will be gone forever.")
      : await new Promise<boolean>((resolve) =>
          Alert.alert(
            "Are you absolutely sure?",
            "Your weaves, library, followers and all data will be gone forever.",
            [
              { text: "No, Keep My Account", style: "cancel", onPress: () => resolve(false) },
              { text: "Yes, Delete Everything", style: "destructive", onPress: () => resolve(true) },
            ]
          )
        );

    if (!confirmed2) return;

    try {
      if (!user) return;
      await deleteDoc(doc(db, "users", user.uid));
      await deleteUser(user);
    } catch (e: any) {
      if (e.code === "auth/requires-recent-login") {
        const logoutNow = Platform.OS === "web"
          ? window.confirm("Session expired. Log out and log back in before deleting. Log out now?")
          : await new Promise<boolean>((resolve) =>
              Alert.alert(
                "Session Expired",
                "For security, please log out and log back in before deleting your account.",
                [
                  { text: "Log Out Now", onPress: () => resolve(true) },
                  { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
                ]
              )
            );
        if (logoutNow) await signOut(auth);
      } else {
        if (Platform.OS === "web") {
          window.alert("Could not delete account. Please try again.");
        } else {
          Alert.alert("Error", "Could not delete account. Please try again.");
        }
      }
    }
  };

  const sections: Section[] = [
    {
      title: "ACCOUNT",
      items: [
        { icon: "person-outline",      label: "Edit Profile",    type: "arrow", onPress: () => router.push("/edit-profile") },
        { icon: "lock-closed-outline", label: "Change Password", type: "arrow", onPress: () => router.push("/change-password") },
        { icon: "mail-outline",        label: "Change Email",    type: "arrow", onPress: () => router.push("/change-email") },
      ],
    },
    {
      title: "APPEARANCE",
      items: [
        {
          icon: "moon-outline", label: "Dark Mode", type: "toggle", value: isDark,
          onToggle: (val) => { setNightMode(val); updateSetting("darkMode", val); },
        },
      ],
    },
    {
      title: "YOUR WRITING & READING",
      items: [
        { icon: "create-outline", label: "Continue writing", type: "arrow", onPress: () => router.push("/drafts" as any) },
        { icon: "add-circle-outline", label: "Start a new book", type: "arrow", onPress: () => router.push("/write" as any) },
        { icon: "library-outline", label: "My library", type: "arrow", onPress: () => router.push("/(tabs)/library" as any) },
        { icon: "wallet-outline", label: "Wallet & earnings", type: "arrow", onPress: () => router.push("/profile/wallet" as any) },
      ],
    },
    {
      title: "NOTIFICATIONS",
      items: [
        {
          icon: "notifications-outline", label: "In-app Notifications", type: "toggle", value: notifications,
          onToggle: (val) => { setNotifications(val); updateSetting("notifications", val); },
        },
        {
          icon: "heart-outline", label: "Likes, comments & messages", type: "toggle", value: socialNotifications,
          onToggle: (val) => { setSocialNotifications(val); updateSetting("socialNotifications", val); },
        },
        {
          icon: "people-outline", label: "Follower updates", type: "toggle", value: followerUpdates,
          onToggle: (val) => { setFollowerUpdates(val); updateSetting("followerUpdates", val); },
        },
        {
          icon: "calendar-outline", label: "Activity updates", type: "toggle", value: eventNotifications,
          onToggle: (val) => { setEventNotifications(val); updateSetting("eventNotifications", val); },
        },
      ],
    },
    {
      title: "SOCIAL & SAFETY",
      items: [
        { icon: "chatbubbles-outline", label: "Chat preferences", type: "arrow", onPress: () => router.push("/settings/social" as any) },
        { icon: "shield-checkmark-outline", label: "Blocked users", type: "arrow", onPress: () => router.push("/blocked-users" as any) },
        {
          icon: "eye-off-outline", label: "Private Account", type: "toggle", value: privateAccount,
          onToggle: (val) => { setPrivateAccount(val); updateSetting("privateAccount", val); },
        },
        {
          icon: "radio-outline", label: "Show Activity Status", type: "toggle", value: showActivity,
          onToggle: (val) => { setShowActivity(val); updateSetting("showActivity", val); },
        },
      ],
    },
    {
      title: "SUPPORT",
      items: [
        { icon: "help-circle-outline",   label: "Help & FAQ",       type: "arrow", onPress: () => router.push("/help") },
        { icon: "document-text-outline", label: "Terms of Service", type: "arrow", onPress: () => router.push("/terms") },
        { icon: "lock-open-outline",     label: "Privacy Policy",   type: "arrow", onPress: () => router.push("/privacy-policy") },
      ],
    },
  ];

  if (loading) return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={[styles.loader, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    </GestureHandlerRootView>
  );

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
        <View style={[styles.container, { backgroundColor: colors.background }]}>
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />

        <View style={[styles.header, { backgroundColor: colors.background }]}>
          <TouchableOpacity onPress={() => safeBack(router)} style={[styles.backBtn, { backgroundColor: colors.surfaceSecondary }]}>
            <Ionicons name="chevron-back" size={24} color={colors.primary} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text }]}>Settings</Text>
          <View style={{ width: 40 }} />
        </View>

        <View style={[styles.profilePreview, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.avatarCircle, { backgroundColor: colors.surfaceSecondary, borderColor: colors.primary }]}>
            <Text style={[styles.avatarLetter, { color: colors.primary }]}>
              {profile?.firstName?.[0]?.toUpperCase() || "U"}
            </Text>
          </View>
          <View>
            <Text style={[styles.profileName, { color: colors.text }]}>
              {profile?.firstName} {profile?.lastName}
            </Text>
            <Text style={[styles.profileUsername, { color: colors.primary }]}>
              @{profile?.username || "thinker"}
            </Text>
          </View>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {sections.map((section) => {
            const expanded = expandedSection === section.title;
            return (
              <View key={section.title} style={styles.section}>
                <TouchableOpacity
                  style={[styles.sectionToggle, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  onPress={() => setExpandedSection(expanded ? null : section.title)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                >
                  <Text style={[styles.sectionTitle, { color: colors.primary }]}>{section.title}</Text>
                  <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={colors.primary} />
                </TouchableOpacity>
                {expanded && (
                  <View style={[styles.sectionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    {section.items.map((item, index) => (
                      <TouchableOpacity
                        key={item.label}
                        style={[styles.row, index < section.items.length - 1 && [styles.rowBorder, { borderBottomColor: colors.border }]]}
                        onPress={item.type !== "toggle" ? item.onPress : undefined}
                        activeOpacity={item.type === "toggle" ? 1 : 0.7}
                      >
                        <View style={styles.rowLeft}>
                          <View style={[styles.iconWrap, { backgroundColor: colors.surfaceSecondary }]}>
                            <Ionicons name={item.icon as any} size={18} color={colors.primary} />
                          </View>
                          <Text style={[styles.rowLabel, { color: colors.text }]}>{item.label}</Text>
                        </View>
                        {item.type === "toggle" ? (
                          <Switch value={item.value} onValueChange={item.onToggle} trackColor={{ false: colors.border, true: colors.primaryLight }} thumbColor={item.value ? colors.primary : colors.textMuted} />
                        ) : <Ionicons name="chevron-forward" size={18} color={colors.primary} />}
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
              </View>
            );
          })}

          {/* Danger zone rendered directly */}
          <View style={styles.section}>
            <TouchableOpacity
              style={[styles.sectionToggle, { backgroundColor: colors.surface, borderColor: colors.border }]}
              onPress={() => setExpandedSection(expandedSection === "DANGER ZONE" ? null : "DANGER ZONE")}
            >
              <Text style={[styles.sectionTitle, { color: colors.primary }]}>DANGER ZONE</Text>
              <Ionicons name={expandedSection === "DANGER ZONE" ? "chevron-up" : "chevron-down"} size={18} color={colors.primary} />
            </TouchableOpacity>
            {expandedSection === "DANGER ZONE" && <View style={[styles.sectionCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <TouchableOpacity
                style={[styles.row, styles.rowBorder]}
                onPress={handleLogout}
                activeOpacity={0.7}
              >
                <View style={styles.rowLeft}>
                    <View style={[styles.iconDanger, { backgroundColor: colors.surfaceSecondary }]}>
                    <Ionicons name="log-out-outline" size={18} color={colors.error} />
                  </View>
                  <Text style={styles.dangerLabel}>Log Out</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.error} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.row}
                onPress={handleDeleteAccount}
                activeOpacity={0.7}
              >
                <View style={styles.rowLeft}>
                    <View style={[styles.iconDanger, { backgroundColor: colors.surfaceSecondary }]}>
                    <Ionicons name="trash-outline" size={18} color={colors.error} />
                  </View>
                  <Text style={styles.dangerLabel}>Delete Account</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.error} />
              </TouchableOpacity>
            </View>}
          </View>

          <Text style={[styles.version, { color: colors.textMuted }]}>MegaWritha Limited • Writha v1.0.0</Text>
          <View style={{ height: 100 }} />
        </ScrollView>
      </View>
    </GestureHandlerRootView>
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>["colors"], isDark: boolean) => StyleSheet.create({
  container:       { flex: 1, backgroundColor: colors.background },
  loader:          { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: colors.background },
  header:          { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20 },
  backBtn:         { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, justifyContent: "center", alignItems: "center" },
  headerTitle:     { fontSize: 20, fontWeight: "800", color: colors.text },
  profilePreview:  { flexDirection: "row", alignItems: "center", marginHorizontal: 20, marginBottom: 20, backgroundColor: colors.surface, padding: 16, borderRadius: 16, gap: 14, borderWidth: 1, borderColor: colors.border },
  avatarCircle:    { width: 50, height: 50, borderRadius: 25, backgroundColor: colors.primary, justifyContent: "center", alignItems: "center", borderWidth: 2, borderColor: colors.primary },
  avatarLetter:    { fontSize: 22, fontWeight: "900", color: isDark ? "#21152A" : "#FFFFFF" },
  profileName:     { fontSize: 16, fontWeight: "800", color: colors.text },
  profileUsername: { color: colors.textMuted, marginTop: 2, fontSize: 13 },
  section:         { marginHorizontal: 20, marginBottom: 8 },
  sectionToggle:   { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 14, borderRadius: 14, borderWidth: 1 },
  sectionTitle:    { fontSize: 11, fontWeight: "800", color: colors.primary, letterSpacing: 1.1, marginLeft: 2 },
  sectionCard:     { backgroundColor: colors.surface, borderRadius: 16, overflow: "hidden", borderWidth: 1, borderColor: colors.border },
  row:             { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 16 },
  rowBorder:       { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLeft:         { flexDirection: "row", alignItems: "center", gap: 12 },
  iconWrap:        { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.surfaceSecondary, justifyContent: "center", alignItems: "center" },
  iconDanger:      { width: 34, height: 34, borderRadius: 10, backgroundColor: isDark ? "#3B1720" : "#FDECEC", justifyContent: "center", alignItems: "center" },
  rowLabel:        { fontSize: 15, color: colors.text, fontWeight: "600" },
  dangerLabel:     { fontSize: 15, color: colors.error, fontWeight: "600" },
  version:         { textAlign: "center", color: colors.textMuted, fontSize: 12, marginBottom: 10, fontWeight: "600" },
});
