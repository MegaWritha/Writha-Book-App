import { safeBack } from "@/lib/navigation";
import React, { useState, useEffect, useMemo } from "react";
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, Alert, StatusBar, ActivityIndicator, Image
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";
import { auth, db } from "@/lib/firebase";
import { doc, getDoc, onSnapshot, serverTimestamp, writeBatch } from "firebase/firestore";
import * as ImagePicker from "expo-image-picker";
import { buildPublicProfile } from "@/lib/publicProfiles";

export default function EditProfileScreen() {
  const router = useRouter();
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const user = auth.currentUser;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [username, setUsername] = useState("");
  const [originalUsername, setOriginalUsername] = useState("");
  const [bio, setBio] = useState("");
  const [website, setWebsite] = useState("");
  const [profilePic, setProfilePic] = useState("");
  const [coverPic, setCoverPic] = useState("");

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(doc(db, "users", user.uid), (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        setFirstName(data.firstName || "");
        setLastName(data.lastName || "");
        setUsername(data.username || "");
        setOriginalUsername(String(data.username || "").replace(/^@/, "").toLowerCase());
        setBio(data.bio || "");
        setWebsite(data.website || "");
        setProfilePic(data.profilePic || "");
        setCoverPic(data.coverPic || "");
      }
      setLoading(false);
    });
    return () => unsub();
  }, [user]);

  const pickImage = async (field: "profilePic" | "coverPic") => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: field === "coverPic" ? [3, 1] : [1, 1],
      quality: 0.7,
    });
    if (!result.canceled) {
      const uri = result.assets[0].uri;
      if (field === "profilePic") setProfilePic(uri);
      else setCoverPic(uri);
    }
  };

  const handleSave = async () => {
    if (!user) return;
    if (!firstName.trim()) {
      Alert.alert("Error", "First name cannot be empty.");
      return;
    }
    const cleanUsername = username.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
      Alert.alert("Error", "Username must be 3–20 letters, numbers, or underscores.");
      return;
    }
    setSaving(true);
    try {
      const usernameRef = doc(db, "usernames", cleanUsername);
      const usernameSnap = await getDoc(usernameRef);
      if (usernameSnap.exists() && usernameSnap.data().uid !== user.uid) {
        throw new Error("That username is already in use. Choose another one.");
      }

      const changes = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        fullName: `${firstName.trim()} ${lastName.trim()}`.trim(),
        displayName: `${firstName.trim()} ${lastName.trim()}`.trim(),
        displayNameLower: `${firstName.trim()} ${lastName.trim()}`.trim().toLowerCase(),
        username: cleanUsername,
        usernameLower: cleanUsername,
        bio: bio.trim(),
        website: website.trim(),
        profilePic,
        coverPic,
        updatedAt: new Date(),
      };
      const batch = writeBatch(db);
      batch.update(doc(db, "users", user.uid), changes);
      batch.set(doc(db, "publicProfiles", user.uid), buildPublicProfile(user.uid, changes), { merge: true });
      if (!usernameSnap.exists()) {
        batch.set(usernameRef, { uid: user.uid, createdAt: serverTimestamp() });
      }
      if (originalUsername && originalUsername !== cleanUsername) {
        const oldUsernameRef = doc(db, "usernames", originalUsername);
        const oldUsernameSnap = await getDoc(oldUsernameRef);
        if (oldUsernameSnap.exists() && oldUsernameSnap.data().uid === user.uid) {
          batch.delete(oldUsernameRef);
        }
      }
      await batch.commit();
      setOriginalUsername(cleanUsername);
      Alert.alert("Success", "Profile updated successfully!", [
        { text: "OK", onPress: () => safeBack(router) }
      ]);
    } catch (error: any) {
      Alert.alert("Error", error?.message || "Failed to update profile. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (loading) return (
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
          <Ionicons name="chevron-back" size={24} color={THEME.accent} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Edit Profile</Text>
        <TouchableOpacity
          onPress={handleSave}
          style={styles.saveBtn}
          disabled={saving}
        >
          {saving
            ? <ActivityIndicator size="small" color={THEME.accentText} />
            : <Text style={styles.saveBtnText}>Save</Text>
          }
        </TouchableOpacity>
      </View>

      <ScrollView showsVerticalScrollIndicator={false}>

        {/* COVER PHOTO */}
        <View style={styles.coverWrap}>
          {coverPic ? (
            <Image source={{ uri: coverPic }} style={styles.coverImg} />
          ) : (
            <View style={styles.coverPlaceholder}>
              <Ionicons name="image-outline" size={32} color={THEME.accent} />
              <Text style={styles.coverPlaceholderText}>Cover Photo</Text>
            </View>
          )}
          <TouchableOpacity style={styles.coverEditBtn} onPress={() => pickImage("coverPic")}>
            <Ionicons name="camera" size={18} color="#FFF" />
            <Text style={styles.coverEditText}>Change Cover</Text>
          </TouchableOpacity>
        </View>

        {/* PROFILE PIC */}
        <View style={styles.avatarSection}>
          <View style={styles.avatarWrap}>
            {profilePic ? (
              <Image source={{ uri: profilePic }} style={styles.avatar} />
            ) : (
              <View style={styles.avatarPlaceholder}>
                <Text style={styles.avatarLetter}>
                  {firstName?.[0]?.toUpperCase() || "U"}
                </Text>
              </View>
            )}
            <TouchableOpacity style={styles.avatarEditBtn} onPress={() => pickImage("profilePic")}>
              <Ionicons name="camera" size={14} color="#FFF" />
            </TouchableOpacity>
          </View>
          <Text style={styles.changePhotoText}>Change Profile Photo</Text>
        </View>

        {/* FORM FIELDS */}
        <View style={styles.form}>

          <View style={styles.row}>
            <View style={[styles.inputGroup, { flex: 1, marginRight: 8 }]}>
              <Text style={styles.label}>First Name</Text>
              <TextInput
                style={styles.input}
                value={firstName}
                onChangeText={setFirstName}
                placeholder="First name"
                placeholderTextColor={THEME.textMuted}
                autoCapitalize="words"
              />
            </View>
            <View style={[styles.inputGroup, { flex: 1, marginLeft: 8 }]}>
              <Text style={styles.label}>Last Name</Text>
              <TextInput
                style={styles.input}
                value={lastName}
                onChangeText={setLastName}
                placeholder="Last name"
                placeholderTextColor={THEME.textMuted}
                autoCapitalize="words"
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Username</Text>
            <View style={styles.usernameWrap}>
              <Text style={styles.atSign}>@</Text>
              <TextInput
                style={[styles.input, styles.usernameInput]}
                value={username}
                onChangeText={setUsername}
                placeholder="username"
                placeholderTextColor={THEME.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Bio</Text>
            <TextInput
              style={[styles.input, styles.bioInput]}
              value={bio}
              onChangeText={setBio}
              placeholder="Tell the world about yourself..."
              placeholderTextColor={THEME.textMuted}
              multiline
              maxLength={200}
              textAlignVertical="top"
            />
            <Text style={styles.charCount}>{bio.length}/200</Text>
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.label}>Website</Text>
            <TextInput
              style={styles.input}
              value={website}
              onChangeText={setWebsite}
              placeholder="https://yourwebsite.com"
              placeholderTextColor={THEME.textMuted}
              autoCapitalize="none"
              keyboardType="url"
            />
          </View>

          {/* EMAIL (READ ONLY) */}
          <View style={styles.inputGroup}>
            <Text style={styles.label}>Email</Text>
            <View style={styles.readOnlyWrap}>
              <Text style={styles.readOnlyText}>{user?.email}</Text>
              <TouchableOpacity onPress={() => router.push("/change-email")}>
                <Text style={styles.changeLink}>Change</Text>
              </TouchableOpacity>
            </View>
          </View>

        </View>

        <View style={{ height: 100 }} />
      </ScrollView>
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  loader: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: THEME.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingTop: 60, paddingBottom: 20 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: THEME.ui, justifyContent: "center", alignItems: "center" },
  headerTitle: { fontSize: 20, fontWeight: "800", color: THEME.text },
  saveBtn: { backgroundColor: THEME.accent, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 20 },
  saveBtnText: { color: THEME.accentText, fontWeight: "800", fontSize: 14 },
  coverWrap: { marginHorizontal: 20, height: 160, borderRadius: 16, overflow: "hidden", borderWidth: 2, borderColor: THEME.accent, marginBottom: 0 },
  coverImg: { width: "100%", height: "100%" },
  coverPlaceholder: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: THEME.ui },
  coverPlaceholderText: { color: THEME.accent, marginTop: 8, fontWeight: "600" },
  coverEditBtn: { position: "absolute", bottom: 12, right: 12, flexDirection: "row", alignItems: "center", backgroundColor: "rgba(0,0,0,0.7)", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, gap: 6 },
  coverEditText: { color: "#FFF", fontSize: 13, fontWeight: "600" },
  avatarSection: { alignItems: "center", marginTop: -40, marginBottom: 20 },
  avatarWrap: { position: "relative" },
  avatar: { width: 90, height: 90, borderRadius: 45, borderWidth: 4, borderColor: THEME.bg },
  avatarPlaceholder: { width: 90, height: 90, borderRadius: 45, backgroundColor: THEME.accent, justifyContent: "center", alignItems: "center", borderWidth: 4, borderColor: THEME.bg },
  avatarLetter: { fontSize: 36, fontWeight: "900", color: THEME.accentText },
  avatarEditBtn: { position: "absolute", bottom: 2, right: 2, backgroundColor: THEME.accent, padding: 8, borderRadius: 16, borderWidth: 3, borderColor: THEME.bg },
  changePhotoText: { color: THEME.accent, fontWeight: "700", marginTop: 10, fontSize: 13 },
  form: { paddingHorizontal: 20 },
  row: { flexDirection: "row" },
  inputGroup: { marginBottom: 20 },
  label: { color: THEME.accent, fontSize: 12, fontWeight: "700", letterSpacing: 1, marginBottom: 8, textTransform: "uppercase" },
  input: { backgroundColor: THEME.ui, color: THEME.text, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, fontSize: 15, borderWidth: 1, borderColor: THEME.ui3 },
  usernameWrap: { flexDirection: "row", alignItems: "center", backgroundColor: THEME.ui, borderRadius: 12, borderWidth: 1, borderColor: THEME.ui3, paddingLeft: 16 },
  atSign: { color: THEME.accent, fontWeight: "800", fontSize: 16 },
  usernameInput: { flex: 1, backgroundColor: "transparent", borderWidth: 0, paddingLeft: 4 },
  bioInput: { height: 100, paddingTop: 14 },
  charCount: { color: THEME.accent, fontSize: 11, textAlign: "right", marginTop: 6 },
  readOnlyWrap: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: THEME.ui, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 14, borderWidth: 1, borderColor: THEME.ui3 },
  readOnlyText: { color: THEME.accent, fontSize: 15 },
  changeLink: { color: THEME.accent, fontWeight: "700", fontSize: 13 },
});
