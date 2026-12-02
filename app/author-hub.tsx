import { safeBack } from "@/lib/navigation";
import React from "react";
import { View, Text, StyleSheet, TouchableOpacity, ScrollView } from "react-native";
import { Feather, Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useTheme } from "@/contexts/ThemeContext";
import { getScreenTheme } from "@/constants/colors";

export default function AuthorHub() {
  const router = useRouter();
  const { isDark } = useTheme();
  const THEME = getScreenTheme(isDark);
  const styles = createStyles(THEME);
  return (
    <ScrollView style={{flex: 1, backgroundColor: THEME.bg}}>
      <View style={styles.hero}>
        <Feather name="feather" size={50} color={THEME.accent} />
        <Text style={styles.hTitle}>Author's Sanctum</Text>
        <Text style={styles.hSub}>Your legacy starts here.</Text>
      </View>
      <View style={styles.stats}>
        <View style={styles.s}><Text style={styles.n}>0</Text><Text style={styles.l}>Works</Text></View>
        <View style={styles.s}><Text style={styles.n}>0</Text><Text style={styles.l}>Readers</Text></View>
        <View style={styles.s}><Text style={styles.n}>$0</Text><Text style={styles.l}>Earnings</Text></View>
      </View>
      <TouchableOpacity style={styles.btn} onPress={() => safeBack(router)}><Text style={styles.btnT}>Go Back</Text></TouchableOpacity>
    </ScrollView>
  );
}

const createStyles = (THEME: ReturnType<typeof getScreenTheme>) => StyleSheet.create({
  hero: { padding: 50, alignItems: 'center', backgroundColor: THEME.ui2 },
  hTitle: { fontSize: 24, fontWeight: 'bold', color: THEME.text, marginTop: 15 },
  hSub: { color: THEME.textMuted },
  stats: { flexDirection: 'row', justifyContent: 'space-around', padding: 25, borderBottomWidth: 1, borderBottomColor: THEME.border },
  s: { alignItems: 'center' },
  n: { fontSize: 20, fontWeight: 'bold', color: THEME.text },
  l: { fontSize: 12, color: THEME.textMuted },
  btn: { margin: 25, padding: 18, backgroundColor: THEME.accent, borderRadius: 15, alignItems: 'center' },
  btnT: { color: THEME.accentText, fontWeight: 'bold' }
});
