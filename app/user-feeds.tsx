import { safeBack } from "@/lib/navigation";
import React, { useState, useEffect } from "react";
import { View, Text, StyleSheet, FlatList, TouchableOpacity, Image, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
// Database imports
import { auth, db } from "@/lib/firebase";
import { collection, query, where, onSnapshot, orderBy } from "firebase/firestore";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

export default function UserFeeds() {
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = createStyles(THEME);
  const [activeTab, setActiveTab] = useState('Comments');
  const [loading, setLoading] = useState(true);
  const [userContent, setUserContent] = useState<any[]>([]);
  const router = useRouter();
  const user = auth.currentUser;

  useEffect(() => {
    if (!user) return;

    // Mapping tab to the specific Firestore collection
    const collectionName = activeTab.toLowerCase(); 
    const q = query(
      collection(db, collectionName),
      where("userId", "==", user.uid),
      orderBy("createdAt", "desc")
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const data = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setUserContent(data);
      setLoading(false);
    }, (error) => {
      console.error("Database Error:", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [activeTab]);

  const renderItem = ({ item }: any) => {
    // These layouts now pull from YOUR Firestore fields
    if (activeTab === 'Comments') return (
      <View style={styles.feedCard}>
        <Text style={styles.bookTitle}>{item.bookName || "Untitled Journey"}</Text>
        <Text style={styles.feedText}>{item.commentText}</Text>
        <Text style={styles.feedDate}>{new Date(item.createdAt?.seconds * 1000).toLocaleDateString()}</Text>
      </View>
    );

    if (activeTab === 'Discussions') return (
      <TouchableOpacity style={styles.feedCard}>
        <View style={styles.row}>
          <Text style={styles.bookTitle}>{item.topicTitle}</Text>
          <Ionicons name="chatbubble-ellipses" size={20} color="#4A00E0" />
        </View>
        <Text style={styles.feedDate}>Joined: {new Date(item.createdAt?.seconds * 1000).toLocaleDateString()}</Text>
      </TouchableOpacity>
    );

    return (
      <View style={styles.readlistCard}>
        <Ionicons name="book" size={40} color={THEME.accent} />
        <View style={styles.listInfo}>
          <Text style={styles.bookTitle}>{item.bookTitle}</Text>
          <Text style={styles.feedDate}>Added to library</Text>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <LinearGradient colors={[THEME.ui2, THEME.bg]} style={styles.header}>
        <TouchableOpacity onPress={() => safeBack(router)} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={28} color={THEME.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>My Feeds</Text>
        <Text style={styles.subMessage}>Welcome to Writha, your journey awaits.</Text>
      </LinearGradient>

      <View style={styles.tabBar}>
        {['Comments', 'Discussions', 'Readlist'].map((tab) => (
          <TouchableOpacity 
            key={tab} 
            style={[styles.tab, activeTab === tab && styles.activeTab]}
            onPress={() => {
              setLoading(true);
              setActiveTab(tab);
            }}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.activeTabText]}>{tab}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {loading ? (
        <View style={styles.center}>
        <ActivityIndicator size="large" color={THEME.accent} />
        </View>
      ) : (
        <FlatList
          data={userContent}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={styles.emptyText}>You haven't added any {activeTab} yet.</Text>
              <Text style={styles.emptySub}>We can't wait to meet your thoughts.</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: THEME.bg },
  header: { padding: 40, paddingTop: 60, borderBottomLeftRadius: 30, borderBottomRightRadius: 30 },
  backBtn: { marginBottom: 15 },
  headerTitle: { color: THEME.text, fontSize: 26, fontWeight: 'bold' },
  subMessage: { color: THEME.textMuted, fontSize: 14, marginTop: 5 },
  tabBar: { flexDirection: 'row', backgroundColor: THEME.ui, margin: 20, borderRadius: 15, padding: 5, elevation: 4 },
  tab: { flex: 1, paddingVertical: 12, alignItems: 'center', borderRadius: 12 },
  activeTab: { backgroundColor: THEME.accent },
  tabText: { color: THEME.textMuted, fontWeight: 'bold' },
  activeTabText: { color: THEME.accentText },
  listContent: { padding: 20 },
  feedCard: { backgroundColor: THEME.ui, padding: 20, borderRadius: 20, marginBottom: 15, elevation: 2 },
  bookTitle: { fontSize: 16, fontWeight: 'bold', color: THEME.text },
  feedText: { color: THEME.textMuted, marginTop: 8 },
  feedDate: { color: THEME.textMuted, fontSize: 11, marginTop: 10, textTransform: 'uppercase' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', marginTop: 50 },
  emptyText: { color: THEME.accent, fontSize: 18, fontWeight: 'bold' },
  emptySub: { color: THEME.textMuted, marginTop: 10 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  readlistCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: THEME.ui, padding: 15, borderRadius: 20, marginBottom: 15 },
  listInfo: { flex: 1, marginLeft: 15 }
});
