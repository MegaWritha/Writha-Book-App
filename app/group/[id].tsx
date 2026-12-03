import { safeBack } from "@/lib/navigation";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { deleteField, doc, onSnapshot, updateDoc } from "firebase/firestore";
import { Ionicons } from "@expo/vector-icons";
import { auth, db } from "@/lib/firebase";
import { groupsService } from "@/app/_social/services/firebaseService";
import { useTheme } from "@/contexts/ThemeContext";
import GroupTabs, { GroupTab } from "./GroupTabs";

export default function GroupScreen() {
  const { isDark } = useTheme();
  const c = isDark
    ? { bg: "#0F071A", surface: "#1E1135", accent: "#FFD700", text: "#EDE8F5", muted: "#A99BBE", border: "#3B2560", buttonText: "#24143A", error: "#F87171" }
    : { bg: "#F8FAFC", surface: "#FFFFFF", accent: "#6D28D9", text: "#0F172A", muted: "#64748B", border: "#E2E8F0", buttonText: "#FFFFFF", error: "#B91C1C" };
  const styles = useMemo(() => createStyles(c), [isDark]);
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const rawId = params.id;
  const groupId = (Array.isArray(rawId) ? rawId[0] : rawId) || "";
  const router = useRouter();
  const [groupData, setGroupData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState("");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [activeTab, setActiveTab] = useState<GroupTab>("discussion");
  const inviteAttempted = useRef<string | null>(null);
  const currentUserId = auth.currentUser?.uid;
  const isMember = !!currentUserId && (groupData?.members || []).includes(currentUserId);

  useEffect(() => {
    if (!groupId) {
      setLoading(false);
      setLoadError(true);
      return;
    }
    return onSnapshot(doc(db, "groups", groupId), (snapshot) => {
      if (snapshot.exists()) {
        setGroupData({ id: snapshot.id, ...snapshot.data() });
        setLoadError(false);
      } else {
        setGroupData(null);
        setLoadError(true);
      }
      setLoading(false);
    }, (error) => {
      console.error("Could not open group:", error);
      setLoadError(true);
      setLoading(false);
    });
  }, [groupId]);

  useEffect(() => {
    const ownerId = groupData?.createdBy || groupData?.adminId;
    const legacyVisibility = groupData?.visibility;
    if (!groupId || !currentUserId || ownerId !== currentUserId) return;
    const privacy = groupData?.privacy || (legacyVisibility === "private" ? "private" : "public");
    if (groupData?.createdBy === currentUserId && groupData?.privacy === privacy && !legacyVisibility) return;
    const updates: Record<string, any> = {
      createdBy: currentUserId,
      privacy,
      type: groupData?.type || "discussion",
      topic: groupData?.topic || "",
    };
    if (legacyVisibility) updates.visibility = deleteField();
    updateDoc(doc(db, "groups", groupId), updates)
      .catch((error) => console.error("Could not update older group settings:", error));
  }, [groupId, currentUserId, groupData?.createdBy, groupData?.adminId, groupData?.privacy, groupData?.visibility, groupData?.type, groupData?.topic]);

  useEffect(() => {
    if (
      !groupId || !currentUserId || creatingInvite || inviteAttempted.current === groupId ||
      groupData?.createdBy !== currentUserId || groupData?.privacy !== "private" || groupData?.inviteCode
    ) return;
    inviteAttempted.current = groupId;
    setCreatingInvite(true);
    groupsService.ensurePrivateInviteCode(groupId, currentUserId)
      .catch((error) => console.error("Could not create private group invite:", error))
      .finally(() => setCreatingInvite(false));
  }, [groupId, currentUserId, groupData?.createdBy, groupData?.privacy, groupData?.inviteCode, creatingInvite]);

  const joinPublicGroup = async () => {
    const userId = auth.currentUser?.uid;
    if (!userId || !groupId || joining) return;
    setJoining(true);
    setJoinError("");
    try {
      await groupsService.joinGroup(groupId, userId);
    } catch (error) {
      console.error("Could not join group:", error);
      setJoinError(error instanceof Error ? error.message : "Could not join the group.");
    } finally {
      setJoining(false);
    }
  };

  const shareInviteCode = async () => {
    if (!groupData?.inviteCode) return;
    await Share.share({
      message: `Join “${groupData.name}” on Writha. In the Groups tab, choose “Join with invite code” and enter ${groupData.inviteCode}.`,
    });
  };

  if (loading) {
    return <View style={styles.state}><ActivityIndicator color={c.accent} /></View>;
  }
  if (loadError || !groupData) {
    return (
      <View style={styles.state}>
        <Text style={styles.stateTitle}>This group isn’t available.</Text>
        <Text style={styles.stateText}>It may be private, deleted, or you may need an invitation from a member.</Text>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backAction}>
          <Text style={styles.backText}>Go back</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const members: string[] = groupData.members || [];
  const isPublic = (groupData.privacy || groupData.visibility || "public") === "public";

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} />
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.iconButton} accessibilityLabel="Go back">
          <Ionicons name="chevron-back" size={23} color={c.text} />
        </TouchableOpacity>
        <Text style={styles.topLabel}>GROUP</Text>
        <View style={{ width: 42 }} />
      </View>

      <View style={styles.page}>
        <View style={styles.groupCard}>
          <View style={styles.groupIcon}><Ionicons name="people" size={24} color={c.accent} /></View>
          <Text style={styles.groupName}>{groupData.name || "Group discussion"}</Text>
          {!!groupData.topic && <Text style={styles.topic}>{groupData.topic}</Text>}
          <Text style={styles.description} numberOfLines={2}>{groupData.description || "A place for this group to discuss, share ideas, and publish together."}</Text>
          <View style={styles.metaRow}>
            <View style={styles.metaItem}>
              <Ionicons name="people-outline" size={15} color={c.muted} />
              <Text style={styles.metaText}>{members.length} {members.length === 1 ? "member" : "members"}</Text>
            </View>
            <View style={styles.metaItem}>
              <Ionicons name={isPublic ? "earth-outline" : "lock-closed-outline"} size={15} color={c.muted} />
              <Text style={styles.metaText}>{isPublic ? "Public" : "Private"}</Text>
            </View>
          </View>
          {isMember && !isPublic && (groupData.inviteCode ? (
            <TouchableOpacity style={styles.inviteButton} onPress={shareInviteCode}>
              <Ionicons name="share-outline" size={16} color={c.accent} />
              <Text style={styles.inviteButtonText}>Share invite code · {groupData.inviteCode}</Text>
            </TouchableOpacity>
          ) : creatingInvite ? <Text style={styles.metaText}>Creating invite code…</Text> : null)}
        </View>

        {!isMember ? (
          <View style={styles.joinCard}>
            {isPublic ? <>
              <Text style={styles.joinTitle}>Join the conversation</Text>
              <Text style={styles.joinDescription}>Become a member to discuss this topic and publish with the group.</Text>
              <TouchableOpacity style={styles.joinButton} onPress={joinPublicGroup} disabled={joining}>
                {joining ? <ActivityIndicator color={c.buttonText} /> : <Text style={styles.joinButtonText}>Join group</Text>}
              </TouchableOpacity>
              {!!joinError && <Text style={styles.joinError}>{joinError}</Text>}
            </> : <>
              <Text style={styles.joinTitle}>Private group</Text>
              <Text style={styles.joinDescription}>Private groups can only be opened by their members. Ask a member for an invite code.</Text>
            </>}
          </View>
        ) : (
          <>
            <View style={styles.tabs}>
              {([
                { id: "discussion", label: "Discussion", icon: "chatbubbles-outline" },
                { id: "publish", label: "Publish", icon: "paper-plane-outline" },
              ] as const).map((tab) => {
                const selected = activeTab === tab.id;
                return (
                  <TouchableOpacity key={tab.id} style={[styles.tab, selected && styles.activeTab]} onPress={() => setActiveTab(tab.id)}>
                    <Ionicons name={tab.icon} size={17} color={selected ? c.buttonText : c.muted} />
                    <Text style={[styles.tabText, selected && styles.activeTabText]}>{tab.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.panel}>
              <GroupTabs groupId={groupId} groupData={groupData} activeTab={activeTab} />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

const createStyles = (c: { bg: string; surface: string; accent: string; text: string; muted: string; border: string; buttonText: string; error: string }) => StyleSheet.create({
  container: { flex: 1, backgroundColor: c.bg },
  state: { flex: 1, backgroundColor: c.bg, justifyContent: "center", alignItems: "center", padding: 28 },
  stateTitle: { fontSize: 20, fontWeight: "800", color: c.text, textAlign: "center" },
  stateText: { color: c.muted, textAlign: "center", fontSize: 14, lineHeight: 21, marginTop: 8 },
  backAction: { marginTop: 20, paddingHorizontal: 20, paddingVertical: 11, backgroundColor: c.surface, borderRadius: 12 },
  backText: { color: c.text, fontWeight: "700" },
  topBar: { height: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, borderBottomWidth: 1, borderColor: c.border },
  iconButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: c.surface, alignItems: "center", justifyContent: "center" },
  topLabel: { color: c.muted, fontSize: 11, fontWeight: "800", letterSpacing: 2 },
  page: { flex: 1, padding: 16, paddingBottom: 12, gap: 14 },
  groupCard: { alignItems: "center", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 20, padding: 22 },
  groupIcon: { width: 54, height: 54, borderRadius: 18, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", marginBottom: 12 },
  groupName: { color: c.text, fontSize: 24, fontWeight: "900", textAlign: "center" },
  topic: { color: c.accent, fontSize: 15, fontWeight: "700", textAlign: "center", marginTop: 5 },
  description: { color: c.muted, fontSize: 14, lineHeight: 21, textAlign: "center", marginTop: 9 },
  metaRow: { flexDirection: "row", gap: 20, marginTop: 16 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  metaText: { color: c.muted, fontSize: 13 },
  inviteButton: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 16, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: c.accent },
  inviteButtonText: { color: c.accent, fontSize: 13, fontWeight: "800" },
  joinCard: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 18, padding: 20 },
  joinTitle: { color: c.text, fontSize: 17, fontWeight: "800" },
  joinDescription: { color: c.muted, fontSize: 14, lineHeight: 21, marginTop: 6 },
  joinButton: { minHeight: 46, borderRadius: 13, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", marginTop: 15 },
  joinButtonText: { color: c.buttonText, fontSize: 15, fontWeight: "800" },
  joinError: { color: c.error, fontSize: 13, marginTop: 9 },
  tabs: { flexDirection: "row", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 15, padding: 4 },
  tab: { flex: 1, flexDirection: "row", gap: 7, alignItems: "center", justifyContent: "center", paddingVertical: 11, borderRadius: 11 },
  activeTab: { backgroundColor: c.accent },
  tabText: { color: c.muted, fontWeight: "700", fontSize: 14 },
  activeTabText: { color: c.buttonText },
  panel: { flex: 1, minHeight: 320, overflow: "hidden", backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 18 },
});
