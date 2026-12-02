import React, { useState, useEffect, useMemo } from "react";
import { View, FlatList, TextInput, TouchableOpacity, Text, StyleSheet } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { db, auth } from "../../lib/firebase";
import { collection, addDoc, query, orderBy, onSnapshot, serverTimestamp } from "firebase/firestore";
import { useTheme } from "@/contexts/ThemeContext";

const getTheme = (isDark: boolean) => isDark ? {
  bg: "#0F071A", surface: "#1E1135", surfaceRaised: "#2D1B4D",
  text: "#EDE8F5", muted: "#A99BBE", accent: "#FFD700", border: "#3B2560",
} : {
  bg: "#F8FAFC", surface: "#FFFFFF", surfaceRaised: "#F1F5F9",
  text: "#0F172A", muted: "#64748B", accent: "#2563EB", border: "#E2E8F0",
};

export default function PrivateLoom() {
  const { isDark } = useTheme();
  const theme = getTheme(isDark);
  const styles = useMemo(() => createStyles(theme), [isDark]);
  const { id } = useLocalSearchParams();
  const [messages, setMessages] = useState<any[]>([]);
  const [text, setText] = useState("");
  const me = auth.currentUser?.uid;
  const chatId = [me, id].sort().join("_");

  useEffect(() => {
    const q = query(collection(db, "chats", chatId, "messages"), orderBy("createdAt", "desc"));
    return onSnapshot(q, (snap) => setMessages(snap.docs.map(doc => ({ id: doc.id, ...doc.data() }))));
  }, [chatId]);

  const send = async () => {
    if (!text.trim() || !me) return;
    await addDoc(collection(db, "chats", chatId, "messages"), { text, sender: me, createdAt: serverTimestamp() });
    setText("");
  };

  return (
    <View style={styles.container}>
      <FlatList inverted data={messages} renderItem={({ item }) => (
        <View style={[styles.bubble, item.sender === me ? styles.myBubble : styles.theirBubble]}>
          <Text style={[styles.txt, item.sender === me && styles.myTxt]}>{item.text}</Text>
        </View>
      )} />
      <View style={styles.inputArea}>
        <TextInput style={styles.input} value={text} onChangeText={setText} placeholder="Send a message..." placeholderTextColor={theme.muted} />
        <TouchableOpacity onPress={send}><Text style={styles.sendTxt}>Send</Text></TouchableOpacity>
      </View>
    </View>
  );
}

const createStyles = (theme: ReturnType<typeof getTheme>) => StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.bg },
  bubble: { margin: 10, padding: 12, borderRadius: 15, maxWidth: "75%" },
  myBubble: { alignSelf: 'flex-end', backgroundColor: theme.accent },
  theirBubble: { alignSelf: 'flex-start', backgroundColor: theme.surface },
  txt: { color: theme.text },
  myTxt: { color: isDarkText(theme) ? "#0F071A" : "#FFFFFF" },
  inputArea: { flexDirection: 'row', padding: 20, borderTopWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  input: { flex: 1, color: theme.text },
  sendTxt: { color: theme.accent, fontWeight: "bold", marginLeft: 10 }
});

function isDarkText(theme: ReturnType<typeof getTheme>) { return theme.bg === "#0F071A"; }
