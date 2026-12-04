import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { getAuthorBadge } from "@/lib/authorBadge";
import { db } from "@/lib/firebase";
import { doc, getDoc } from "firebase/firestore";

export default function AuthorBadge({ profile, authorId, compact = false }: { profile?: Record<string, any> | null; authorId?: string; compact?: boolean }) {
  const [authorProfile, setAuthorProfile] = useState<Record<string, any> | null>(profile || null);
  useEffect(() => {
    setAuthorProfile(profile || null);
    if (!authorId || getAuthorBadge(profile)) return;
    let active = true;
    getDoc(doc(db, "publicProfiles", authorId))
      .then((snap) => { if (active && snap.exists()) setAuthorProfile(snap.data()); })
      .catch((error) => console.warn("Could not load author badge:", error));
    return () => { active = false; };
  }, [authorId, profile]);
  const badge = getAuthorBadge(authorProfile || profile);
  if (!badge) return null;
  return (
    <View style={[styles.wrap, compact && styles.compact, { borderColor: badge.color + "55", backgroundColor: badge.color + "18" }]} accessibilityLabel={`${badge.label}, ${badge.publishedWorks} published works`}>
      <Ionicons name="checkmark-circle" size={compact ? 14 : 16} color={badge.color} />
      {!compact && <Text style={[styles.label, { color: badge.color }]}>{badge.label}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5, marginTop: 7 },
  compact: { paddingHorizontal: 2, paddingVertical: 0, marginTop: 0, borderWidth: 0, backgroundColor: "transparent" },
  label: { fontSize: 10, fontWeight: "900" },
});
