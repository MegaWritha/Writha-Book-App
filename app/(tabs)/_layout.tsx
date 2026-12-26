import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/contexts/ThemeContext';
import { auth, db } from '@/lib/firebase';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';

export default function TabLayout() {
  const { colors } = useTheme();
  const [userId, setUserId] = useState(auth.currentUser?.uid || '');
  const [unreadNotifications, setUnreadNotifications] = useState(0);

  useEffect(() => onAuthStateChanged(auth, (user) => {
    setUserId(user?.uid || '');
    if (!user) setUnreadNotifications(0);
  }), []);
  useEffect(() => {
    if (!userId) return;
    const unreadQuery = query(
      collection(db, 'users', userId, 'notifications'),
      where('read', '==', false)
    );
    return onSnapshot(unreadQuery, (snapshot) => setUnreadNotifications(snapshot.size), (error) => {
      console.error('Could not load unread notifications:', error);
      setUnreadNotifications(0);
    });
  }, [userId]);

  return (
    <Tabs 
      screenOptions={{ 
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.tabIconDefault,
        headerShown: false,
          tabBarShowLabel: true,
        tabBarStyle: { 
          backgroundColor: colors.surface,
          borderTopWidth: 0,
          elevation: 0,
          height: 65,
          paddingBottom: 5,
          paddingHorizontal: 10,
        } 
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarLabel: "Home",
          tabBarIcon: ({ color }) => <Ionicons name="home-sharp" size={22} color={color as string} />,
        }}
      />

      <Tabs.Screen
        name="profile"
        options={{
          title: "Profile",
          tabBarLabel: "Profile",
          tabBarIcon: ({ color }) => <Ionicons name="person-sharp" size={22} color={color as string} />,
        }}
      />
      
      <Tabs.Screen
        name="library"
        options={{
          title: "Library",
          tabBarLabel: "Library",
          tabBarIcon: ({ color }) => <Ionicons name="book-sharp" size={22} color={color as string} />,
        }}
      />
      
      <Tabs.Screen
        name="explore"
        options={{
          title: "Discover",
          tabBarLabel: "Discover",
          tabBarIcon: ({ color }) => <Ionicons name="compass-sharp" size={23} color={color as string} />,
        }}
      />

      <Tabs.Screen
        name="friends"
        options={{
          title: "Community",
          tabBarLabel: "Community",
          tabBarIcon: ({ color }) => <Ionicons name="people-sharp" size={24} color={color as string} />,
          ...(unreadNotifications > 0 ? {
            tabBarBadge: unreadNotifications > 9 ? '9+' : unreadNotifications,
            tabBarBadgeStyle: { backgroundColor: colors.primary, color: '#FFFFFF', fontSize: 9 },
          } : { tabBarBadge: undefined }),
        }}
      />

      <Tabs.Screen
        name="education"
        options={{
          title: "Education",
          tabBarLabel: "Education",
          tabBarIcon: ({ color }) => <Ionicons name="school" size={22} color={color as string} />,
        }}
      />

      <Tabs.Screen name="feed" options={{ href: null }} />
      <Tabs.Screen name="discover" options={{ href: null }} />
      <Tabs.Screen name="wallet" options={{ href: null }} />
    </Tabs>
  );
}
