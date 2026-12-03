import React, { useEffect, useState, useMemo } from "react";
import { TouchableOpacity, Text, StyleSheet, View, ActivityIndicator, Alert } from "react-native";
import { auth, db } from "@/lib/firebase";
import { onSnapshot, doc } from "firebase/firestore";
import { onAuthStateChanged, User } from "firebase/auth";
import { setFollowStatus } from "@/lib/follow";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

export default function FollowButton({ targetUserId }: { targetUserId: string }) {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = useMemo(() => createStyles(THEME), [isDark]);
  const [currentUser, setCurrentUser] = useState<User | null>(auth.currentUser);
  const currentUserId = currentUser?.uid;
  const [isFollowing, setIsFollowing] = useState(false);
  const [isRequested, setIsRequested] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => onAuthStateChanged(auth, setCurrentUser), []);

  useEffect(() => {
    if (!currentUserId || !targetUserId || currentUserId === targetUserId) return;

    const followRef = doc(db, "users", currentUserId, "following", targetUserId);
    const requestRef = doc(db, "users", targetUserId, "followRequests", currentUserId);
    const unsubFollowing = onSnapshot(followRef, (snap) => {
      setIsFollowing(snap.exists());
    });
    const unsubRequest = onSnapshot(requestRef, (snap) => setIsRequested(snap.exists()));
    return () => { unsubFollowing(); unsubRequest(); };
  }, [targetUserId, currentUserId]);

  const toggleFollow = async () => {
    if (!currentUserId || !targetUserId || currentUserId === targetUserId) return;
    setLoading(true);

    try {
      await setFollowStatus(currentUserId, targetUserId, !isFollowing && !isRequested);
    } catch (e) {
      console.error("Follow error:", e);
      Alert.alert("Follow update failed", "Please check your connection and try again.");
    } finally {
      setLoading(false);
    }
  };

  // Don't show button on own profile
  if (currentUserId === targetUserId) return null;

  return (
    <TouchableOpacity
      onPress={toggleFollow}
      activeOpacity={0.8}
      disabled={loading}
      style={[styles.btn, isFollowing || isRequested ? styles.btnActive : styles.btnInactive]}
    >
      <View style={styles.inner}>
        {loading ? (
          <ActivityIndicator size="small" color={isFollowing || isRequested ? THEME.accent : THEME.accentText} />
        ) : (
          <>
            <Ionicons
              name={isFollowing ? "checkmark-circle" : isRequested ? "time-outline" : "person-add"}
              size={18}
              color={isFollowing || isRequested ? THEME.accent : THEME.accentText}
            />
            <Text style={[styles.text, isFollowing || isRequested ? styles.textActive : styles.textInactive]}>
              {isFollowing ? "Following" : isRequested ? "Requested · Cancel" : "Follow"}
            </Text>
          </>
        )}
      </View>
    </TouchableOpacity>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  btn: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 0,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    elevation: 6,
  },
  btnInactive: {
    backgroundColor: THEME.accent,
  },
  btnActive: {
    backgroundColor: THEME.ui,
    borderWidth: 1.5,
    borderColor: THEME.accent,
  },
  inner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  text: {
    fontWeight: "900",
    fontSize: 15,
    letterSpacing: 0.5,
  },
  textInactive: {
    color: THEME.accentText,
  },
  textActive: {
    color: THEME.accent,
  },
});
